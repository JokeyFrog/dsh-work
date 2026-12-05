import { StudioError } from '../util.mjs'

export const GEMINI_DEFAULT_IMAGE_MODEL = 'gemini-3.1-flash-image'

function extractImageFromResponse(payload) {
  const output = Array.isArray(payload?.output) ? payload.output : []
  for (const item of output) {
    if (item?.type === 'image_generation_call' && typeof item.result === 'string' && item.result.length > 0) {
      const fmt = String(item.output_format || '').toLowerCase()
      const mime = fmt === 'png' ? 'image/png' : fmt === 'webp' ? 'image/webp' : 'image/jpeg'
      return {
        image: new Uint8Array(Buffer.from(item.result, 'base64')),
        mime,
      }
    }
    if (item?.type === 'message' && Array.isArray(item.content)) {
      for (const part of item.content) {
        const url = typeof part?.image_url === 'string' ? part.image_url : part?.image_url?.url
        const match = typeof url === 'string' ? /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/iu.exec(url) : null
        if (match) {
          return {
            image: new Uint8Array(Buffer.from(match[2], 'base64')),
            mime: match[1].toLowerCase(),
          }
        }
      }
    }
  }
  return undefined
}

export async function geminiGenerate({
  apiKey,
  baseUrl,
  headers: extraHeaders,
  model = GEMINI_DEFAULT_IMAGE_MODEL,
  prompt,
  reference,
  signal,
}) {
  if (!apiKey) throw new StudioError('未找到 Gemini API Key。', 'NO_KEY')
  if (!baseUrl) throw new StudioError('未配置 Gemini Responses API 地址。', 'NO_PROVIDER')
  const root = String(baseUrl).replace(/\/+$/u, '')
  const headers = {
    ...(extraHeaders ?? {}),
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  }
  const input = reference
    ? [{
        role: 'user',
        content: [
          { type: 'input_text', text: prompt },
          { type: 'input_image', image_url: `data:${reference.mime};base64,${Buffer.from(reference.bytes).toString('base64')}` },
        ],
      }]
    : prompt

  const res = await fetch(`${root}/responses`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ model, input }),
    signal,
  })
  const text = await res.text()
  let payload
  try { payload = JSON.parse(text) } catch { payload = null }
  if (!res.ok) {
    const msg = payload?.error?.message || text.slice(0, 300) || `HTTP ${res.status}`
    throw new StudioError(`Gemini 生图失败：${msg}`, 'PROVIDER')
  }
  const extracted = extractImageFromResponse(payload)
  if (!extracted) {
    throw new StudioError('Gemini 未返回图片数据（缺少 image_generation_call 结果）。', 'PROVIDER')
  }
  const usage = payload?.usage
    ? { inputTokens: Number(payload.usage.input_tokens ?? 0), outputTokens: Number(payload.usage.output_tokens ?? 0) }
    : null
  return { ...extracted, model, usage }
}
