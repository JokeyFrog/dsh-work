// No wx, Canvas, wall clock or random globals: one call to step = one fixed tick.
const RULES = Object.freeze({
  width: 320,
  height: 480,
  railInset: 21,
  spawnY: 82,
  dockY: 405,
  catchRadius: 21,
  goal: 8,
  lives: 3,
  ticksPerSecond: 60,
  feedbackTicks: 24,
})

function createRound(seed = 1) {
  return {
    phase: 'ready', seed: seed >>> 0, playerX: RULES.width / 2,
    score: 0, lives: RULES.lives, drop: null, cooldown: 0, lastEvent: null,
  }
}

function spawn(state) {
  const seed = (Math.imul(state.seed, 1664525) + 1013904223) >>> 0
  const x = RULES.railInset + (seed / 4294967296) * (RULES.width - 2 * RULES.railInset)
  return { ...state, seed, drop: { x, y: RULES.spawnY }, lastEvent: null }
}

function startRound(seed) {
  return spawn({ ...createRound(seed), phase: 'playing' })
}

function step(state, targetX = state.playerX) {
  if (state.phase !== 'playing') return state
  const { width, railInset, dockY, catchRadius, ticksPerSecond, goal, feedbackTicks } = RULES
  const target = Number.isFinite(targetX) ? Math.min(width - railInset, Math.max(railInset, targetX)) : state.playerX
  const playerX = state.playerX + Math.min(6, Math.max(-6, target - state.playerX))
  if (!state.drop) {
    const next = { ...state, playerX, cooldown: state.cooldown - 1 }
    return next.cooldown > 0 ? next : spawn(next)
  }
  const y = state.drop.y + (146 + state.score * 9) / ticksPerSecond
  if (y < dockY) return { ...state, playerX, drop: { x: state.drop.x, y } }

  const caught = Math.abs(state.drop.x - playerX) <= catchRadius
  const score = state.score + (caught ? 1 : 0)
  const lives = state.lives - (caught ? 0 : 1)
  const phase = score >= goal ? 'won' : lives <= 0 ? 'lost' : 'playing'
  return { ...state, phase, score, lives, playerX, drop: null, cooldown: feedbackTicks, lastEvent: caught ? 'catch' : 'miss' }
}

module.exports = { RULES, createRound, startRound, step }
