// The runtime bridge/preamble are extracted from upstream src/wechat.ts (MIT).
import { readdir, readFile, unlink } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { buildProject, readRuntimeScript } from './build.mjs'
import { isObject, kitDir, licenses, loadLedger, loadManifest, paths, statOptional } from './project.mjs'
import { rasterizeSvgsToPng } from './rasterize.mjs'
import { readJson, sha256, StudioError, writeFileAtomic, writeJson } from './util.mjs'

const LIMIT = 4 * 1024 * 1024
const INDEX = '.studio-engine-export.json'
const json = x => JSON.stringify(x,null,2)+'\n'
const validOutput = f => ['game.js','game.json','project.config.json','weapp-adapter.js','js/core-game.js','js/game-assets.js','js/three.js'].includes(f) || /^images\/[A-Za-z][A-Za-z0-9_]{0,31}\.(?:png|jpe?g|webp)$/u.test(f)
async function existingFiles(root, prefix='') {
  const result = new Map()
  if (!await statOptional(root)) return result
  for (const e of await readdir(root,{withFileTypes:true})) {
    const rel = prefix + e.name, target = join(root,e.name)
    if (e.isDirectory()) for (const item of await existingFiles(target,rel+'/')) result.set(...item)
    else if (e.isFile() && rel !== INDEX) result.set(rel,target)
  }
  return result
}
function audit(m, code) {
  const out = []
  if (/[A-Za-z]/u.test(m.title)) out.push('标题含英文字母，请与后台登记及实际资质核对。')
  if (/createElement\s*\(\s*['"](?:div|span|button|section|p)['"]/u.test(code)) out.push('发现 HTML 元素：微信不渲染 DOM 界面，须用 Canvas HUD。')
  if ((code.match(/new\s+THREE\.WebGLRenderer\b/gu)||[]).length > 1) out.push('发现多个 WebGLRenderer；请确保在微信上只使用一个主屏 renderer。')
  return out
}
export async function exportWechat(dir, options) {
  const m = await loadManifest(dir), ledger = await loadLedger(dir), usesThree = m.runtime?.includes('three') ?? false
  const outDir = join(dir,'wx-minigame'), oldFiles = await existingFiles(outDir), indexFile = join(outDir,INDEX)
  let prev = {}
  if (await statOptional(indexFile)) {
    const ix = await readJson(indexFile)
    if (ix?.schema !== 1 || !isObject(ix.files) || !Object.entries(ix.files).every(([k,v])=>validOutput(k) && /^[0-9a-f]{64}$/u.test(v))) throw new StudioError('导出文件清单损坏；请备份并移开 wx-minigame。','WX_CONFLICT')
    prev = ix.files
  }
  const existingCfg = oldFiles.has('project.config.json') ? await readJson(oldFiles.get('project.config.json')) : {}
  const appid = options.appid ?? existingCfg.appid ?? 'touristappid'
  if (!(appid === 'touristappid' || /^wx[0-9a-f]{16}$/iu.test(appid))) throw new StudioError('AppID 必须是 touristappid 或 wx 加 16 位十六进制。','WX_BAD_APPID')
  const orientation = m.orientation ?? 'portrait', files = new Map(), assets = {}, slots = {}, svg = []
  const core = await readFile(paths.code(dir),'utf8'), warnings = audit(m,core)
  if (appid === 'touristappid') warnings.push('touristappid 仅供开发者工具本地预览；真机、主体资质、提审需另行验证。')
  const pre = await readFile(join(kitDir,'runtime','preamble.js'),'utf8'), notice = '/*!\n'+await licenses(usesThree)+'\n*/\n'
  for (const [slot,s] of Object.entries(m.slots)) {
    const custom = ledger.assets[slot]?.source !== 'template'
    slots[slot] = {tile:s.tile===true,custom}
    // The supplied voxel template draws its stock models procedurally. Keep external
    // slots when authors change the code, since custom games can use all assets.
    if (usesThree && !custom && m.template === 'voxel' && core === await readFile(join(kitDir,'template','voxel','game.js'),'utf8')) continue
    const ext = extname(s.file).toLowerCase(), b = await readFile(join(dir,s.file))
    const dest = `images/${slot}${ext === '.svg' ? '.png' : ext}`
    assets[slot] = dest
    if (ext === '.svg') svg.push({slot,svgData:b,size:s.size}); else files.set(dest,b)
  }
  if (svg.length) {
    const {pngs,fallbackReason} = await rasterizeSvgsToPng(svg)
    if (pngs.size !== svg.length) throw new StudioError(`自供 SVG 未成功转换；请改用 PNG/JPG/WebP，或配置可选浏览器。${fallbackReason ?? ''}`,'WX_SVG')
    for (const [slot,b] of pngs) files.set(assets[slot],b)
  }
  if (usesThree) files.set('js/three.js',pre+await readRuntimeScript('three')+'\n__wxRoot.THREE = window.THREE;\n')
  files.set('weapp-adapter.js',await readFile(join(kitDir,'runtime','weapp-adapter.js')))
  files.set('js/game-assets.js',pre+'window.GAME = '+json({title:m.title,rules:m.rules,slots,assets,isWeChatMiniGame:true}).trim()+';\nwindow.GAME.safeArea = window.__wxSafeArea;\n__wxRoot.GAME = window.GAME;\n')
  files.set('js/core-game.js',pre+(usesThree?'var THREE = __wxRoot.THREE || window.THREE;\n':'')+core+'\n')
  files.set('game.js',notice+"try {\n  require('./weapp-adapter.js');\n"+(usesThree ? "  require('./js/three.js');\n" : '')+"  require('./js/game-assets.js');\n  require('./js/core-game.js');\n} catch (err) {\n  console.error('[启动失败]', err);\n  if (typeof wx !== 'undefined' && wx.showModal) wx.showModal({ title: '启动失败', content: String(err.message || err).slice(0, 250), showCancel: false });\n  throw err;\n}\n")
  files.set('game.json',json({deviceOrientation:orientation,showStatusBar:false}))
  files.set('project.config.json',json({...existingCfg,description:m.title,compileType:'game',projectname:existingCfg.projectname ?? basename(dir),libVersion:existingCfg.libVersion ?? '3.5.8',setting:{urlCheck:true,es6:false,minified:true,...existingCfg.setting},appid,packOptions:{...existingCfg.packOptions,ignore:[...(Array.isArray(existingCfg.packOptions?.ignore)?existingCfg.packOptions.ignore.filter(i=>i?.value!==INDEX):[]),{type:'file',value:INDEX}]}}))
  // Detect collisions / user edits before writing anything. Leave DevTools private files alone.
  const breakdown = {codeBytes:0,imageBytes:0,otherBytes:0}
  for (const [rel,path] of oldFiles) {
    if (files.has(rel) && !Object.hasOwn(prev,rel)) throw new StudioError(`不会覆盖非本工具生成的 ${rel}，请先移开旧目录。`,'WX_CONFLICT')
    if (Object.hasOwn(prev,rel) && !(rel === 'project.config.json' && files.has(rel)) && sha256(await readFile(path)) !== prev[rel]) throw new StudioError(`导出物 ${rel} 已被手动修改，请保留副本并在源工程修改。`,'WX_CONFLICT')
    if (!files.has(rel) && !Object.hasOwn(prev,rel)) breakdown.otherBytes += (await statOptional(path)).size
  }
  for (const [rel,data] of files) breakdown[rel.startsWith('images/')?'imageBytes':'codeBytes'] += Buffer.byteLength(data)
  const packageBytes = Object.values(breakdown).reduce((a,b)=>a+b,0)
  if (packageBytes > LIMIT) throw new StudioError(`主包工程预算超限：${packageBytes} / ${LIMIT} 字节。减少图片或代码后重试。`,'WX_PACKAGE_TOO_LARGE')
  const build = await buildProject(dir,'导出微信小游戏')
  for (const [f,b] of files) await writeFileAtomic(join(outDir,f),b)
  for (const f of Object.keys(prev)) if (!files.has(f) && oldFiles.has(f)) await unlink(oldFiles.get(f))
  await writeJson(indexFile,{schema:1,files:Object.fromEntries([...files].map(([f,b])=>[f,sha256(b)]))})
  return {project:dir,outDir,appid,orientation,buildId:build.buildId,packageBytes,limitBytes:LIMIT,breakdown,warnings}
}
