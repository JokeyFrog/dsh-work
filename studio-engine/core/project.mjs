import { copyFile, lstat, mkdir, readFile, readdir } from 'node:fs/promises'
import { basename, join, parse, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mimeOf, readJson, sha256, StudioError, writeJson } from './util.mjs'

export const templates = ['collector', 'voxel']
export const kitDir = fileURLToPath(new URL('../', import.meta.url))
export function templateDir(id) {
  if (!templates.includes(id)) throw new StudioError('模板须为 collector 或 voxel。', 'BAD_TEMPLATE')
  return join(kitDir, 'template', id)
}
export const paths = {
  code: d => join(d, 'game.js'), artifact: d => join(d, 'dist', 'index.html'),
  snapshots: d => join(d, '.studio', 'snapshots'), versions: d => join(d, '.studio', 'versions'),
  renders: d => join(d, '.studio', 'renders'), playtests: d => join(d, '.studio', 'playtest'), cover: d => join(d, '.studio', 'cover.jpg'),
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
  for (const name of ['game.js','game.json','assets','.studio','wx-minigame','dist']) await inspect(join(dir, name), true)
}
export function validateManifest(m) {
  if (!isObject(m) || m.schema !== 1 || !templates.includes(m.template) || typeof m.title !== 'string' || !m.title.trim() || m.title.length > 160 || !isObject(m.rules) || !isObject(m.slots)) throw new StudioError('不是有效的 Studio schema:1 game.json（检查 template、title、slots 与 rules）。', 'BAD_MANIFEST')
  if (m.orientation !== undefined && !['portrait','landscape'].includes(m.orientation)) throw new StudioError('方向仅支持 portrait 或 landscape。', 'BAD_MANIFEST')
  if (m.runtime !== undefined && (!Array.isArray(m.runtime) || m.runtime.length > 1 || m.runtime.some(id => id !== 'three'))) throw new StudioError('只允许内置 three 运行时。', 'BAD_MANIFEST')
  if (Object.keys(m.slots).length > 64) throw new StudioError('素材槽位最多 64 个。','BAD_MANIFEST')
  const seen = new Set()
  for (const [slot,s] of Object.entries(m.slots)) {
    if (!slotName(slot) || seen.has(slot.toLowerCase()) || !isObject(s) || !assetFile(s.file) || !Array.isArray(s.size) || s.size.length !== 2 || !s.size.every(n => Number.isInteger(n) && n >= 1 && n <= 2048)) throw new StudioError(`素材槽位 ${slot} 无效；使用 assets/ 下的直接图片文件及 1–2048 像素尺寸。`, 'BAD_MANIFEST')
    seen.add(slot.toLowerCase()); mimeOf(s.file)
  }
  return m
}
export async function loadManifest(dir) { return validateManifest(await readJson(join(dir,'game.json'))) }
export async function loadLedger(dir) {
  const ledger = await readJson(join(dir,'assets','ASSETS.json'))
  if (!isObject(ledger) || ledger.schema !== 1 || !isObject(ledger.assets)) throw new StudioError('素材来源账本无效。','BAD_LEDGER')
  const m = await loadManifest(dir)
  // A directly edited image is custom even when the author didn't edit the provenance ledger.
  for (const [slot,s] of Object.entries(m.slots)) {
    const prev = ledger.assets[slot], hash = sha256(await readFile(join(dir,s.file)))
    if (!prev || prev.file !== s.file || prev.sha256 !== hash) ledger.assets[slot] = { slot, file:s.file, sha256:hash, source:'edited', license:'由项目作者核验' }
  }
  return ledger
}
export async function licenses(hasThree) {
  const main = await readFile(join(kitDir, 'LICENSE'), 'utf8')
  return hasThree ? main + '\n\nthree.js 0.187.0\n' + await readFile(join(kitDir, 'vendor','three.LICENSE.txt'),'utf8') : main
}
export async function create(dir, {template='collector',title,orientation} = {}) {
  const source = templateDir(template), m = await readJson(join(source,'game.json'))
  m.title = title ?? (template === 'collector' ? '提灯草甸' : '方块灯岛')
  if (orientation) m.orientation = orientation
  validateManifest(m)
  await mkdir(dir) // ENOENT/EEXIST rather than merging into an existing project
  await mkdir(join(dir,'assets'))
  await copyFile(join(source,'game.js'), paths.code(dir))
  const assets = {}
  for (const [slot,s] of Object.entries(m.slots)) {
    await copyFile(join(source,s.file),join(dir,s.file))
    assets[slot] = {slot,file:s.file,source:'template',license:'MIT (original dsh-game-studio template art)',sha256:sha256(await readFile(join(dir,s.file)))}
  }
  await writeJson(join(dir,'assets','ASSETS.json'),{schema:1,assets})
  await writeJson(join(dir,'game.json'),m)
  await copyFile(join(kitDir,'LICENSE'), join(dir,'STUDIO-LICENSE.txt'))
  return {project:dir,template,title:m.title, next:`build ${JSON.stringify(basename(dir))}`}
}
