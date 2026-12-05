import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { addCandidate, recordJob, writeState } from './assets.mjs'
import { isPng } from './png.mjs'
import { loadManifest, paths } from './project.mjs'
import { geminiGenerate } from './providers/gemini.mjs'
import { openaiGenerate } from './providers/openai.mjs'
import { rasterizeImageToPng } from './rasterize.mjs'
import { shortId, StudioError } from './util.mjs'

export async function prepareGeneration(dir, slot, prompt, reference, options = {}) {
  const manifest = await loadManifest(dir)
  const spec = manifest.slots[slot]
  if (!spec) throw new StudioError(`素材槽位不存在：${slot}（可用：${Object.keys(manifest.slots).join(', ')}）`, 'BAD_SLOT')
  const style = typeof manifest.style === 'string' && manifest.style.trim() ? `${manifest.style.trim()}. ` : ''
  const transparent = spec.transparent !== false
  const framing = transparent
    ? (options.backdrop === 'solid-white'
        ? 'Isolated game sprite centered on a solid pure white (#FFFFFF) background, crisp silhouette, no drop shadow, no checkerboard, zero background clutter, no text.'
        : 'Isolated game sprite centered on a pure transparent background, crisp silhouette, zero background clutter, no text.')
    : 'Seamless game background artwork filling the full frame, no text, no UI.'
  const fullPrompt = `${style}${prompt.trim()}. ${framing}`.trim()
  const wide = spec.size[0] > spec.size[1]
  return {
    slot,
    spec: { ...spec, label: spec.label ?? slot, transparent },
    prompt: prompt.trim(),
    fullPrompt,
    size: wide ? '1536x1024' : '1024x1024',
    referenceName: reference?.name,
  }
}

async function normalizeGeneratedImage(image, mime, signal) {
  if (isPng(image)) return { png: image, converted: false }
  const png = await rasterizeImageToPng(image, mime || 'image/jpeg', signal)
  return { png, converted: true }
}

export async function generateOpenaiBatch({ dir, generation, count, quality, model, apiKey, baseUrl, reference, signal }) {
  const jobId = `job-${shortId(4)}`
  const startedAt = new Date().toISOString()
  await recordJob(dir, { id: jobId, slot: generation.slot, provider: 'openai', count, status: 'running', hostPid: process.pid, startedAt })
  const candidates = []
  let failed = 0
  let lastError
  for (let i = 0; i < count; i++) {
    try {
      const res = await openaiGenerate({
        apiKey,
        baseUrl,
        model,
        prompt: generation.fullPrompt,
        size: generation.size,
        quality,
        transparent: generation.spec.transparent,
        reference,
        signal,
      })
      const { png, converted } = await normalizeGeneratedImage(res.image, 'image/png', signal)
      const meta = await addCandidate(dir, generation, {
        image: png,
        provider: 'openai',
        model: res.model,
        usage: res.usage,
        fullPrompt: generation.fullPrompt,
        removeBackdrop: converted && generation.spec.transparent,
        ...(reference ? { reference: reference.name } : {}),
      })
      candidates.push(meta)
    } catch (e) {
      failed++
      lastError = e
    }
  }
  await recordJob(dir, {
    id: jobId, slot: generation.slot, provider: 'openai', count, done: candidates.length, failed,
    status: candidates.length ? 'done' : 'failed',
    ...(lastError && !candidates.length ? { error: lastError instanceof Error ? lastError.message : String(lastError) } : {}),
    hostPid: process.pid, startedAt, finishedAt: new Date().toISOString(),
  })
  await writeState(dir)
  if (!candidates.length && lastError) throw lastError
  return candidates
}

export async function generateGeminiBatch({ dir, generation, count, model, apiKey, baseUrl, headers, reference, signal }) {
  const jobId = `job-${shortId(4)}`
  const startedAt = new Date().toISOString()
  await recordJob(dir, { id: jobId, slot: generation.slot, provider: 'gemini', count, status: 'running', hostPid: process.pid, startedAt })
  const candidates = []
  let failed = 0
  let lastError
  for (let i = 0; i < count; i++) {
    try {
      const res = await geminiGenerate({
        apiKey,
        baseUrl,
        headers,
        model,
        prompt: generation.fullPrompt,
        reference,
        signal,
      })
      const { png } = await normalizeGeneratedImage(res.image, res.mime, signal)
      const meta = await addCandidate(dir, generation, {
        image: png,
        provider: 'gemini',
        model: res.model,
        usage: res.usage,
        fullPrompt: generation.fullPrompt,
        removeBackdrop: generation.spec.transparent,
        ...(reference ? { reference: reference.name } : {}),
      })
      candidates.push(meta)
    } catch (e) {
      failed++
      lastError = e
    }
  }
  await recordJob(dir, {
    id: jobId, slot: generation.slot, provider: 'gemini', count, done: candidates.length, failed,
    status: candidates.length ? 'done' : 'failed',
    ...(lastError && !candidates.length ? { error: lastError instanceof Error ? lastError.message : String(lastError) } : {}),
    hostPid: process.pid, startedAt, finishedAt: new Date().toISOString(),
  })
  await writeState(dir)
  if (!candidates.length && lastError) throw lastError
  return candidates
}

export async function generateCodexBatch({ dir, generation, count, generate, reference, signal }) {
  const jobId = `job-${shortId(4)}`
  const startedAt = new Date().toISOString()
  await recordJob(dir, { id: jobId, slot: generation.slot, provider: 'codex', count, status: 'running', hostPid: process.pid, startedAt })
  const candidates = []
  let failed = 0
  let lastError
  for (let i = 0; i < count; i++) {
    const runId = `run-${shortId(4)}`
    const workDir = paths.codexRun(dir, runId)
    await mkdir(workDir, { recursive: true })
    try {
      let referenceFile
      if (reference) {
        referenceFile = `reference${reference.ext}`
        await writeFile(join(workDir, referenceFile), reference.bytes)
      }
      const res = await generate({
        workDir,
        prompt: generation.fullPrompt,
        transparent: generation.spec.transparent,
        referenceFile,
        signal,
      })
      const { png, converted } = await normalizeGeneratedImage(res.image, undefined, signal)
      const meta = await addCandidate(dir, generation, {
        image: png,
        provider: 'codex',
        model: res.model ?? 'codex',
        agentTokens: res.tokens,
        fullPrompt: generation.fullPrompt,
        removeBackdrop: converted && generation.spec.transparent,
        ...(reference ? { reference: reference.name } : {}),
      })
      candidates.push(meta)
    } catch (e) {
      failed++
      lastError = e
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
    }
  }
  await recordJob(dir, {
    id: jobId, slot: generation.slot, provider: 'codex', count, done: candidates.length, failed,
    status: candidates.length ? 'done' : 'failed',
    ...(lastError && !candidates.length ? { error: lastError instanceof Error ? lastError.message : String(lastError) } : {}),
    hostPid: process.pid, startedAt, finishedAt: new Date().toISOString(),
  })
  await writeState(dir)
  if (!candidates.length && lastError) throw lastError
  return candidates
}
