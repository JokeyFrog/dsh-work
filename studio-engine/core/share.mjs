// Temporary read-only LAN / cloudflared preview server for a built game.
import { randomBytes } from 'node:crypto'
import { rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { paths } from './project.mjs'
import { qrSvg } from './qrcode.mjs'
import { activeShares, pendingShares, shareInfo } from './share-state.mjs'
import { openTunnel, requireCloudflared } from './tunnel.mjs'
import { StudioError } from './util.mjs'

let nextGeneration = 0

export function lanAddress() {
  const ifs = networkInterfaces()
  for (const list of Object.values(ifs)) {
    for (const addr of list ?? []) {
      if (addr.family === 'IPv4' && !addr.internal) return addr.address
    }
  }
  return undefined
}

function closeRegisteredShare(dir) {
  const share = activeShares.get(dir)
  if (!share) return false
  activeShares.delete(dir)
  clearTimeout(share.timer)
  share.tunnel?.stop()
  share.server.closeAllConnections()
  share.server.close()
  try { rmSync(join(dir, '.studio', 'share-url.json'), { force: true }) } catch { /* ignore */ }
  return true
}

export function stopShare(dir) {
  const hadPending = pendingShares.delete(dir)
  const hadShare = closeRegisteredShare(dir)
  return hadPending || hadShare
}

export function stopAllShares() {
  for (const dir of new Set([...pendingShares.keys(), ...activeShares.keys()])) stopShare(dir)
}

export { shareInfo }

export async function startShare(dir, minutes = 30, options = {}) {
  const scope = options.scope === 'public' ? 'public' : 'lan'
  const bindHost = scope === 'public' ? '127.0.0.1' : (options.host ?? lanAddress() ?? '127.0.0.1')
  const generation = ++nextGeneration
  pendingShares.set(dir, generation)
  const cancelled = () => pendingShares.get(dir) !== generation || Boolean(options.signal?.aborted)
  try {
    try { await readFile(paths.artifact(dir)) }
    catch { throw new StudioError('请先构建游戏（build）再开启预览分享。', 'NO_BUILD') }
    if (cancelled()) throw new StudioError('分享已在启动前取消。', 'CANCELLED')

    const command = scope === 'public' ? requireCloudflared(options.cloudflaredPath) : undefined
    closeRegisteredShare(dir)
    const token = randomBytes(18).toString('base64url')
    const server = createServer((req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return }
      if (req.url === `/${token}`) { res.writeHead(302, { location: `/${token}/` }).end(); return }
      if (req.url !== `/${token}/`) { res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found'); return }
      readFile(paths.artifact(dir)).then((html) => {
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
          'x-robots-tag': 'noindex, nofollow',
        })
        res.end(req.method === 'HEAD' ? undefined : html)
      }, () => { res.writeHead(404).end() })
    })
    const closeServer = () => { server.closeAllConnections(); server.close() }
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, bindHost, () => { server.off('error', reject); resolve() })
    })
    if (cancelled()) { closeServer(); throw new StudioError('分享已在启动前取消。', 'CANCELLED') }

    const port = server.address().port
    let tunnel
    if (scope === 'public') {
      try {
        tunnel = await openTunnel(port, { command, timeoutMs: options.tunnelTimeoutMs, signal: options.signal })
      } catch (err) {
        closeServer()
        throw err
      }
      if (cancelled()) { tunnel.stop(); closeServer(); throw new StudioError('分享已在启动前取消。', 'CANCELLED') }
    }
    const ttl = options.ttlMs ?? Math.min(240, Math.max(1, Math.round(minutes))) * 60_000
    const url = tunnel ? `${tunnel.url}/${token}/` : `http://${bindHost}:${port}/${token}/`
    const stopThis = () => {
      if (activeShares.get(dir) !== share) return
      stopShare(dir)
      options.onStopped?.()
    }
    const share = {
      url,
      qrSvg: qrSvg(url),
      expiresAt: new Date(Date.now() + ttl).toISOString(),
      scope,
      server,
      ...(tunnel ? { tunnel } : {}),
      timer: setTimeout(stopThis, ttl),
    }
    share.timer.unref()
    activeShares.set(dir, share)
    if (tunnel) void tunnel.exited.then(stopThis)
    return shareInfo(dir)
  } finally {
    if (pendingShares.get(dir) === generation) pendingShares.delete(dir)
  }
}
