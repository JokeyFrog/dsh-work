import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { cp, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const kit = fileURLToPath(new URL('../studio-engine/', import.meta.url))
async function fixture(t, template = 'collector') {
  const root = await mkdtemp(join(tmpdir(), 'studio-engine-test-'))
  t.after(async () => { assert.ok(resolve(root).startsWith(join(resolve(tmpdir()), 'studio-engine-test-'))); await rm(root,{recursive:true,force:true}) })
  const cli = join(root,'kit','cli.mjs'), dir = join(root,'game'), wx = join(dir,'wx-minigame')
  await cp(kit,join(root,'kit'),{recursive:true})
  function call(cmd,args=[],code=0,env={}) {
    const r = spawnSync(process.execPath,[cli,cmd,dir,...args],{encoding:'utf8',cwd:root,env:{...process.env,...env}})
    assert.equal(r.status,code,`${cmd}: ${r.stderr || r.stdout}`)
    return JSON.parse(code===1 ? r.stderr : r.stdout)
  }
  call('create',['--template',template,'--title','提灯试跑'])
  return {root,cli,dir,wx,call}
}
const json = async file => JSON.parse(await readFile(file,'utf8'))
for (const template of ['collector','voxel']) test(`${template} builds offline from a relocated kit and emits a native package with license`, async t => {
  const {dir,wx,call} = await fixture(t,template)
  const first = call('build'), result = call('export-wechat',['--appid','wx0123456789abcdef'])
  assert.equal(result.buildId,first.buildId)
  assert.ok(result.packageBytes < 4194304)
  assert.equal(result.packageBytes,Object.values(result.breakdown).reduce((a,b)=>a+b))
  const html = await readFile(first.artifact,'utf8'), entry = await readFile(join(wx,'game.js'),'utf8')
  for (const code of [html,entry]) assert.match(code,/Copyright \(c\) 2026 ZSeven—W[\s\S]+THE SOFTWARE IS PROVIDED/u)
  assert.match(html,/connect-src 'none'/u)
  assert.match(html,/data:image\/png;base64/u)
  assert.match(entry,/require\('\.\/weapp-adapter.js'\)/u)
  assert.ok((await readFile(join(wx,'js','core-game.js'),'utf8')).includes(await readFile(join(dir,'game.js'),'utf8')))
  assert.equal((await json(join(wx,'project.config.json'))).compileType,'game')
  if (template==='voxel') {
    assert.ok((await stat(join(wx,'js','three.js'))).size > 700000)
    for (const code of [html,entry]) assert.match(code,/Copyright © 2010-2026 three.js authors/u)
    assert.equal((await readFile(join(dir,'game.js'),'utf8')).match(/new THREE.WebGLRenderer/g).length,1)
  } else {
    for (const f of await readdir(join(wx,'images'))) assert.equal((await readFile(join(wx,'images',f))).subarray(1,4).toString(),'PNG')
  }
  assert.equal(call('export-wechat').appid,'wx0123456789abcdef')
  assert.equal(call('versions').length,1)
})

test('snapshots deduplicate builds, preserve unsaved work, validate content and restore both code and assets',async t=>{
  const {dir,call} = await fixture(t)
  const first = call('build'), source = join(dir,'game.js'), before = await readFile(source,'utf8'), extra = join(dir,'assets','credits.txt')
  await writeFile(source,before+'\n// unreleased change\n'); await writeFile(extra,'asset credits')
  const result = call('restore',['--version','1'])
  assert.equal(result.buildId,first.buildId); assert.equal(await readFile(source,'utf8'),before)
  await assert.rejects(stat(extra),{code:'ENOENT'})
  assert.deepEqual(call('versions').map(v=>v.number),[3,2,1])
  call('restore',['--version','2']); assert.equal(await readFile(extra,'utf8'),'asset credits')
  const metaFile = join(dir,'.studio','versions','1.json'), meta = await json(metaFile)
  const snapFile = join(dir,'.studio','snapshots',meta.files['game.js']); await writeFile(snapFile,'corrupt')
  assert.equal(call('restore',['--version','1'],1).error,'BAD_VERSION')
  assert.match(await readFile(source,'utf8'),/unreleased change/u)
})

test('bad paths, overwrites and package-budget violations leave source and previous export intact',async t=>{
  const {dir,wx,call} = await fixture(t)
  assert.equal(call('create',[],1).error,'EEXIST')
  call('export-wechat'); const entry = await readFile(join(wx,'game.js'))
  await writeFile(join(wx,'js','core-game.js'),'hand-edited output')
  assert.equal(call('export-wechat',[],1).error,'WX_CONFLICT')
  assert.equal(await readFile(join(wx,'js','core-game.js'),'utf8'),'hand-edited output')
  const m = await json(join(dir,'game.json')); m.slots.hero.file='../outside.png'; await writeFile(join(dir,'game.json'),JSON.stringify(m))
  assert.equal(call('build',[],1).error,'BAD_MANIFEST')
  m.slots.hero.file='assets/hero.png'; await writeFile(join(dir,'game.json'),JSON.stringify(m)); await rm(join(wx,'js','core-game.js'))
  await writeFile(join(dir,'assets','hero.png'),Buffer.alloc(4194305))
  assert.equal(call('export-wechat',[],1).error,'WX_PACKAGE_TOO_LARGE')
  assert.deepEqual(await readFile(join(wx,'game.js')),entry)
})

test('exported collector boots in CommonJS with wx touch / image / canvas bridge',async t=>{
  const {wx,call} = await fixture(t)
  call('export-wechat')
  let start
  const ctx = new Proxy({}, {get:(_obj,key)=>key==='measureText' ? ()=>({width:20}) : key==='createLinearGradient'||key==='createRadialGradient' ? ()=>({addColorStop(){}}) : ()=>{}})
  globalThis.GameGlobal = {requestAnimationFrame:()=>1,cancelAnimationFrame(){}}
  globalThis.wx = {createCanvas:()=>({width:390,height:844,style:{},getContext:()=>ctx}),createImage:()=>({}),getWindowInfo:()=>({windowWidth:390,windowHeight:844,pixelRatio:2}),getMenuButtonBoundingClientRect:()=>({top:51,bottom:83,left:291,right:378,width:87,height:32}),onTouchStart(fn){start=fn},getStorageSync(){return ''}}
  try {
    createRequire(join(wx,'game.js'))('./game.js')
    const win = globalThis.GameGlobal.window
    assert.equal(win.GAME.isWeChatMiniGame,true); assert.equal(win.GAME.safeArea.topHudY,91)
    assert.equal(win.__gameState().phase,'title'); const touch = {identifier:0,clientX:195,clientY:420}; start({touches:[touch],changedTouches:[touch]}); assert.equal(win.__gameState().phase,'playing')
  } finally { delete globalThis.wx; delete globalThis.GameGlobal }
})

test('custom SVG export explains the optional dependency and preserves previous package',async t=>{
  const {dir,wx,root,call} = await fixture(t)
  call('export-wechat'); const m = await json(join(dir,'game.json')); m.slots.hero.file='assets/hero.svg'; await writeFile(join(dir,'game.json'),JSON.stringify(m))
  await writeFile(join(dir,m.slots.hero.file),'<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><circle cx="4" cy="4" r="3"/></svg>')
  const old = await readFile(join(wx,'images','hero.png'))
  const fail = call('export-wechat',[],1,{STUDIO_PLAYWRIGHT_CORE:join(root,'missing-dependency')}); assert.equal(fail.error,'WX_SVG'); assert.match(fail.message,/playwright-core/)
  assert.deepEqual(await readFile(join(wx,'images','hero.png')),old)
  if (process.env.STUDIO_PLAYWRIGHT_CORE) {
    call('export-wechat'); const updated = await readFile(join(wx,'images','hero.png')); assert.equal(updated.subarray(1,4).toString(),'PNG'); assert.notDeepEqual(updated,old)
  }
})

test('Codex asset generation delegates to the host adapter and standalone mode never starts an old CLI', async t => {
  const {dir, call} = await fixture(t)
  const { generateSlotAsset } = await import('../studio-engine/core/operations.mjs')
  const image = await readFile(join(kit, 'template', 'collector', 'assets', 'hero.png'))
  const calls = []
  const result = await generateSlotAsset({ dir, slot: 'hero', prompt: '提灯精灵', count: 1, provider: 'codex',
    codexGenerate: async input => { calls.push(input); return { image, tokens: null, model: 'selected-responses' } } })
  assert.equal(result.provider, 'codex')
  assert.equal(result.model, 'selected-responses')
  assert.equal(result.candidates.length, 1)
  assert.equal(calls.length, 1)
  assert.match(calls[0].workDir, /codex-runs/u)
  const rejected = call('generate-asset', ['--slot', 'hero', '--prompt', 'test', '--provider', 'codex'], 1, { OPENAI_API_KEY: '' })
  assert.match(JSON.stringify(rejected), /DSH/u)
})
