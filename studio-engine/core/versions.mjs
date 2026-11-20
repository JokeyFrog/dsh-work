// Whole-project content-addressed snapshots, adapted from dsh-game-studio/src/versions.ts (MIT).
import { readdir, readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { assetFile, isObject, paths, statOptional, validateManifest } from './project.mjs'
import { readJson, sha256, StudioError, writeFileAtomic, writeJson } from './util.mjs'

const sourceFile = f => f === 'game.js' || f === 'game.json' || assetFile(f)
const digest = h => /^[0-9a-f]{64}$/u.test(h)
async function sources(dir) {
  const entries = await readdir(join(dir,'assets'),{withFileTypes:true})
  const names = entries.map(e => `assets/${e.name}`)
  if (entries.some(e => !e.isFile()) || !names.every(assetFile)) throw new StudioError('assets/ 内只支持普通直接子文件。','BAD_ASSET')
  return ['game.js','game.json',...names.sort()]
}
export async function listVersions(dir) {
  const root = paths.versions(dir)
  if (!await statOptional(root)) return []
  const out = []
  for (const name of await readdir(root)) {
    if (!/^[1-9][0-9]{0,8}\.json$/u.test(name)) continue
    const v = await readJson(join(root,name))
    if (v?.number + '.json' !== name || !isObject(v.files) || !Object.entries(v.files).every(([f,h]) => sourceFile(f) && digest(h)) || !['game.json','game.js','assets/ASSETS.json'].every(f => Object.hasOwn(v.files,f))) throw new StudioError(`快照索引损坏：${name}`,'BAD_VERSION')
    out.push(v)
  }
  return out.sort((a,b) => b.number - a.number)
}
export async function recordVersion(dir,build,note) {
  const vs = await listVersions(dir), files = Object.create(null)
  for (const f of await sources(dir)) {
    const content = await readFile(join(dir,f)), h = sha256(content), target = join(paths.snapshots(dir), h)
    if (!await statOptional(target)) await writeFileAtomic(target,content)
    files[f] = h
  }
  if (vs[0]?.buildId === build.buildId && JSON.stringify(vs[0].files) === JSON.stringify(files)) return vs[0]
  const v = {number:(vs[0]?.number ?? 0)+1,buildId:build.buildId,createdAt:build.builtAt,note:String(note).trim().slice(0,120),title:build.title,bytes:build.bytes,files}
  await writeJson(join(paths.versions(dir),`${v.number}.json`),v)
  // Retain all local versions; no hidden rotation/deletion of user work.
  return v
}
export async function restoreFiles(dir,number) {
  const v = (await listVersions(dir)).find(x => x.number === number)
  if (!v) throw new StudioError(`找不到版本 ${number}。`, 'NO_VERSION')
  const bytes = new Map()
  for (const [f,h] of Object.entries(v.files)) {
    const b = await readFile(join(paths.snapshots(dir),h))
    if (sha256(b) !== h) throw new StudioError(`快照内容校验失败：${f}`, 'BAD_VERSION')
    bytes.set(f,b)
  }
  const m = validateManifest(JSON.parse(bytes.get('game.json').toString())), ledger = JSON.parse(bytes.get('assets/ASSETS.json').toString())
  if (!isObject(ledger?.assets) || !Object.values(m.slots).every(s => bytes.has(s.file))) throw new StudioError('快照缺少素材或来源记录。','BAD_VERSION')
  for (const f of await sources(dir)) if (!bytes.has(f)) await unlink(join(dir,f))
  for (const [f,b] of bytes) await writeFileAtomic(join(dir,f),b)
  return v
}
