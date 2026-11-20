const { RULES } = require('./game-core.js')

const W = RULES.width
const H = RULES.height
const C = {
  space: '#0a1420', panel: '#142537', track: '#0e1d2d', grid: '#21364a',
  paper: '#f0f5ee', muted: '#a2b6be', mint: '#80e6ce', gold: '#ffd483', warn: '#ffa58e',
}
const button = { x: 57, y: 279, w: 206, h: 42 }

// Coordinates in the model are independent of pixel density and screen shape.
function layout(info, menu) {
  const width = info.windowWidth
  const height = info.windowHeight
  const safe = info.safeArea || {}
  const left = safe.left || 0
  const right = Math.min(width, safe.right || width)
  const top = Math.max(safe.top || 0, menu && menu.bottom ? menu.bottom + 4 : 0)
  const bottom = Math.min(height, safe.bottom || height)
  const scale = Math.min((right - left) / W, (bottom - top) / H)
  return {
    width, height, dpr: Math.max(1, Math.min(info.pixelRatio || 1, 3)), scale,
    x: left + (right - left - W * scale) / 2, y: top + (bottom - top - H * scale) / 2,
  }
}

function toBoard(view, clientX, clientY) {
  return { x: (clientX - view.x) / view.scale, y: (clientY - view.y) / view.scale }
}

function hitsButton(point) {
  return point.x >= button.x && point.x <= button.x + button.w && point.y >= button.y && point.y <= button.y + button.h
}

function text(ctx, value, x, y, size, color, align = 'left', bold = false) {
  ctx.font = `${bold ? 'bold ' : ''}${size}px sans-serif`
  ctx.fillStyle = color
  ctx.textAlign = align
  ctx.textBaseline = 'middle'
  ctx.fillText(value, x, y)
}

function shape(ctx, points, color) {
  ctx.beginPath()
  ctx.moveTo(points[0][0], points[0][1])
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1])
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
}

function rect(ctx, color, x, y, w, h) {
  ctx.fillStyle = color
  ctx.fillRect(x, y, w, h)
}

function beacon(ctx, x, y, size, color) {
  shape(ctx, [[x, y-size], [x+size*0.35, y-size*0.35], [x+size, y], [x+size*0.35, y+size*0.35],
    [x, y+size], [x-size*0.35, y+size*0.35], [x-size, y], [x-size*0.35, y-size*0.35]], color)
}

function drawTrack(ctx, state) {
  rect(ctx, C.track, 6, 56, W - 12, 375)
  for (let x = 32; x < W; x += 32) rect(ctx, C.grid, x, 56, 0.6, 374)
  for (let y = 79; y < 431; y += 32) rect(ctx, C.grid, 6, y, W - 12, 0.6)
  for (let i = 1; i <= 20; i++) {
    const size = i % 3 === 0 ? 1.6 : 1
    rect(ctx, i % 3 === 0 ? C.muted : C.grid, 14 + (i * 73) % 292, 64 + (i * 47) % 322, size, size)
  }
  const dock = RULES.dockY
  for (let x = 11; x < W - 10; x += 14) rect(ctx, C.muted, x, dock, 6, 1)
  const px = state.playerX
  const tint = state.lastEvent === 'miss' ? C.warn : C.mint
  rect(ctx, tint, px - RULES.catchRadius, dock - 1, RULES.catchRadius * 2, 2)
  shape(ctx, [[px, dock-9], [px+18, dock+10], [px, dock+6], [px-18, dock+10]], tint)
  shape(ctx, [[px, dock-3], [px+4, dock+3], [px-4, dock+3]], C.track)
  if (state.drop) {
    const { x, y } = state.drop
    rect(ctx, C.grid, x - 1, y - 26, 2, 18)
    beacon(ctx, x, y, 10, C.gold)
  }
  if (state.phase === 'playing' && state.lastEvent) {
    text(ctx, state.lastEvent === 'catch' ? '+1 入港' : '漏接 −1', W / 2, dock - 30, 13, tint, 'center', true)
  }
}

function drawCard(ctx, state) {
  const ready = state.phase === 'ready'
  const won = state.phase === 'won'
  const accent = ready ? C.mint : won ? C.gold : C.warn
  rect(ctx, C.grid, 23, 137, 274, 205)
  rect(ctx, C.panel, 24, 138, 272, 203)
  rect(ctx, accent, 24, 138, 46, 3)
  text(ctx, ready ? '01   /   FLIGHT BRIEF' : '02   /   FLIGHT LOG', 48, 164, 10, accent, 'left', true)
  text(ctx, ready ? '光核回收' : won ? '全数入港' : '能量耗尽', 47, 199, 30, C.paper, 'left', true)
  text(ctx, ready ? `接住 ${RULES.goal} 枚光核；漏接 ${RULES.lives} 次结束。` : `本次入港  ${state.score} / ${RULES.goal}  枚光核`, 48, 234, 14, C.paper)
  text(ctx, ready ? '点按或拖动，引航器会跟随指尖。' : '再飞一次，开始新的回收任务。', 48, 256, 12, C.muted)
  rect(ctx, accent, button.x, button.y, button.w, button.h)
  text(ctx, ready ? '开始引航' : '重新引航', 82, 300, 16, C.space, 'left', true)
  shape(ctx, [[238, 294], [245, 300], [238, 306]], C.space)
}

function draw(ctx, view, state) {
  ctx.save()
  ctx.scale(view.dpr, view.dpr)
  rect(ctx, C.space, 0, 0, view.width, view.height)
  ctx.translate(view.x, view.y)
  ctx.scale(view.scale, view.scale)
  beacon(ctx, 18, 25, 10, C.mint)
  text(ctx, '星港引航', 38, 22, 18, C.paper, 'left', true)
  text(ctx, 'STAR HARBOR', 39, 42, 9, C.muted)
  text(ctx, '光核入港', W - 12, 15, 10, C.muted, 'right')
  text(ctx, `${String(state.score).padStart(2, '0')} / ${String(RULES.goal).padStart(2, '0')}`, W - 12, 36, 18, C.gold, 'right', true)
  drawTrack(ctx, state)
  text(ctx, '剩余能量', 10, 451, 12, C.muted)
  for (let i = 0; i < RULES.lives; i++) rect(ctx, i < state.lives ? C.mint : C.grid, 66 + i * 13, 447, 9, 8)
  text(ctx, '左右拖动  /  指尖导航', W - 10, 451, 11, C.muted, 'right')
  if (state.phase !== 'playing') drawCard(ctx, state)
  ctx.restore()
}

module.exports = { layout, toBoard, hitsButton, draw }
