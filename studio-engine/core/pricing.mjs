// Image generation cost estimates and usage tracking.
const OPENAI_PRICES = {
  'gpt-image-2.5-flare': { textIn: 5, imageIn: 8, imageOut: 30 },
  'gpt-image-2.5-sunburst': { textIn: 5, imageIn: 8, imageOut: 30 },
  'gpt-image-2': { textIn: 5, imageIn: 8, imageOut: 30 },
  'gpt-image-1': { textIn: 5, imageIn: 10, imageOut: 40 },
}

const OUTPUT_TOKENS = {
  low: { square: 196, wide: 158 },
  medium: { square: 439, wide: 354 },
  high: { square: 1056, wide: 1584 },
}

const PROMPT_TOKENS = 240
const REFERENCE_TOKENS = 940

export function openaiCost(model, usage) {
  const price = OPENAI_PRICES[model]
  if (price === undefined || !usage) return null
  return ((usage.inputTokens ?? 0) * price.textIn + (usage.outputTokens ?? 0) * price.imageOut) / 1_000_000
}

export function estimateOpenaiCost(model, quality, wide, count, withReference = false) {
  const price = OPENAI_PRICES[model]
  const tokens = OUTPUT_TOKENS[quality]
  if (price === undefined || tokens === undefined) return null
  const perImage = (PROMPT_TOKENS * price.textIn + (withReference ? REFERENCE_TOKENS * price.imageIn : 0)
    + (wide ? tokens.wide : tokens.square) * price.imageOut) / 1_000_000
  return perImage * count
}

export function formatUsd(value) {
  return value < 0.01 ? '<$0.01' : `$${value.toFixed(2)}`
}
