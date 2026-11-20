import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import test from 'node:test'
import core from '../templates/wechat-minigame/game-core.js'
import renderer from '../templates/wechat-minigame/view.js'

const root = new URL('../templates/wechat-minigame/', import.meta.url)
const load = name => readFile(new URL(name, root), 'utf8')

test('project configuration identifies a standalone portrait game with a root entry', async () => {
  const project = JSON.parse(await load('project.config.json'))
  assert.equal(project.compileType, 'game')
  assert.equal(project.miniprogramRoot, './')
  assert.equal(project.appid, 'touristappid')
  assert.equal(JSON.parse(await load('game.json')).deviceOrientation, 'portrait')
  assert.ok((await load('game.js')).length > 0)
})

test('native entry handles primary touch, single-loop resume, full play and restart', async () => {
  const events = {}
  const frames = new Map()
  let handle = 0
  let state
  let view
  let clock = 0
  let windowInfo = { windowWidth: 375, windowHeight: 812, pixelRatio: 2 }
  const ctx = Object.fromEntries(['save', 'restore', 'scale', 'translate', 'fillRect', 'fillText', 'beginPath', 'moveTo', 'lineTo', 'closePath', 'fill'].map(name => [name, () => {}]))
  const canvas = { getContext(type) { assert.equal(type, '2d'); return ctx } }
  const wx = { createCanvas: () => canvas, getWindowInfo: () => windowInfo }
  for (const event of ['TouchStart', 'TouchMove', 'TouchEnd', 'TouchCancel', 'Hide', 'Show', 'WindowResize']) {
    wx[`on${event}`] = callback => { events[event] = callback }
  }
  const viewSpy = { ...renderer, draw(context, viewport, snapshot) { state = snapshot; view = viewport; renderer.draw(context, view, state) } }
  vm.runInNewContext(await load('game.js'), {
    wx,
    require(id) {
      if (id === './game-core.js') return core
      if (id === './view.js') return viewSpy
      throw new Error(`Unexpected runtime dependency: ${id}`)
    },
    requestAnimationFrame(fn) { frames.set(++handle, fn); return handle },
    cancelAnimationFrame(id) { frames.delete(id) },
  }, { filename: 'game.js' })
  function touch(event, x, y, id = 0) {
    events[event]({ changedTouches: [{ clientX: view.x + x * view.scale, clientY: view.y + y * view.scale, identifier: id }] })
  }
  function frame(ms = 17) {
    assert.equal(frames.size, 1)
    const [[id, callback]] = frames
    frames.delete(id)
    clock += ms
    callback(clock)
  }
  assert.equal(state.phase, 'ready')
  assert.equal(canvas.width, 750)
  assert.equal(frames.size, 0)
  touch('TouchStart', 20, 20)
  assert.equal(state.phase, 'ready')
  touch('TouchStart', 160, 300)
  assert.equal(state.phase, 'playing')
  const startX = state.playerX
  touch('TouchMove', 290, 400, 1)
  frame(); frame()
  assert.equal(state.playerX, startX, 'secondary finger must not steer')
  touch('TouchMove', 290, 400)
  frame()
  assert.ok(state.playerX > startX)
  touch('TouchCancel', 290, 400)
  touch('TouchStart', 20, 400, 1)
  frame()
  assert.equal(state.playerX, startX, 'a new primary finger can steer after cancellation')
  touch('TouchEnd', 20, 400, 1)
  const before = state.drop.y
  events.Hide()
  assert.equal(frames.size, 0)
  events.Show(); events.Show()
  frame(3600000)
  assert.equal(state.drop.y, before, 'time in background is not simulated')
  windowInfo = { windowWidth: 320, windowHeight: 640, pixelRatio: 1 }
  events.WindowResize()
  assert.equal(canvas.width, 320)
  touch('TouchStart', 160, 400)
  for (let i = 0; i < 2200 && state.phase === 'playing'; i++) {
    if (state.drop) touch('TouchMove', state.drop.x, 400)
    frame()
  }
  assert.equal(state.phase, 'won')
  assert.equal(frames.size, 0, 'result screen does not spin the loop')
  touch('TouchEnd', 160, 400)
  touch('TouchStart', 160, 300)
  assert.equal(state.phase, 'playing')
  assert.equal(state.score, 0)
  assert.equal(state.lives, core.RULES.lives)
  assert.equal(frames.size, 1)
})
