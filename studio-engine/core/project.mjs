import { copyFile, lstat, mkdir, readFile, readdir } from 'node:fs/promises'
import { basename, join, parse, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mimeOf, readJson, sha256, StudioError, writeJson } from './util.mjs'

export const templates = ['collector', 'voxel']
export const orientations = ['portrait', 'landscape']
export const RUNTIMES = ['three']
export const kitDir = fileURLToPath(new URL('../', import.meta.url))
export function templateDir(id) {
  if (!templates.includes(id)) throw new StudioError('模板须为 collector 或 voxel。', 'BAD_TEMPLATE')
  return join(kitDir, 'template', id)
}
export const paths = {
  manifest: d => join(d, 'game.json'),
  code: d => join(d, 'game.js'),
  artifact: d => join(d, 'dist', 'index.html'),
  exportDir: d => join(d, 'exports'),
  state: d => join(d, '.studio', 'state.json'),
  design: d => join(d, '.studio', 'design.json'),
  published: d => join(d, '.studio', 'published.json'),
  snapshots: d => join(d, '.studio', 'snapshots'),
  versions: d => join(d, '.studio', 'versions'),
  renders: d => join(d, '.studio', 'renders'),
  playtests: d => join(d, '.studio', 'playtest'),
  cover: d => join(d, '.studio', 'cover.jpg'),
  ledger: d => join(d, 'assets', 'ASSETS.json'),
  assetsDir: d => join(d, '.studio', 'assets'),
  candidates: (d, slot) => join(d, '.studio', 'assets', slot, 'candidates'),
  history: (d, slot) => join(d, '.studio', 'assets', slot, 'history'),
  jobs: d => join(d, '.studio', 'jobs'),
  codexRun: (d, id) => join(d, '.studio', 'codex-runs', id),
}
export const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v)
const safeName = /^(?!\.)(?!.*[ .]$)(?!(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$))[^<>:"/\\|?*\x00-\x1f%]{1,128}$/iu
export function assetFile(rel) { return typeof rel === 'string' && rel.startsWith('assets/') && safeName.test(rel.slice(7)) }
export function slotName(s) { return /^[A-Za-z][A-Za-z0-9_]{0,31}$/u.test(s) && !(s in Object.prototype) && safeName.test(s) }
export async function statOptional(path) { try { return await lstat(path) } catch (e) { if (e.code !== 'ENOENT') throw e; return null } }
// A CLI is local, but project metadata must not follow links outside its project.
async function inspect(path, recursive) {
  const s = await statOptional(path)
  if (!s) return
  if (s.isSymbolicLink() || !(s.isDirectory() || s.isFile()) || (s.isFile() && s.nlink > 1)) throw new StudioError(`不读取/写入链接或特殊文件：${path}`, 'UNSAFE_PATH')
  if (s.isDirectory() && recursive) for (const name of await readdir(path)) await inspect(join(path, name), true)
}
export async function guardProject(dir) {
  if (resolve(dir) === parse(resolve(dir)).root) throw new StudioError('请选择项目目录而非磁盘根目录。', 'UNSAFE_PATH')
  await inspect(dir, false)
  for (const name of ['game.js', 'game.json', 'assets', 'openDataContext', '.studio', 'wx-minigame', 'dist', 'exports']) await inspect(join(dir, name), true)
}
export function validateManifest(m) {
  if (!isObject(m) || m.schema !== 1 || !templates.includes(m.template) || typeof m.title !== 'string' || !m.title.trim() || m.title.length > 160 || !isObject(m.rules) || !isObject(m.slots)) throw new StudioError('不是有效的 Studio schema:1 game.json（检查 template、title、slots 与 rules）。', 'BAD_MANIFEST')
  if (m.orientation !== undefined && !orientations.includes(m.orientation)) throw new StudioError('方向仅支持 portrait 或 landscape。', 'BAD_MANIFEST')
  if (m.runtime !== undefined && (!Array.isArray(m.runtime) || m.runtime.length > 1 || m.runtime.some(id => id !== 'three'))) throw new StudioError('只允许内置 three 运行时。', 'BAD_MANIFEST')
  if (Object.keys(m.slots).length > 64) throw new StudioError('素材槽位最多 64 个。', 'BAD_MANIFEST')
  const seen = new Set()
  for (const [slot, s] of Object.entries(m.slots)) {
    if (!slotName(slot) || seen.has(slot.toLowerCase()) || !isObject(s) || !assetFile(s.file) || !Array.isArray(s.size) || s.size.length !== 2 || !s.size.every(n => Number.isInteger(n) && n >= 1 && n <= 2048)) throw new StudioError(`素材槽位 ${slot} 无效；使用 assets/ 下的直接图片文件及 1–2048 像素尺寸。`, 'BAD_MANIFEST')
    seen.add(slot.toLowerCase()); mimeOf(s.file)
  }
  return m
}
export async function loadManifest(dir) { return validateManifest(await readJson(join(dir, 'game.json'))) }
export async function loadLedger(dir) {
  let ledger
  try {
    ledger = await readJson(paths.ledger(dir))
  } catch (e) {
    if (e instanceof StudioError && e.code === 'NOT_FOUND') ledger = { schema: 1, assets: {} }
    else throw e
  }
  if (!isObject(ledger) || ledger.schema !== 1 || !isObject(ledger.assets)) throw new StudioError('素材来源账本无效。', 'BAD_LEDGER')
  const m = await loadManifest(dir)
  // A directly edited image is custom even when the author didn't edit the provenance ledger.
  for (const [slot, s] of Object.entries(m.slots)) {
    const prev = ledger.assets[slot], hash = sha256(await readFile(join(dir, s.file)))
    if (!prev || prev.file !== s.file || prev.sha256 !== hash) ledger.assets[slot] = { slot, file: s.file, sha256: hash, source: 'edited', license: '由项目作者核验' }
  }
  return ledger
}
export async function saveLedger(dir, ledger) {
  await writeJson(paths.ledger(dir), ledger)
}
export async function licenses(hasThree) {
  const main = await readFile(join(kitDir, 'LICENSE'), 'utf8')
  return hasThree ? main + '\n\nthree.js 0.187.0\n' + await readFile(join(kitDir, 'vendor', 'three.LICENSE.txt'), 'utf8') : main
}
export function parseSlots(value) {
  if (value === undefined || value === null || value === '') return undefined
  let parsed = value
  if (typeof value === 'string') {
    try { parsed = JSON.parse(value) }
    catch { throw new StudioError('slots 必须是 JSON 对象，例如 {"hero":"小鸡","pickup":null}', 'BAD_SLOTS') }
  }
  if (!isObject(parsed)) throw new StudioError('slots 必须是 JSON 对象。', 'BAD_SLOTS')
  return parsed
}
export function unnamedSlots(manifest) {
  return Object.entries(manifest.slots)
    .filter(([slot, s]) => !s.label || s.label === slot)
    .map(([slot]) => slot)
}
export function namingHint(slots) {
  return `以下素材槽位尚未设置中文显示名：${slots.join(', ')}；可在 game.json 的 slots.<slot>.label 设置角色名。`
}
export async function create(dir, { template = 'collector', title, orientation, slots } = {}) {
  const source = templateDir(template), m = await readJson(join(source, 'game.json'))
  m.title = (title && String(title).trim()) || (template === 'collector' ? '提灯草甸' : '方块灯岛')
  if (orientation) m.orientation = orientation
  const stockSlots = { ...m.slots }
  if (slots && isObject(slots)) {
    for (const [key, req] of Object.entries(slots)) {
      if (!slotName(key)) throw new StudioError(`无效槽位名：${key}`, 'BAD_SLOTS')
      if (req === null) {
        delete m.slots[key]
        continue
      }
      const existing = m.slots[key]
      if (typeof req === 'string') {
        if (existing) m.slots[key] = { ...existing, label: req.trim() || existing.label }
        else m.slots[key] = { label: req.trim() || key, file: `assets/${key}.png`, size: [128, 128], transparent: true }
      } else if (isObject(req)) {
        const base = existing ?? { label: key, file: `assets/${key}.png`, size: [128, 128], transparent: true }
        m.slots[key] = {
          ...base,
          ...(typeof req.label === 'string' && req.label.trim() ? { label: req.label.trim() } : {}),
          ...(Array.isArray(req.size) ? { size: req.size } : {}),
          ...(typeof req.transparent === 'boolean' ? { transparent: req.transparent } : {}),
          ...(typeof req.tile === 'boolean' ? { tile: req.tile } : {}),
        }
      } else {
        throw new StudioError(`槽位 ${key} 的设置无效。`, 'BAD_SLOTS')
      }
    }
  }
  await mkdir(dir) // ENOENT/EEXIST rather than merging into an existing project
  await mkdir(join(dir, 'assets'))
  await copyFile(join(source, 'game.js'), paths.code(dir))
  const assets = {}
  for (const [slot, s] of Object.entries(m.slots)) {
    const stock = stockSlots[slot]
    const stockPath = stock ? join(source, stock.file) : null
    if (stock && stock.file === s.file && stockPath) {
      await copyFile(stockPath, join(dir, s.file))
      assets[slot] = { slot, file: s.file, source: 'template', license: 'MIT (original dsh-game-studio template art)', sha256: sha256(await readFile(join(dir, s.file))) }
    } else if (stockSlots.hero) {
      // Custom new slot starts with placeholder PNG from hero/template until replaced/generated
      await copyFile(join(source, stockSlots.hero.file), join(dir, s.file))
      assets[slot] = { slot, file: s.file, source: 'template', license: 'MIT (placeholder template art)', sha256: sha256(await readFile(join(dir, s.file))) }
    }
  }
  validateManifest(m)
  await writeJson(paths.ledger(dir), { schema: 1, assets })
  await writeJson(paths.manifest(dir), m)
  await copyFile(join(kitDir, 'LICENSE'), join(dir, 'STUDIO-LICENSE.txt'))
  return { project: dir, template, title: m.title, slots: Object.keys(m.slots), next: `build ${JSON.stringify(basename(dir))}` }
}
