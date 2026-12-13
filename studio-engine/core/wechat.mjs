// The runtime bridge/preamble are extracted from upstream src/wechat.ts (MIT).
import { mkdir, readdir, readFile, rm, unlink } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { buildProject, readRuntimeScript } from './build.mjs'
import { isObject, kitDir, licenses, loadLedger, loadManifest, paths, statOptional } from './project.mjs'
import { rasterizeSvgsToPng } from './rasterize.mjs'
import { readJson, sha256, StudioError, writeFileAtomic, writeJson } from './util.mjs'

const LIMIT = 4 * 1024 * 1024
const INDEX = '.studio-engine-export.json'
const json = x => JSON.stringify(x,null,2)+'\n'
const validOutput = f => ['game.js','game.json','project.config.json','weapp-adapter.js','js/core-game.js','js/game-assets.js','js/three.js'].includes(f) || /^images\/[A-Za-z][A-Za-z0-9_]{0,31}\.(?:png|jpe?g|webp)$/u.test(f) || /^openDataContext\/[A-Za-z0-9_/-]+\.(?:js|json|png|jpe?g|webp)$/u.test(f)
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
  if (/transparent\s*:\s*true/u.test(code) && /opacity\s*:\s*0\.[4-9]/u.test(code) && !/depthWrite\s*:/u.test(code)) {
    out.push('发现半透明材质未显式声明 depthWrite：角色皮肤与肢体主体建议保持 opacity: 1，避免真机深度排序穿帮透视。')
  }
  if (/['"`][^'"`\n]{0,24}(?:核心循环|空间精确构字|全新的汉字|垂直切片|三段式爽感)[^'"`\n]{0,24}['"`]/u.test(code)) {
    out.push('发现开发设计标语出现在游戏文案中，建议替换为贴合游戏题材的自然表达。')
  }
  return out
}
export async function exportWechat(dir, options = {}) {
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
  const openDataRoot = join(dir, 'openDataContext')
  let hasOpenDataContext = false
  if (await statOptional(join(openDataRoot, 'index.js'))) {
    const odcFiles = await existingFiles(openDataRoot, 'openDataContext/')
    for (const [rel, absPath] of odcFiles) {
      if (!validOutput(rel)) continue
      files.set(rel, await readFile(absPath))
      hasOpenDataContext = true
    }
  }
  const wxGameJson = { deviceOrientation: orientation, showStatusBar: false }
  if (hasOpenDataContext) wxGameJson.openDataContext = 'openDataContext'
  files.set('game.json', json(wxGameJson))
  const resolvedProjectName = (typeof m.projectName === 'string' && m.projectName.trim()) ? m.projectName.trim() : (existingCfg.projectname ?? basename(dir))
  files.set('project.config.json',json({...existingCfg,description:m.title,compileType:'game',projectname:resolvedProjectName,libVersion:existingCfg.libVersion ?? '3.5.8',setting:{urlCheck:true,es6:false,minified:true,...existingCfg.setting},appid,packOptions:{...existingCfg.packOptions,ignore:[...(Array.isArray(existingCfg.packOptions?.ignore)?existingCfg.packOptions.ignore.filter(i=>i?.value!==INDEX):[]),{type:'file',value:INDEX}]}}))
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

import { spawn } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { delimiter } from 'node:path'

export const NO_WECHAT_CLI_HINT = '请安装微信开发者工具并开启「设置 → 安全设置 → 服务端口」，或在参数中指定 CLI 路径。'

function isCliExec(path) {
  try {
    accessSync(path, process.platform === 'win32' ? constants.F_OK : constants.X_OK)
    return statSync(path).isFile()
  } catch { return false }
}

export function findWechatCli(configured) {
  if (configured !== undefined && configured !== '') {
    if (!isCliExec(configured)) return undefined
    const flavor = basename(configured).toLowerCase().includes('wechatide') ? 'wechatide' : 'cli'
    return { bin: configured, flavor }
  }
  const pathDirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
  for (const [name, flavor] of process.platform === 'win32'
    ? [['wechatide.cmd', 'wechatide'], ['wechatide.exe', 'wechatide'], ['wechatide', 'wechatide'], ['cli.bat', 'cli'], ['cli.exe', 'cli']]
    : [['wechatide', 'wechatide'], ['cli', 'cli']]) {
    for (const dir of pathDirs) {
      const candidate = join(dir, name)
      if (isCliExec(candidate)) return { bin: candidate, flavor }
    }
  }
  const fixed = process.platform === 'win32'
    ? [
        'C:\\Program Files (x86)\\Tencent\\微信web开发者工具\\cli.bat',
        'C:\\Program Files\\Tencent\\微信web开发者工具\\cli.bat',
      ]
    : process.platform === 'darwin'
      ? ['/Applications/wechatwebdevtools.app/Contents/MacOS/cli']
      : []
  for (const candidate of fixed) {
    if (isCliExec(candidate)) return { bin: candidate, flavor: 'cli' }
  }
  return undefined
}

async function measureUploadablePackage(outDir) {
  let codeBytes = 0, imageBytes = 0, audioBytes = 0, otherBytes = 0
  const ignore = new Set(['.git', 'node_modules', '.DS_Store', 'project.private.config.json', INDEX])
  async function walk(curr, relPrefix) {
    for (const entry of await readdir(curr, { withFileTypes: true })) {
      if (ignore.has(entry.name) || entry.name.toLowerCase().endsWith('.md')) continue
      const full = join(curr, entry.name)
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) await walk(full, rel)
      else if (entry.isFile()) {
        const size = (await statOptional(full))?.size ?? 0
        const ext = extname(entry.name).toLowerCase()
        if (ext === '.js' || ext === '.json') codeBytes += size
        else if (rel.startsWith('images/') || ['.png', '.jpg', '.jpeg', '.webp', '.svg'].includes(ext)) imageBytes += size
        else if (rel.startsWith('audio/') || ['.mp3', '.wav', '.ogg', '.m4a'].includes(ext)) audioBytes += size
        else otherBytes += size
      }
    }
  }
  await walk(outDir, '')
  return { total: codeBytes + imageBytes + audioBytes + otherBytes, breakdown: { codeBytes, imageBytes, audioBytes, otherBytes } }
}

export async function uploadWechat(dir, options = {}) {
  const outDir = join(dir, 'wx-minigame')
  const cfgPath = join(outDir, 'project.config.json')
  if (!await statOptional(join(outDir, 'game.js')) || !await statOptional(cfgPath)) {
    throw new StudioError('尚未导出 wx-minigame/，请先执行 export-wechat。', 'WX_NOT_EXPORTED')
  }
  const version = String(options.version ?? '').trim()
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(version)) {
    throw new StudioError(`版本号须为语义化版本（如 1.0.0），收到：${options.version}`, 'WX_BAD_VERSION')
  }
  const m = await loadManifest(dir)
  const cfg = await readJson(cfgPath)
  if (options.appid !== undefined && String(options.appid).trim() !== '') {
    const nextId = String(options.appid).trim()
    if (!/^wx[0-9a-f]{16}$/iu.test(nextId)) throw new StudioError('AppID 须为 wx 加 16 位十六进制。', 'WX_BAD_APPID')
    cfg.appid = nextId
    await writeJson(cfgPath, cfg)
  }
  const appid = String(cfg.appid ?? '').trim()
  if (!appid || appid === 'touristappid') {
    throw new StudioError('不能使用游客 AppID（touristappid）上传微信体验版，请填入自己的正式小游戏 AppID。', 'WX_BAD_APPID')
  }
  const warnings = []
  const desc = String(options.desc?.trim() || `《${m.title}》v${version} 体验版更新`).slice(0, 200)
  if (/\b(?:feat|fix|chore|refactor|merge|commit)\s*[:(]/iu.test(desc)) {
    warnings.push('上传备注建议面向玩家与微信审核人员填写中文说明，避免使用 git commit 术语。')
  }
  const { total: packageBytes } = await measureUploadablePackage(outDir)
  if (packageBytes > LIMIT) {
    throw new StudioError(`微信包体积 ${(packageBytes / 1048576).toFixed(2)} MB 超出 4.00 MB 上限。`, 'WX_PACKAGE_TOO_LARGE')
  }
  const cliInfo = findWechatCli(options.cliPath)
  if (!cliInfo) throw new StudioError(`未找到微信开发者工具 CLI。${NO_WECHAT_CLI_HINT}`, 'NO_WECHAT_CLI')

  const cliArgs = cliInfo.flavor === 'wechatide'
    ? (options.confirmToken
        ? ['-c', 'dsh-game-studio', 'polling_task_result', '--task-id', options.confirmToken]
        : ['-c', 'dsh-game-studio', 'upload', '--project', outDir, '--upload-version', version, '--desc', desc])
    : ['upload', '--project', outDir, '-v', version, '-d', desc]

  const runResult = await new Promise((resolveRun, rejectRun) => {
    const isCmd = process.platform === 'win32' && /\.(?:bat|cmd)$/iu.test(cliInfo.bin)
    const child = spawn(isCmd ? (process.env.ComSpec || 'cmd.exe') : cliInfo.bin, isCmd ? ['/d', '/c', cliInfo.bin, ...cliArgs] : cliArgs, {
      cwd: outDir,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = '', stderr = ''
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM') } catch { /* ignore */ }
      rejectRun(new StudioError('微信开发者工具上传超时（90 秒）。', 'WX_UPLOAD_TIMEOUT'))
    }, 90_000)
    const onAbort = () => {
      clearTimeout(timer)
      try { child.kill('SIGTERM') } catch { /* ignore */ }
      rejectRun(new StudioError('微信上传已取消。', 'CANCELLED'))
    }
    options.signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.on('data', c => { stdout += String(c) })
    child.stderr.on('data', c => { stderr += String(c) })
    child.on('error', err => { clearTimeout(timer); options.signal?.removeEventListener('abort', onAbort); rejectRun(err) })
    child.on('close', code => { clearTimeout(timer); options.signal?.removeEventListener('abort', onAbort); resolveRun({ code, stdout, stderr }) })
  })

  const combined = `${runResult.stdout}\n${runResult.stderr}`.trim()
  const tokenMatch = combined.match(/\b(confirmation_upload_[0-9a-zA-Z-]+)\b/u)
  if (tokenMatch && (!options.confirmToken || /\bpending\b|\bwaiting\b|待确认/iu.test(combined))) {
    return {
      project: dir, outDir, appid, version, desc, cli: cliInfo.bin, flavor: cliInfo.flavor,
      status: 'confirmation_required', confirmationToken: tokenMatch[1], packageBytes, warnings,
      output: combined.slice(0, 2000),
      next: '请在微信开发者工具弹出的窗口中点击确认，然后携带 confirmToken 再次调用上传接口完成校验。',
    }
  }
  if (runResult.code !== 0) {
    throw new StudioError(`微信上传失败（退出码 ${runResult.code}）：${combined.slice(0, 800) || '无输出'}。请确认开发者工具已登录并开启服务端口。`, 'WX_UPLOAD_FAILED')
  }
  return {
    project: dir, outDir, appid, version, desc, cli: cliInfo.bin, flavor: cliInfo.flavor,
    status: 'uploaded', packageBytes, warnings, output: combined.slice(0, 2000),
    next: '登录 https://mp.weixin.qq.com → 管理 → 版本管理，将该版本设为体验版获取二维码或提交审核。',
  }
}

export async function previewWechat(dir, options = {}) {
  const outDir = join(dir, 'wx-minigame')
  const cfgPath = join(outDir, 'project.config.json')
  let warnings = []
  if (options.autoExport !== false || !await statOptional(join(outDir, 'game.js')) || !await statOptional(cfgPath)) {
    await buildProject(dir, options.note || 'WeChat preview')
    const exported = await exportWechat(dir, options.appid ? { appid: options.appid } : {})
    warnings = exported.warnings ?? []
  }
  const cfg = await readJson(cfgPath)
  if (options.appid !== undefined && String(options.appid).trim() !== '') {
    const nextId = String(options.appid).trim()
    if (!/^wx[0-9a-f]{16}$/iu.test(nextId)) throw new StudioError('AppID 须为 wx 加 16 位十六进制。', 'WX_BAD_APPID')
    cfg.appid = nextId
    await writeJson(cfgPath, cfg)
  }
  const appid = String(cfg.appid ?? '').trim()
  if (!appid || appid === 'touristappid') {
    throw new StudioError('生成真机扫码预览二维码需填写自己的正式小游戏 AppID（不能使用 touristappid）。', 'WX_BAD_APPID')
  }
  const { total: packageBytes } = await measureUploadablePackage(outDir)
  if (packageBytes > LIMIT) {
    throw new StudioError(`微信包体积 ${(packageBytes / 1048576).toFixed(2)} MB 超出 4.00 MB 上限。`, 'WX_PACKAGE_TOO_LARGE')
  }
  const cliInfo = findWechatCli(options.cliPath)
  if (!cliInfo) throw new StudioError(`未找到微信开发者工具 CLI。${NO_WECHAT_CLI_HINT}`, 'NO_WECHAT_CLI')

  const studioDir = join(dir, '.studio')
  await mkdir(studioDir, { recursive: true })
  const qrFile = join(studioDir, 'preview-qr.png')
  await rm(qrFile, { force: true }).catch(() => undefined)

  const cliArgs = cliInfo.flavor === 'wechatide'
    ? ['-c', 'dsh-game-studio', 'preview', '--project', outDir, '--qr-format', 'image', '--qr-output', qrFile]
    : ['preview', '--project', outDir, '--qr-format', 'image', '--qr-output', qrFile]

  const runResult = await new Promise((resolveRun, rejectRun) => {
    const isCmd = process.platform === 'win32' && /\.(?:bat|cmd)$/iu.test(cliInfo.bin)
    const child = spawn(isCmd ? (process.env.ComSpec || 'cmd.exe') : cliInfo.bin, isCmd ? ['/d', '/c', cliInfo.bin, ...cliArgs] : cliArgs, {
      cwd: outDir,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = '', stderr = ''
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM') } catch { /* ignore */ }
      rejectRun(new StudioError('微信开发者工具生成预览码超时（90 秒）。', 'WX_PREVIEW_TIMEOUT'))
    }, 90_000)
    const onAbort = () => {
      clearTimeout(timer)
      try { child.kill('SIGTERM') } catch { /* ignore */ }
      rejectRun(new StudioError('微信真机预览已取消。', 'CANCELLED'))
    }
    options.signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.on('data', c => { stdout += String(c) })
    child.stderr.on('data', c => { stderr += String(c) })
    child.on('error', err => { clearTimeout(timer); options.signal?.removeEventListener('abort', onAbort); rejectRun(err) })
    child.on('close', code => { clearTimeout(timer); options.signal?.removeEventListener('abort', onAbort); resolveRun({ code, stdout, stderr }) })
  })

  const combined = `${runResult.stdout}\n${runResult.stderr}`.trim()
  if (runResult.code !== 0) {
    throw new StudioError(`生成微信真机预览码失败（退出码 ${runResult.code}）：${combined.slice(0, 800) || '无输出'}。请确认开发者工具已登录并开启服务端口。`, 'WX_PREVIEW_FAILED')
  }
  const qrBytes = await readFile(qrFile).catch(() => null)
  if (!qrBytes || qrBytes.length < 64) {
    throw new StudioError('微信开发者工具未输出有效的预览二维码图片，请确认已登录并开启服务端口。', 'WX_PREVIEW_NO_QR')
  }
  const createdAt = new Date().toISOString()
  const expiresAt = new Date(Date.now() + 25 * 60_000).toISOString()
  const qrDataUrl = `data:image/png;base64,${qrBytes.toString('base64')}`
  await writeJson(join(studioDir, 'wechat-preview.json'), {
    appid,
    qrFile: '.studio/preview-qr.png',
    createdAt,
    expiresAt,
    packageBytes,
  })
  return {
    project: dir,
    outDir,
    appid,
    cli: cliInfo.bin,
    flavor: cliInfo.flavor,
    status: 'preview_ready',
    qrFile,
    qrDataUrl,
    createdAt,
    expiresAt,
    packageBytes,
    warnings: warnings.filter(w => !w.includes('touristappid')),
    output: combined.slice(0, 2000),
    next: '使用手机微信直接扫描此预览二维码即可真机试玩（有效期约 25 分钟；若需分享给多位好友长期试玩，请使用体验版上传）。',
  }
}