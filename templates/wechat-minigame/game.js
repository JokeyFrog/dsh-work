const { RULES, createRound, startRound, step } = require('./game-core.js')
const { layout, toBoard, hitsButton, draw } = require('./view.js')

const canvas = wx.createCanvas()
const ctx = canvas.getContext('2d')
const tickMs = 1000 / RULES.ticksPerSecond
let view
let state = createRound()
let targetX = state.playerX
let finger = null
let visible = true
let frame = null
let previous = null
let remaining = 0

function resize() {
  const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
  const menu = wx.getMenuButtonBoundingClientRect ? wx.getMenuButtonBoundingClientRect() : null
  view = layout(info, menu)
  canvas.width = Math.round(view.width * view.dpr)
  canvas.height = Math.round(view.height * view.dpr)
  draw(ctx, view, state)
}

function schedule() {
  if (visible && state.phase === 'playing' && frame === null) frame = requestAnimationFrame(update)
}

function update(timestamp) {
  frame = null
  if (!visible) return
  const now = Number.isFinite(timestamp) ? timestamp : Date.now()
  // Drop long stalls instead of fast-forwarding the game while input is frozen.
  if (previous !== null) remaining += Math.min(100, Math.max(0, now - previous))
  previous = now
  while (remaining >= tickMs && state.phase === 'playing') {
    state = step(state, targetX)
    remaining -= tickMs
  }
  draw(ctx, view, state)
  schedule()
}

wx.onTouchStart(event => {
  if (!visible || finger !== null) return
  const touch = event.changedTouches[0]
  if (!touch) return
  const point = toBoard(view, touch.clientX, touch.clientY)
  if (state.phase === 'playing') {
    targetX = point.x
  } else {
    if (!hitsButton(point)) return
    state = startRound(Math.floor(Math.random() * 4294967296))
    targetX = state.playerX
    previous = null
    remaining = 0
    draw(ctx, view, state)
    schedule()
  }
  finger = touch.identifier
})
wx.onTouchMove(event => {
  if (!visible || state.phase !== 'playing' || finger === null) return
  const touch = event.changedTouches.find(item => item.identifier === finger)
  if (touch) targetX = toBoard(view, touch.clientX, touch.clientY).x
})
function release(event) {
  if (event.changedTouches.some(item => item.identifier === finger)) finger = null
}
wx.onTouchEnd(release)
wx.onTouchCancel(release)
wx.onHide(() => {
  visible = false
  finger = null
  targetX = state.playerX
  if (frame !== null) cancelAnimationFrame(frame)
  frame = null
  previous = null
  remaining = 0
})
wx.onShow(() => {
  visible = true
  resize()
  schedule()
})
if (wx.onWindowResize) wx.onWindowResize(resize)
resize()
