import { execFile, spawn } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { promisify } from 'node:util'
import { StudioError } from '../util.mjs'

const runExec = promisify(execFile)
export const CODEX_EFFORTS = ['minimal', 'low', 'medium', 'high']
const IMAGE_FILE = /\.(?:png|jpe?g|webp)$/iu
const LOG_LIMIT = 24_000
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/gu

let resolved

function isExecutable(path) {
  try {
    accessSync(path, process.platform === 'win32' ? constants.F_OK : constants.X_OK)
    return statSync(path).isFile()
  } catch { return false }
}

export async function resolveCodex(configured) {
  if (configured !== undefined && configured !== '') {
    if (isExecutable(configured)) return configured
    throw new StudioError(`未找到指定的 Codex CLI：${configured}`, 'NO_CODEX')
  }
  const names = process.platform === 'win32' ? ['codex.cmd', 'codex.exe', 'codex'] : ['codex']
  resolved ??= (async () => {
    for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
      for (const name of names) {
        const candidate = join(dir, name)
        if (isExecutable(candidate)) return candidate
      }
    }
    if (process.platform === 'win32') return undefined
    try {
      const shell = process.env.SHELL || '/bin/sh'
      const { stdout } = await runExec(shell, ['-ilc', 'command -v codex'], { timeout: 10_000 })
      const line = stdout.trim().split('\n').map(l => l.trim()).reverse().find(l => l.startsWith('/'))
      if (line && isExecutable(line)) return line
    } catch { /* ignore */ }
    return undefined
  })()
  const found = await resolved
  if (!found) {
    resolved = undefined
    throw new StudioError('未找到 Codex CLI。请先安装 `@openai/codex` 并执行 `codex login`，或在配置中指定 codexPath。', 'NO_CODEX')
  }
  return found
}

export function codexPrompt(prompt, transparent = true, referenceFile) {
  const format = transparent
    ? 'Square 1024x1024 PNG with a genuinely transparent background (real alpha channel; no white, black or checkerboard backdrop).'
    : 'Landscape 3:2 (about 1536x1024) opaque image that fills the whole frame.'
  return '$imagegen Generate exactly one image with the built-in image_gen tool, then copy the generated file into the current directory as image.png. '
    + 'Do not write or run scripts to inspect or change the image, do not create any other files, and do not ask questions.\n'
    + `Image: ${prompt}\nFormat: ${format}`
    + (referenceFile ? `\nReference: ./${referenceFile} is an input picture to follow for the subject's design, colours and style; do not edit, move or return it.` : '')
}

async function findImage(workDir) {
  const preferred = join(workDir, 'image.png')
  try { await stat(preferred); return preferred } catch { /* ignore */ }
  let newest
  for (const name of await readdir(workDir)) {
    if (!IMAGE_FILE.test(name) || name.startsWith('reference.')) continue
    const info = await stat(join(workDir, name))
    if (info.isFile() && (!newest || info.mtimeMs > newest.time)) {
      newest = { path: join(workDir, name), time: info.mtimeMs }
    }
  }
  return newest?.path
}

export async function codexGenerate({ command, workDir, prompt, transparent = true, referenceFile, effort = 'low', model, timeoutMs = 15 * 60_000, signal }) {
  await mkdir(workDir, { recursive: true })
  const started = Date.now()
  let log = ''
  const append = chunk => {
    log += chunk.toString('utf8')
    if (log.length > LOG_LIMIT * 2) log = log.slice(-LOG_LIMIT)
  }
  const args = [
    'exec',
    '--skip-git-repo-check',
    '-s', 'workspace-write',
    '-C', workDir,
    '-c', 'approval_policy="never"',
    '-c', `model_reasoning_effort="${effort}"`,
    ...(model ? ['-m', model] : []),
    '-',
  ]
  const fullPrompt = codexPrompt(prompt, transparent, referenceFile)
  const isCmd = process.platform === 'win32' && /\.(?:bat|cmd)$/iu.test(command)
  const bin = isCmd ? (process.env.ComSpec || 'cmd.exe') : command
  const finalArgs = isCmd ? ['/d', '/c', command, ...args] : args

  const exit = await new Promise((resolveRun) => {
    const env = { ...process.env, NO_COLOR: '1' }
    delete env.FORCE_COLOR
    const child = spawn(bin, finalArgs, {
      cwd: workDir,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let reason
    const stop = why => {
      reason ??= why
      try { child.kill('SIGTERM') } catch { /* ignore */ }
      setTimeout(() => { try { child.kill('SIGKILL') } catch { /* ignore */ } }, 5_000).unref()
    }
    const timer = setTimeout(() => stop('timeout'), timeoutMs)
    const onAbort = () => stop('aborted')
    if (signal?.aborted) onAbort()
    else signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.on('data', append)
    child.stderr.on('data', append)
    const finish = result => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolveRun({ ...result, ...(reason ? { reason } : {}) })
    }
    child.on('error', error => finish({ code: null, error }))
    child.on('close', code => finish({ code }))
    child.stdin.end(fullPrompt)
  })
  log = log.replace(ANSI, '')
  await writeFile(join(workDir, 'codex.log'), log.slice(-LOG_LIMIT)).catch(() => undefined)
  if (exit.error) {
    if (exit.error.code === 'ENOENT') throw new StudioError(`未找到 Codex CLI：${command}`, 'NO_CODEX')
    throw new StudioError(`启动 Codex 失败：${exit.error.message}`, 'PROVIDER')
  }
  const file = await findImage(workDir)
  if (!file && exit.reason === 'aborted') throw new StudioError('Codex 生图已取消。', 'CANCELLED')
  if (!file && exit.reason === 'timeout') throw new StudioError(`Codex 生图超时（${Math.round(timeoutMs / 60_000)} 分钟）。`, 'TIMEOUT')
  if (!file) throw new StudioError(`Codex 退出（${exit.code}）但未生成图片：${log.trim().slice(-400) || '无输出'}`, 'PROVIDER')
  const used = /tokens used\s*\n?\s*([\d,]+)/iu.exec(log)?.[1]
  return {
    image: new Uint8Array(await readFile(file)),
    tokens: used === undefined ? null : Number(used.replace(/,/gu, '')),
    seconds: Math.round((Date.now() - started) / 1000),
  }
}
