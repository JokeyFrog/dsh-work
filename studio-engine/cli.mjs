#!/usr/bin/env node
import { mkdir, open, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  applyCandidate, auditProjectQuality, buildProject, create, exportProjectHtml, exportWall, exportWechat,
  generateSlotAsset, listGames, listVersions, playtest, previewProjectWechat, publishProjectToPages,
  restoreProjectVersion, revertSlot, saveProjectDesign, shareProjectGame, stopProjectShare, uploadWechat,
} from './core/operations.mjs'
import { guardProject, loadManifest, parseSlots } from './core/project.mjs'
import { StudioError, writeJson } from './core/util.mjs'

const help = `Studio Engine · 本地小游戏工具包（Node.js 20+）
  node cli.mjs list <工作区目录>
  node cli.mjs create <新目录> [--template collector|voxel] [--title 名称] [--orientation portrait|landscape] [--slots JSON]
  node cli.mjs build <项目> [--note 版本说明]
  node cli.mjs export <项目> [--name 文件名]
  node cli.mjs export-wall <工作区目录> [--projects a,b] [--lang zh|en] [--name 文件名]
  node cli.mjs versions <项目>
  node cli.mjs restore <项目> --version N
  node cli.mjs export-wechat <项目> [--appid touristappid|wx...]
  node cli.mjs preview-wechat <项目> [--appid wx...] [--cli 路径]
  node cli.mjs upload-wechat <项目> --version 1.0.0 [--desc 说明] [--appid wx...] [--confirm-token token] [--cli 路径]
  node cli.mjs share <项目> [--minutes 30] [--scope lan|public] [--cloudflared 路径]
  node cli.mjs publish <项目> [--repo dsh-games] [--lang zh|en] [--remove] [--gh 路径]
  node cli.mjs publish-wall <工作区目录> [--projects a,b] [--repo dsh-games] [--lang zh|en] [--remove] [--gh 路径]
  node cli.mjs generate-asset <项目> --slot hero --prompt 描述 [--count 2] [--quality medium] [--provider auto|openai|gemini] [--reference 路径]
  node cli.mjs apply-asset <项目> --slot hero --candidate 1
  node cli.mjs revert-asset <项目> --slot hero
  node cli.mjs design <项目> [--core-loop 描述] [--touch 描述] [--art 描述] [--juice 描述] [--goal 描述] [--ref 笔记] [--confirmed]
  node cli.mjs audit <项目>
  node cli.mjs playtest <项目> [--seconds 1..60] [--platform wechat|web]`

const allow = {
  list: [],
  create: ['template', 'title', 'orientation', 'slots'],
  build: ['note'],
  export: ['name'],
  'export-wall': ['projects', 'lang', 'name'],
  versions: [],
  restore: ['version'],
  'export-wechat': ['appid'],
  'preview-wechat': ['appid', 'cli'],
  'upload-wechat': ['version', 'desc', 'appid', 'confirm-token', 'cli'],
  share: ['minutes', 'scope', 'cloudflared'],
  publish: ['repo', 'lang', 'remove', 'gh'],
  'publish-wall': ['projects', 'repo', 'lang', 'remove', 'gh'],
  'generate-asset': ['slot', 'prompt', 'count', 'quality', 'provider', 'reference'],
  'apply-asset': ['slot', 'candidate'],
  'revert-asset': ['slot'],
  design: ['core-loop', 'touch', 'art', 'juice', 'goal', 'ref', 'confirmed'],
  audit: [],
  playtest: ['seconds', 'platform'],
}
const boolFlags = new Set(['remove', 'confirmed'])
const positive = (str, max) => /^[1-9][0-9]*$/u.test(str) && Number(str) <= max

async function withLock(dir, fn) {
  await mkdir(join(dir, '.studio'), { recursive: true })
  const lock = join(dir, '.studio', 'cli.lock')
  let fd
  try { fd = await open(lock, 'wx') }
  catch (e) {
    if (e.code !== 'EEXIST') throw e
    throw new StudioError('同一工程有其他命令运行。如果上次异常退出，请确认没有进程在用后手动移除 .studio/cli.lock。', 'PROJECT_BUSY')
  }
  try {
    await fd.writeFile(String(process.pid))
    return await fn()
  } finally {
    await fd.close()
    await unlink(lock).catch(() => undefined)
  }
}

async function main(args) {
  if (!args.length || (args.length === 1 && ['help', '--help', '-h'].includes(args[0]))) {
    console.log(help)
    return
  }
  const [cmd, path, ...rest] = args
  const options = Object.create(null)
  if (!Object.hasOwn(allow, cmd) || !path?.trim() || path.startsWith('--')) throw new StudioError(help, 'USAGE')

  for (let i = 0; i < rest.length; ) {
    const flag = rest[i]
    if (!flag.startsWith('--')) throw new StudioError(`非法参数：${flag}\n${help}`, 'USAGE')
    const key = flag.slice(2)
    if (!allow[cmd].includes(key) || Object.hasOwn(options, key)) throw new StudioError(`非法或重复参数：${flag}\n${help}`, 'USAGE')
    if (boolFlags.has(key)) {
      options[key] = true
      i += 1
    } else {
      const value = rest[i + 1]
      if (value === undefined || value.startsWith('--')) throw new StudioError(`缺少参数值：${flag}\n${help}`, 'USAGE')
      options[key] = value
      i += 2
    }
  }

  const dir = resolve(path)
  if (cmd === 'create') return create(dir, { ...options, slots: parseSlots(options.slots) })
  if (cmd === 'list') return listGames(dir)
  if (cmd === 'export-wall') {
    const projects = options.projects ? options.projects.split(',').map(s => s.trim()).filter(Boolean) : undefined
    return exportWall({ root: dir, projects, lang: options.lang, name: options.name })
  }
  if (cmd === 'publish-wall') {
    const projects = options.projects ? options.projects.split(',').map(s => s.trim()).filter(Boolean) : undefined
    return publishProjectToPages({ cwd: dir, wall: true, projects, githubRepo: options.repo, lang: options.lang, remove: Boolean(options.remove), ghPath: options.gh })
  }

  await guardProject(dir)
  await loadManifest(dir)

  if (cmd === 'versions') return (await listVersions(dir)).map(({ files, ...meta }) => meta)
  if (cmd === 'restore' && !positive(options.version, 1e9)) throw new StudioError('请提供正整数 --version。', 'USAGE')
  if (cmd === 'playtest' && options.seconds !== undefined && !positive(options.seconds, 60)) throw new StudioError('试玩时长限 1–60 秒。', 'USAGE')

  if (cmd === 'share') {
    const minutes = options.minutes ? Number(options.minutes) : 30
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 240) throw new StudioError('分享时长限 1–240 分钟。', 'USAGE')
    const info = await shareProjectGame(dir, minutes, options.scope ?? 'lan', { cloudflaredPath: options.cloudflared })
    console.log(JSON.stringify(info, null, 2))
    await new Promise(resolveWait => {
      const stop = () => { void stopProjectShare(dir).finally(resolveWait) }
      process.once('SIGINT', stop)
      process.once('SIGTERM', stop)
      setTimeout(stop, Math.round(minutes) * 60_000).unref()
    })
    return
  }

  return withLock(dir, async () => {
    if (cmd === 'build') return buildProject(dir, options.note)
    if (cmd === 'export') return exportProjectHtml(dir, options.name)
    if (cmd === 'export-wechat') return exportWechat(dir, options)
    if (cmd === 'preview-wechat') return previewProjectWechat(dir, { appid: options.appid, cliPath: options.cli })
    if (cmd === 'upload-wechat') {
      return uploadWechat(dir, {
        version: options.version,
        desc: options.desc,
        appid: options.appid,
        confirmToken: options['confirm-token'],
        cliPath: options.cli,
      })
    }
    if (cmd === 'publish') {
      return publishProjectToPages({
        cwd: dir,
        dir,
        wall: false,
        githubRepo: options.repo,
        lang: options.lang,
        remove: Boolean(options.remove),
        ghPath: options.gh,
      })
    }
    if (cmd === 'restore') return restoreProjectVersion(dir, Number(options.version))
    if (cmd === 'generate-asset') {
      if (!options.slot || !options.prompt) throw new StudioError('必须提供 --slot 与 --prompt。', 'USAGE')
      return generateSlotAsset({
        dir,
        slot: options.slot,
        prompt: options.prompt,
        count: options.count ? Number(options.count) : 2,
        quality: options.quality ?? 'medium',
        provider: options.provider ?? 'auto',
        referencePath: options.reference,
        openaiApiKey: process.env.OPENAI_API_KEY,
        openaiBaseUrl: process.env.OPENAI_BASE_URL,
        geminiApiKey: process.env.GEMINI_API_KEY,
        geminiBaseUrl: process.env.GEMINI_BASE_URL,
        ...(process.env.STUDIO_GEMINI_IMAGE_MODEL?.trim() ? { geminiModel: process.env.STUDIO_GEMINI_IMAGE_MODEL.trim() } : {}),
      })
    }
    if (cmd === 'apply-asset') {
      if (!options.slot || !options.candidate) throw new StudioError('必须提供 --slot 与 --candidate。', 'USAGE')
      return applyCandidate(dir, options.slot, options.candidate)
    }
    if (cmd === 'revert-asset') {
      if (!options.slot) throw new StudioError('必须提供 --slot。', 'USAGE')
      return revertSlot(dir, options.slot)
    }
    if (cmd === 'design') {
      return saveProjectDesign(dir, {
        ...(options['core-loop'] !== undefined ? { coreLoop: options['core-loop'] } : {}),
        ...(options.touch !== undefined ? { touchControls: options.touch } : {}),
        ...(options.art !== undefined ? { artStyle: options.art } : {}),
        ...(options.juice !== undefined ? { juiceAndAudio: options.juice } : {}),
        ...(options.goal !== undefined ? { sessionAndGoal: options.goal } : {}),
        ...(options.ref !== undefined ? { referenceNotes: options.ref } : {}),
        ...(options.confirmed !== undefined ? { confirmed: Boolean(options.confirmed), confirmedBy: 'cli' } : {}),
      })
    }
    if (cmd === 'audit') {
      return auditProjectQuality(dir)
    }
    const report = await playtest(dir, { platform: options.platform ?? 'wechat', seconds: Number(options.seconds ?? 10) })
    const passed = !report.errors.length && !report.requests.length && report.phases.some(p => p.phase === 'playing')
    const output = { ...report, passed, reportPath: join(report.runDir, 'report.json') }
    await writeJson(output.reportPath, output)
    if (!passed) process.exitCode = 2
    return output
  })
}

try {
  const result = await main(process.argv.slice(2))
  if (result !== undefined) console.log(JSON.stringify(result, null, 2))
} catch (e) {
  console.error(JSON.stringify({ error: e.code ?? 'STUDIO_ERROR', message: e.message }, null, 2))
  process.exitCode = 1
}
