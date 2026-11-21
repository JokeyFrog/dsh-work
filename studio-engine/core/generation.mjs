import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { addCandidate, recordJob, writeState } from './assets.mjs'
import { loadManifest, paths } from './project.mjs'
import { codexGenerate } from './providers/codex.mjs'
import { openaiGenerate } from './providers/openai.mjs'
import { shortId, StudioError } from './util.mjs'

export async function prepareGeneration(dir, slot, prompt, reference) {
  const manifest = await loadManifest(dir)
  const spec = manifest.slots[slot]
  if (!spec) throw new StudioError(`素材槽位不存在：${slot}（可用：${Object.keys(manifest.slots).join(', ')}）`, 'BAD_SLOT')
  const style = typeof manifest.style === 'string' && manifest.style.trim() ? `${manifest.style.trim()}. ` : ''
  const transparent = spec.transparent !== false
  const framing = transparent
    ? 'Isolated game sprite centered on a pure transparent background, crisp silhouette, zero background clutter, no text.'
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
      const meta = await addCandidate(dir, generation, {
        image: res.image,
        provider: 'openai',
        model: res.model,
        usage: res.usage,
        fullPrompt: generation.fullPrompt,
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

export async function generateCodexBatch({ dir, generation, count, batch, reference, signal }) {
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
      let refPath
      if (reference) {
        refPath = join(workDir, `reference${reference.ext}`)
        await writeFile(refPath, reference.bytes)
      }
      const prompt = `Generate a PNG image saved as image.png in the current working directory. Description: ${generation.fullPrompt}`
      const res = await codexGenerate({
        command: batch.command,
        workDir,
        prompt,
        effort: batch.effort,
        model: batch.model,
        referencePath: refPath,
        timeoutMs: batch.timeoutMs,
        signal,
      })
      const meta = await addCandidate(dir, generation, {
        image: res.image,
        provider: 'codex',
        model: batch.model ?? 'codex',
        agentTokens: res.tokens,
        fullPrompt: generation.fullPrompt,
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
