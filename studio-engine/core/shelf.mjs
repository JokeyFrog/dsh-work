// Workspace game scanner: discovers Studio game directories up to depth 2 without following symlinks.
import { readdir, readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'

const SKIP = new Set(['.git', 'node_modules', '.studio', 'dist', 'exports', 'wx-minigame', '.next', 'coverage'])
const IMAGE = /\.(?:png|jpe?g|webp|svg)$/iu
const DEFAULTS = { maxDepth: 2, maxEntries: 600, concurrency: 6 }

async function readJsonSafe(path) {
  try { return JSON.parse(await readFile(path, 'utf8')) } catch { return null }
}

async function hasGameManifest(dir) {
  const m = await readJsonSafe(join(dir, 'game.json'))
  if (!m || typeof m !== 'object' || m.schema !== 1 || !['collector', 'voxel'].includes(m.template)) return false
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    return entries.some(e => e.isFile() && e.name === 'game.js')
  } catch { return false }
}

export async function findGameDirs(root, signal = new AbortController().signal, options = {}) {
  const { maxDepth, maxEntries } = { ...DEFAULTS, ...options }
  const dirs = []
  let seen = 0
  let partial = false

  async function walk(dir, depth) {
    if (signal.aborted || seen >= maxEntries) { partial = true; return }
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
    const names = new Set(entries.filter(e => e.isFile()).map(e => e.name))
    if (names.has('game.json') && names.has('game.js') && await hasGameManifest(dir)) {
      dirs.push(dir)
      return
    }
    if (depth >= maxDepth) return
    for (const entry of entries) {
      if (signal.aborted || seen >= maxEntries) { partial = true; return }
      if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith('.') || SKIP.has(entry.name)) continue
      seen++
      await walk(join(dir, entry.name), depth + 1)
    }
  }

  await walk(root, 0)
  return { dirs, partial }
}

async function pickCover(project, manifest) {
  try {
    const playtests = join(project, '.studio', 'playtest')
    const runs = (await readdir(playtests, { withFileTypes: true }))
      .filter(e => e.isDirectory() && e.name.startsWith('run-'))
      .map(e => e.name).sort().reverse()
    for (const run of runs.slice(0, 3)) {
      const shots = new Set((await readdir(join(playtests, run))).map(n => n))
      for (const shot of ['mid.jpg', 'title.jpg', 'end.jpg']) {
        if (shots.has(shot)) return join(playtests, run, shot)
      }
    }
  } catch { /* no playtests yet */ }
  const slots = manifest?.slots ?? {}
  const hero = slots.hero ?? Object.values(slots)[0]
  const file = typeof hero?.file === 'string' ? hero.file : undefined
  return file && IMAGE.test(file) && !file.startsWith('/') && !file.includes('..') ? join(project, file) : undefined
}

export async function describeGame(project) {
  const [manifest, state, published] = await Promise.all([
    readJsonSafe(join(project, 'game.json')),
    readJsonSafe(join(project, '.studio', 'state.json')),
    readJsonSafe(join(project, '.studio', 'published.json')),
  ])
  const title = [state?.title, manifest?.title].find(v => typeof v === 'string' && v.trim() !== '')
  const template = manifest?.template
  const orientation = (state?.orientation ?? manifest?.orientation) === 'landscape' ? 'landscape' : 'portrait'
  const versions = Array.isArray(state?.versions) ? state.versions : []
  const newest = versions[0]
  const updatedAt = typeof state?.updatedAt === 'string'
    ? state.updatedAt
    : (typeof newest?.createdAt === 'string' ? newest.createdAt : '')
  let built = Boolean(state?.build)
  if (!built) {
    try {
      const distEntries = await readdir(join(project, 'dist'))
      built = distEntries.includes('index.html')
    } catch { /* ignore */ }
  }
  let wxExported = Boolean(state?.wxExported)
  if (!wxExported) {
    try {
      const wxEntries = await readdir(join(project, 'wx-minigame'))
      wxExported = wxEntries.includes('game.js')
    } catch { /* ignore */ }
  }
  return {
    project,
    title: title ?? basename(project) ?? project,
    template: template ?? null,
    dimension: template === 'voxel' ? '3d' : template === 'collector' ? '2d' : undefined,
    orientation,
    built,
    wxExported,
    versions: versions.length,
    updatedAt,
    cover: await pickCover(project, manifest),
    published: published ?? null,
  }
}

export async function scanShelf(root, signal = new AbortController().signal, options = {}) {
  const { concurrency } = { ...DEFAULTS, ...options }
  const found = await findGameDirs(root, signal, options)
  const games = []
  for (let i = 0; i < found.dirs.length; i += concurrency) {
    if (signal.aborted) break
    games.push(...await Promise.all(found.dirs.slice(i, i + concurrency).map(dir => describeGame(dir))))
  }
  games.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)) || String(a.title).localeCompare(String(b.title)))
  return { games, partial: found.partial }
}
