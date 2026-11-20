import assert from 'node:assert/strict'
import test from 'node:test'
import core from '../templates/wechat-minigame/game-core.js'
import renderer from '../templates/wechat-minigame/view.js'

const { RULES, createRound, startRound, step } = core

function play(seed, aim) {
  let state = startRound(seed)
  for (let tick = 0; tick < 3600 && state.phase === 'playing'; tick++) {
    state = step(state, state.drop ? aim(state.drop.x) : state.playerX)
  }
  return state
}

test('equal seeds and input streams produce the same game without mutating old snapshots', () => {
  let left = startRound(1234)
  let right = startRound(1234)
  assert.notDeepEqual(left.drop, startRound(4321).drop)
  const snapshot = structuredClone(left)
  const initial = left
  for (let i = 0; i < 500; i++) {
    const target = (i * 5) % RULES.width
    left = step(left, target)
    right = step(right, target)
  }
  assert.deepEqual(initial, snapshot)
  assert.deepEqual(left, right)
})

test('idle rounds do not advance; horizontal input is bounded and ignores nonfinite targets', () => {
  const ready = createRound(1)
  assert.equal(step(ready, 0), ready)
  let state = startRound(1)
  for (let i = 0; i < 50; i++) state = step(state, -10000)
  assert.equal(state.playerX, RULES.railInset)
  assert.equal(step(state, NaN).playerX, state.playerX)
  for (let i = 0; i < 60; i++) state = step(state, 10000)
  assert.equal(state.playerX, RULES.width - RULES.railInset)
})

test('crossing the dock awards at the inclusive edge exactly once, then spawns a new light', () => {
  const initial = startRound(19)
  const nearDock = (offset) => ({ ...initial, drop: { x: initial.playerX + offset, y: RULES.dockY - 0.1 } })
  let state = step(nearDock(RULES.catchRadius))
  assert.equal(state.drop, null)
  assert.equal(state.score, 1)
  assert.equal(state.lives, RULES.lives)
  assert.equal(state.lastEvent, 'catch')
  for (let i = 0; i < RULES.feedbackTicks; i++) state = step(state)
  assert.equal(state.score, 1)
  assert.equal(state.drop.y, RULES.spawnY)
  assert.notEqual(state.seed, initial.seed)
  const missed = step(nearDock(RULES.catchRadius + 0.1))
  assert.equal(missed.score, 0)
  assert.equal(missed.lives, RULES.lives - 1)
  assert.equal(missed.lastEvent, 'miss')
})

test('entire rounds reach win or loss; results freeze and restarting resets all progress', () => {
  const won = play(18, x => x)
  const lost = play(19, x => x >= RULES.width / 2 ? 0 : RULES.width)
  assert.equal(won.phase, 'won')
  assert.equal(won.score, RULES.goal)
  assert.equal(won.lives, RULES.lives)
  assert.equal(lost.phase, 'lost')
  assert.equal(lost.score, 0)
  assert.equal(lost.lives, 0)
  assert.equal(step(won), won)
  assert.equal(step(lost), lost)
  const restarted = startRound(19)
  assert.equal(restarted.phase, 'playing')
  assert.equal(restarted.score, 0)
  assert.equal(restarted.lives, RULES.lives)
  assert.equal(restarted.cooldown, 0)
  assert.equal(restarted.lastEvent, null)
})

test('safe area, capsule and letterboxing use the same coordinate system for drawing and touch', () => {
  const { layout, toBoard, hitsButton } = renderer
  const info = { windowWidth: 375, windowHeight: 812, pixelRatio: 3, safeArea: { left: 0, right: 375, top: 44, bottom: 778 } }
  for (const dpr of [1, 2, 4]) {
    const view = layout({ ...info, pixelRatio: dpr }, { bottom: 80 })
    assert.ok(view.y >= 80 && view.y + RULES.height * view.scale <= 778)
    assert.equal(view.dpr, Math.min(dpr, 3))
    assert.deepEqual(toBoard(view, view.x + 160 * view.scale, view.y + 300 * view.scale), { x: 160, y: 300 })
    assert.ok(hitsButton({ x: 160, y: 300 }))
    assert.ok(!hitsButton({ x: 160, y: 30 }))
  }
})
