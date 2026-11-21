// Temporary Cloudflare quick tunnel (trycloudflare.com) for public share links.
import { spawn } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { StudioError } from './util.mjs'

const DEFAULT_TIMEOUT_MS = 30_000
const LOG_LIMIT = 16_000
const TRYCLOUDFLARE_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/iu
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/gu

function isExecutable(path) {
  try {
    accessSync(path, process.platform === 'win32' ? constants.F_OK : constants.X_OK)
    return statSync(path).isFile()
  } catch { return false }
}

export function findCloudflared(configured) {
  if (configured !== undefined && configured !== '') {
    return isExecutable(configured) ? configured : undefined
  }
  const names = process.platform === 'win32' ? ['cloudflared.exe', 'cloudflared'] : ['cloudflared']
  for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    for (const name of names) {
      const candidate = join(dir, name)
      if (isExecutable(candidate)) return candidate
    }
  }
  if (process.platform !== 'win32') {
    for (const candidate of ['/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared']) {
      if (isExecutable(candidate)) return candidate
    }
  }
  return undefined
}

export function cloudflaredInstallCommand(platform = process.platform) {
  if (platform === 'win32') return 'winget install --id Cloudflare.cloudflared'
  if (platform === 'linux') return 'https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/'
  return 'brew install cloudflared'
}

export function cloudflaredInstallHint(platform = process.platform) {
  return `请先安装 cloudflared（${cloudflaredInstallCommand(platform)}）后再开通公网临时链接。`
}

export function requireCloudflared(configured, platform = process.platform) {
  const found = findCloudflared(configured)
  if (found) return found
  throw new StudioError(`未找到 cloudflared。${cloudflaredInstallHint(platform)}`, 'NO_TUNNEL')
}

function tailLines(text, lines = 10) {
  return text.replace(ANSI, '').trim().split(/\r?\n/u).map(l => l.trim()).filter(Boolean).slice(-lines).join(' | ').slice(0, 800)
}

export async function openTunnel(port, options = {}) {
  const command = requireCloudflared(options.command)
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const env = { ...process.env, NO_COLOR: '1' }
  delete env.FORCE_COLOR
  const child = spawn(command, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env,
  })
  let stdoutLog = '', stderrLog = '', dead = false, stopCalled = false, killTimer
  const exited = new Promise((resolve) => {
    const done = () => {
      if (dead) return
      dead = true
      if (killTimer !== undefined) clearTimeout(killTimer)
      resolve()
    }
    child.once('exit', done)
    child.once('close', done)
    child.once('error', done)
  })
  const stop = () => {
    if (stopCalled || dead) return
    stopCalled = true
    try { child.kill('SIGTERM') } catch { /* ignore */ }
    killTimer = setTimeout(() => { try { child.kill('SIGKILL') } catch { /* ignore */ } }, 3_000)
    killTimer.unref()
  }
  const url = await new Promise((resolve, reject) => {
    let settled = false
    const finish = fn => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      child.stdout?.off('data', onOut)
      child.stderr?.off('data', onErr)
      fn()
    }
    const check = text => {
      const m = TRYCLOUDFLARE_URL.exec(text.replace(ANSI, ''))
      if (m) finish(() => resolve(m[0].toLowerCase()))
    }
    const onOut = c => { stdoutLog = (stdoutLog + c.toString('utf8')).slice(-LOG_LIMIT * 2); check(stdoutLog) }
    const onErr = c => { stderrLog = (stderrLog + c.toString('utf8')).slice(-LOG_LIMIT * 2); check(stderrLog) }
    const timer = setTimeout(() => {
      finish(() => {
        stop()
        const detail = tailLines(stderrLog || stdoutLog, 10)
        reject(new StudioError(`等待 cloudflared 隧道超时（${Math.round(timeoutMs / 1000)}s）${detail ? `: ${detail}` : ''}`, 'TUNNEL_TIMEOUT'))
      })
    }, timeoutMs)
    const onAbort = () => {
      finish(() => {
        stop()
        reject(new StudioError('公网隧道已取消。', 'CANCELLED'))
      })
    }
    if (options.signal?.aborted) { onAbort(); return }
    options.signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout?.on('data', onOut)
    child.stderr?.on('data', onErr)
    child.once('error', err => {
      finish(() => {
        stop()
        reject(new StudioError(`启动 cloudflared 失败：${err.message}`, err.code === 'ENOENT' ? 'NO_TUNNEL' : 'TUNNEL_FAILED'))
      })
    })
    child.once('close', code => {
      finish(() => {
        const detail = tailLines(stderrLog || stdoutLog, 10)
        reject(new StudioError(`cloudflared 提前退出（${code ?? 'null'}）${detail ? `: ${detail}` : ''}`, 'TUNNEL_FAILED'))
      })
    })
  })
  return { url, pid: child.pid, stop, exited }
}
