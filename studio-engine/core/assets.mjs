import { copyFile, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { checkSprite, decodePng, encodePng, fitToDimensions, removeSolidBackdrop } from './png.mjs'
import { openaiCost } from './pricing.mjs'
import { isObject, loadLedger, loadManifest, paths, saveLedger, statOptional } from './project.mjs'
import { shareInfo } from './share-state.mjs'
import { readJson, sha256, shortId, StudioError, writeFileAtomic, writeJson } from './util.mjs'
import { evaluateGameQuality, readDesignSpec, readLatestPlaytestReport } from './quality.mjs'
import { listVersions } from './versions.mjs'

const MAX_CANDIDATES_IN_STATE = 20
const MAX_JOBS_IN_STATE = 10
const queues = new Map()

function serialized(key, fn) {
  const prev = queues.get(key) ?? Promise.resolve()
  const next = prev.catch(() => undefined).then(fn)
  queues.set(key, next)
  const clear = () => { if (queues.get(key) === next) queues.delete(key) }
  next.then(clear, clear)
  return next
}

export function withProjectLock(dir, fn) {
  return serialized(`${dir}\0project`, fn)
}

async function listCandidateMetas(dir, slot) {
  const cdir = paths.candidates(dir, slot)
  let names
  try { names = await readdir(cdir) } catch { return [] }
  const metas = (await Promise.all(
    names.filter(n => n.endsWith('.json')).map(n => readJson(join(cdir, n)).catch(() => undefined)),
  ))
    .filter(m => isObject(m) && typeof m.id === 'string')
    .sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')))
  return metas
    .map((m, idx) => ({ ...m, number: m.number ?? idx + 1 }))
    .sort((a, b) => a.number - b.number)
}

async function listHistory(dir, slot) {
  const hdir = paths.history(dir, slot)
  let names
  try { names = await readdir(hdir) } catch { return [] }
  return names.filter(n => n.endsWith('.json')).sort()
}

async function listJobs(dir) {
  const jdir = paths.jobs(dir)
  let names
  try { names = await readdir(jdir) } catch { return [] }
  const records = (await Promise.all(
    names.filter(n => n.endsWith('.json')).map(n => readJson(join(jdir, n)).catch(() => undefined)),
  ))
    .filter(r => isObject(r) && typeof r.id === 'string')
    .map(r => (r.status === 'running' && r.hostPid !== process.pid ? { ...r, status: 'interrupted' } : r))
    .sort((a, b) => String(b.startedAt ?? '').localeCompare(String(a.startedAt ?? '')))
  return records.slice(0, MAX_JOBS_IN_STATE)
}

export async function reconcileLedger(dir) {
  const ledger = await loadLedger(dir)
  await saveLedger(dir, ledger)
  return ledger
}

export async function addCandidate(dir, generation, { image, provider, model, usage = null, agentTokens = null, fullPrompt, number, reference, removeBackdrop = false }) {
  const manifest = await loadManifest(dir)
  const spec = manifest.slots[generation.slot]
  if (!spec) throw new StudioError(`素材槽位不存在：${generation.slot}`, 'BAD_SLOT')
  let decoded = decodePng(image)
  const transparent = spec.transparent !== false
  if (transparent && removeBackdrop) decoded = removeSolidBackdrop(decoded)
  const fitted = fitToDimensions(decoded, spec.size[0], spec.size[1], transparent)
  const encoded = encodePng(fitted)
  const checks = transparent
    ? checkSprite(fitted)
    : { width: fitted.width, height: fitted.height, hasAlpha: false, transparentRatio: 0, edgeOpaqueRatio: 0, subjectCoverage: 1, bbox: { x: 0, y: 0, w: fitted.width, h: fitted.height }, pass: true, problems: [] }

  const existing = await listCandidateMetas(dir, generation.slot)
  const nextNumber = number ?? ((existing.at(-1)?.number ?? 0) + 1)
  const id = `c-${shortId(4)}`
  const fileName = `${id}.png`
  const cdir = paths.candidates(dir, generation.slot)
  await mkdir(cdir, { recursive: true })
  await writeFileAtomic(join(cdir, fileName), encoded)

  const meta = {
    id,
    number: nextNumber,
    slot: generation.slot,
    file: fileName,
    prompt: generation.prompt,
    fullPrompt,
    provider,
    model,
    usage,
    agentTokens,
    ...(reference ? { reference } : {}),
    checks,
    createdAt: new Date().toISOString(),
  }
  await writeJson(join(cdir, `${id}.json`), meta)
  return meta
}

export async function applyCandidate(dir, slot, candidateRef) {
  return withProjectLock(dir, async () => {
    const manifest = await loadManifest(dir)
    const spec = manifest.slots[slot]
    if (!spec) throw new StudioError(`素材槽位不存在：${slot}`, 'BAD_SLOT')
    const metas = await listCandidateMetas(dir, slot)
    const cleaned = String(candidateRef ?? '').trim().replace(/^#/u, '')
    const meta = metas.find(m => m.id === cleaned || String(m.number) === cleaned)
    if (!meta) throw new StudioError(`找不到槽位 ${slot} 的候选图：${candidateRef}`, 'BAD_CANDIDATE')

    const candidatePath = join(paths.candidates(dir, slot), meta.file)
    if (!await statOptional(candidatePath)) throw new StudioError(`候选图片文件缺失：${meta.file}`, 'NOT_FOUND')

    const ledger = await loadLedger(dir)
    const targetPath = join(dir, spec.file)
    const history = await listHistory(dir, slot)
    const step = history.length + 1
    const hdir = paths.history(dir, slot)
    await mkdir(hdir, { recursive: true })
    if (await statOptional(targetPath)) {
      const prevBytes = await readFile(targetPath)
      const histFile = `${String(step).padStart(4, '0')}.png`
      await writeFileAtomic(join(hdir, histFile), prevBytes)
      await writeJson(join(hdir, `${String(step).padStart(4, '0')}.json`), {
        step,
        file: histFile,
        record: ledger.assets[slot] ?? null,
        savedAt: new Date().toISOString(),
      })
    }

    const bytes = await readFile(candidatePath)
    await writeFileAtomic(targetPath, bytes)
    ledger.assets[slot] = {
      slot,
      file: spec.file,
      source: 'generated',
      provider: meta.provider,
      model: meta.model,
      prompt: meta.prompt,
      candidateId: meta.id,
      sha256: sha256(bytes),
      appliedAt: new Date().toISOString(),
    }
    await saveLedger(dir, ledger)
    await writeState(dir)
    return { slot, applied: meta.id, number: meta.number, file: spec.file }
  })
}

export async function revertSlot(dir, slot) {
  return withProjectLock(dir, async () => {
    const manifest = await loadManifest(dir)
    const spec = manifest.slots[slot]
    if (!spec) throw new StudioError(`素材槽位不存在：${slot}`, 'BAD_SLOT')
    const history = await listHistory(dir, slot)
    if (!history.length) throw new StudioError(`槽位 ${slot} 没有可退回的历史记录。`, 'NO_HISTORY')
    const lastName = history.at(-1)
    const hdir = paths.history(dir, slot)
    const entry = await readJson(join(hdir, lastName))
    const prevBytes = await readFile(join(hdir, entry.file))
    await writeFileAtomic(join(dir, spec.file), prevBytes)
    const ledger = await loadLedger(dir)
    if (entry.record) ledger.assets[slot] = entry.record
    else ledger.assets[slot] = { slot, file: spec.file, source: 'edited', sha256: sha256(prevBytes) }
    await saveLedger(dir, ledger)
    await rm(join(hdir, lastName), { force: true })
    await rm(join(hdir, entry.file), { force: true })
    await writeState(dir)
    return { slot, revertedTo: ledger.assets[slot].source, file: spec.file }
  })
}

export async function recordJob(dir, job) {
  await mkdir(paths.jobs(dir), { recursive: true })
  await writeJson(join(paths.jobs(dir), `${job.id}.json`), job)
}

export function writeState(dir, build) {
  return serialized(`${dir}\0state`, () => writeStateNow(dir, build))
}

async function writeStateNow(dir, build) {
  const ledger = await reconcileLedger(dir)
  const manifest = await loadManifest(dir)
  let previous
  try { previous = await readJson(paths.state(dir)) } catch { previous = undefined }
  let published = null
  try { published = await readJson(paths.published(dir)) } catch { published = null }
  const slots = {}
  const spend = { openaiImages: 0, openaiUsd: 0, geminiImages: 0, geminiTokens: 0, codexImages: 0, codexTokens: 0 }

  for (const [slot, spec] of Object.entries(manifest.slots)) {
    const candidates = await listCandidateMetas(dir, slot)
    for (const meta of candidates) {
      if (meta.provider === 'openai') {
        spend.openaiImages += 1
        spend.openaiUsd += openaiCost(meta.model, meta.usage) ?? 0
      } else if (meta.provider === 'gemini') {
        spend.geminiImages += 1
        spend.geminiTokens += (meta.usage?.inputTokens ?? 0) + (meta.usage?.outputTokens ?? 0)
      } else if (meta.provider === 'codex') {
        spend.codexImages += 1
        spend.codexTokens += meta.agentTokens ?? 0
      }
    }
    slots[slot] = {
      label: spec.label ?? slot,
      file: spec.file,
      size: spec.size,
      transparent: spec.transparent !== false,
      record: ledger.assets[slot] ?? null,
      history: (await listHistory(dir, slot)).length,
      candidates: candidates.slice(-MAX_CANDIDATES_IN_STATE).map(meta => ({
        id: meta.id,
        number: meta.number,
        file: meta.file,
        prompt: meta.prompt,
        createdAt: meta.createdAt,
        model: meta.model,
        provider: meta.provider,
        pass: meta.checks?.pass ?? true,
        problems: meta.checks?.problems ?? [],
      })),
    }
  }
  spend.openaiUsd = Math.round(spend.openaiUsd * 10_000) / 10_000
  const jobs = await listJobs(dir)
  const versions = (await listVersions(dir)).slice(0, 20).map(v => ({
    number: v.number,
    note: v.note,
    createdAt: v.createdAt,
    buildId: v.buildId,
    bytes: v.bytes,
  }))
  const wxExported = Boolean(await statOptional(join(dir, 'wx-minigame', 'game.js')))
  const builtHtmlExists = Boolean(await statOptional(paths.artifact(dir)))
  const resolvedBuild = build ?? (builtHtmlExists ? previous?.build ?? null : null)
  const [design, latestPlaytest, rawWxPreview, hasWxQr] = await Promise.all([
    readDesignSpec(dir),
    readLatestPlaytestReport(dir),
    readJson(join(dir, '.studio', 'wechat-preview.json')).catch(() => null),
    statOptional(join(dir, '.studio', 'preview-qr.png')),
  ])
  const wechatPreview = isObject(rawWxPreview) && hasWxQr && typeof rawWxPreview.expiresAt === 'string'
    ? {
        appid: String(rawWxPreview.appid ?? ''),
        qrFile: '.studio/preview-qr.png',
        createdAt: String(rawWxPreview.createdAt ?? ''),
        expiresAt: String(rawWxPreview.expiresAt ?? ''),
        packageBytes: Number(rawWxPreview.packageBytes ?? 0),
      }
    : null
  const quality = await evaluateGameQuality({
    dir,
    manifest,
    design,
    playtestReport: latestPlaytest,
    versionsCount: versions.length,
    buildBytes: resolvedBuild?.bytes ?? 0,
  })
  const state = {
    schema: 1,
    project: dir,
    title: manifest.title,
    template: manifest.template,
    orientation: manifest.orientation === 'landscape' ? 'landscape' : 'portrait',
    build: resolvedBuild,
    wxExported,
    wechatPreview,
    published,
    design,
    quality,
    slots,
    spend,
    jobs,
    versions,
    share: shareInfo(dir),
    updatedAt: new Date().toISOString(),
  }
  await writeJson(paths.state(dir), state)
  return state
}

export async function readState(dir) {
  return writeState(dir)
}

export async function readCandidateImageDataUrl(dir, slot, fileName) {
  if (!/^[A-Za-z0-9_.-]+\.png$/u.test(fileName)) throw new StudioError('无效的候选图文件名。', 'BAD_ASSET')
  const bytes = await readFile(join(paths.candidates(dir, slot), fileName))
  return `data:image/png;base64,${bytes.toString('base64')}`
}
