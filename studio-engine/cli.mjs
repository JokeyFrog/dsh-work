#!/usr/bin/env node
import { mkdir, open, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { create, guardProject, loadManifest } from './core/project.mjs'
import { buildProject } from './core/build.mjs'
import { listVersions, restoreFiles } from './core/versions.mjs'
import { exportWechat } from './core/wechat.mjs'
import { playtest } from './core/playtest.mjs'
import { StudioError, writeJson } from './core/util.mjs'

const help = `Studio Engine · 本地小游戏工具包（Node.js 20+）
  node cli.mjs create <新目录> [--template collector|voxel] [--title 名称] [--orientation portrait|landscape]
  node cli.mjs build <项目> [--note 版本说明]
  node cli.mjs versions <项目>
  node cli.mjs restore <项目> --version N
  node cli.mjs export-wechat <项目> [--appid touristappid|wx...]
  node cli.mjs playtest <项目> [--seconds 1..60] [--platform wechat|web]
create 不覆盖已有目录。build 输出 dist/index.html；export-wechat 生成开发者工具可导入的 wx-minigame/。
playtest 需要本机 playwright-core + Chrome/Edge，运行可信项目并保存报告和截图；不是真机核验。`
const allow = {create:['template','title','orientation'],build:['note'],versions:[],restore:['version'],'export-wechat':['appid'],playtest:['seconds','platform']}
const positive = (str,max) => /^[1-9][0-9]*$/u.test(str) && Number(str) <= max
async function main(args) {
  if (!args.length || (args.length === 1 && ['help','--help','-h'].includes(args[0]))) { console.log(help); return }
  const [cmd,path,...rest] = args, options = Object.create(null)
  if (!Object.hasOwn(allow,cmd) || !path?.trim() || path.startsWith('--')) throw new StudioError(help,'USAGE')
  for (let i=0;i<rest.length;i+=2) {
    const key = rest[i].slice(2), value = rest[i+1]
    if (!rest[i].startsWith('--') || !allow[cmd].includes(key) || Object.hasOwn(options,key) || value === undefined || value.startsWith('--')) throw new StudioError(`非法或缺值参数：${rest[i]}\n${help}`,'USAGE')
    options[key] = value
  }
  const dir = resolve(path)
  if (cmd === 'create') return create(dir,options)
  await guardProject(dir)
  await loadManifest(dir)
  if (cmd === 'versions') return (await listVersions(dir)).map(({files,...meta})=>meta)
  if (cmd === 'restore' && !positive(options.version,999999999)) throw new StudioError('restore 需要正整数 --version N。','USAGE')
  if (cmd === 'playtest' && options.seconds !== undefined && !positive(options.seconds,60)) throw new StudioError('试玩时长限 1–60 秒。','USAGE')
  await mkdir(join(dir,'.studio'),{recursive:true})
  const lock = join(dir,'.studio','cli.lock')
  let fd
  try { fd = await open(lock,'wx') } catch (e) {
    if (e.code !== 'EEXIST') throw e
    throw new StudioError('同一工程有其他命令运行。如果上次异常退出，请确认没有进程在用后手动移除 .studio/cli.lock。','PROJECT_BUSY')
  }
  try {
    await fd.writeFile(String(process.pid))
    if (cmd === 'build') return await buildProject(dir,options.note)
    if (cmd === 'export-wechat') return await exportWechat(dir,options)
    if (cmd === 'restore') {
      if (!(await listVersions(dir)).some(v=>v.number===Number(options.version))) throw new StudioError('版本不存在。','NO_VERSION')
      await buildProject(dir,'恢复前自动保存')
      await restoreFiles(dir,Number(options.version))
      return await buildProject(dir,`恢复版本 ${options.version}`)
    }
    const report = await playtest(dir,{platform:options.platform ?? 'wechat', seconds:Number(options.seconds ?? 10)})
    const passed = !report.errors.length && !report.requests.length && report.phases.some(p=>p.phase==='playing')
    const output = {...report,passed,reportPath:join(report.runDir,'report.json')}
    await writeJson(output.reportPath,output)
    if (!passed) process.exitCode = 2
    return output
  } finally { await fd.close(); await unlink(lock) }
}
try { const result = await main(process.argv.slice(2)); if (result !== undefined) console.log(JSON.stringify(result,null,2)) }
catch (e) { console.error(JSON.stringify({error:e.code ?? 'STUDIO_ERROR',message:e.message},null,2)); process.exitCode=1 }
