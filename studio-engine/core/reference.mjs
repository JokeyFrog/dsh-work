import { readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { mimeOf, resolveInside, StudioError } from './util.mjs'

const MAX_REF_BYTES = 16 * 1024 * 1024

export async function loadReference(dir, refPath, attachments) {
  if (!refPath || !String(refPath).trim()) return undefined
  const raw = String(refPath).trim()
  let filePath
  let fromChat = false
  if (attachments && typeof attachments.fileHostPath === 'function' && !raw.includes('/') && !raw.includes('\\')) {
    try {
      const candidate = attachments.fileHostPath(raw)
      if (candidate) {
        const info = await stat(candidate)
        if (info.isFile()) { filePath = candidate; fromChat = true }
      }
    } catch { /* fallback to project file */ }
  }
  if (!filePath) filePath = resolveInside(dir, raw)
  const info = await stat(filePath).catch(() => null)
  if (!info?.isFile()) throw new StudioError(`找不到参考图：${raw}`, 'BAD_REFERENCE')
  if (info.size > MAX_REF_BYTES) throw new StudioError('参考图超过 16 MiB 上限。', 'BAD_REFERENCE')
  const mime = mimeOf(filePath)
  if (mime === 'image/svg+xml') throw new StudioError('参考图请使用 PNG、JPG 或 WebP。', 'BAD_REFERENCE')
  return {
    name: basename(filePath),
    ext: extname(filePath).toLowerCase() || '.png',
    mime,
    bytes: new Uint8Array(await readFile(filePath)),
    fromChat,
  }
}
