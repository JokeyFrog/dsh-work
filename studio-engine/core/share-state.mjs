// Shared in-memory registry of active preview servers so assets.mjs and share.mjs avoid circular imports.
export const activeShares = new Map()
export const pendingShares = new Map()

export function shareInfo(dir) {
  const s = activeShares.get(dir)
  if (!s) return null
  return {
    url: s.url,
    qrSvg: s.qrSvg,
    expiresAt: s.expiresAt,
    scope: s.scope,
  }
}
