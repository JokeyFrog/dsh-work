import { StudioError } from '../util.mjs'

export const OPENAI_DEFAULT_MODEL = 'gpt-image-2.5-flare'

export async function openaiGenerate({
  apiKey,
  baseUrl = 'https://api.openai.com/v1',
  model = OPENAI_DEFAULT_MODEL,
  prompt,
  size = '1024x1024',
  quality = 'medium',
  transparent = true,
  reference,
  signal,
}) {
  const root = String(baseUrl || 'https://api.openai.com/v1').replace(/\/+$/u, '')
  const headers = { Authorization: `Bearer ${apiKey}` }
  let res
  if (reference) {
    const form = new FormData()
    form.append('model', model)
    form.append('prompt', prompt)
    form.append('size', size)
    form.append('quality', quality)
    if (transparent) form.append('background', 'transparent')
    form.append('image', new Blob([reference.bytes], { type: reference.mime }), reference.name)
    res = await fetch(`${root}/images/edits`, { method: 'POST', headers, body: form, signal })
  } else {
    res = await fetch(`${root}/images/generations`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        prompt,
        size,
        quality,
        ...(transparent ? { background: 'transparent' } : {}),
        output_format: 'png',
      }),
      signal,
    })
  }
  const text = await res.text()
  let payload
  try { payload = JSON.parse(text) } catch { payload = null }
  if (!res.ok) {
    const msg = payload?.error?.message || text.slice(0, 300) || `HTTP ${res.status}`
    throw new StudioError(`OpenAI 生图失败：${msg}`, 'PROVIDER')
  }
  const item = payload?.data?.[0]
  if (!item?.b64_json) throw new StudioError('OpenAI 未返回 b64_json 图片数据。', 'PROVIDER')
  const usage = payload?.usage
    ? { inputTokens: Number(payload.usage.input_tokens ?? 0), outputTokens: Number(payload.usage.output_tokens ?? 0) }
    : null
  return { image: new Uint8Array(Buffer.from(item.b64_json, 'base64')), model, usage }
}
