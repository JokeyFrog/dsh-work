import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isObject, loadLedger, loadManifest, paths, statOptional } from './project.mjs'
import { readJson, StudioError, writeJson } from './util.mjs'
import { listVersions } from './versions.mjs'

export const DESIGN_FIELDS = [
  'coreLoop',
  'touchControls',
  'artStyle',
  'juiceAndAudio',
  'sessionAndGoal',
  'referenceNotes',
]

function cleanText(val, max = 600) {
  return typeof val === 'string' ? val.trim().slice(0, max) : ''
}

export function normalizeDesignSpec(input = {}, previous = null) {
  const base = isObject(previous) ? previous : {}
  const src = isObject(input) ? input : {}
  const next = {
    schema: 1,
    confirmed: typeof src.confirmed === 'boolean' ? src.confirmed : Boolean(base.confirmed),
    confirmedBy: cleanText(src.confirmedBy ?? base.confirmedBy, 40) || undefined,
    coreLoop: src.coreLoop !== undefined ? cleanText(src.coreLoop) : cleanText(base.coreLoop),
    touchControls: src.touchControls !== undefined ? cleanText(src.touchControls) : cleanText(base.touchControls),
    artStyle: src.artStyle !== undefined ? cleanText(src.artStyle) : cleanText(base.artStyle),
    juiceAndAudio: src.juiceAndAudio !== undefined ? cleanText(src.juiceAndAudio) : cleanText(base.juiceAndAudio),
    sessionAndGoal: src.sessionAndGoal !== undefined ? cleanText(src.sessionAndGoal) : cleanText(base.sessionAndGoal),
    referenceNotes: src.referenceNotes !== undefined ? cleanText(src.referenceNotes, 1000) : cleanText(base.referenceNotes, 1000),
    updatedAt: new Date().toISOString(),
  }
  return next
}

export async function readDesignSpec(dir) {
  try {
    const raw = await readJson(paths.design(dir))
    return isObject(raw) ? normalizeDesignSpec({}, raw) : null
  } catch {
    return null
  }
}

export async function saveDesignSpec(dir, input = {}) {
  const previous = await readDesignSpec(dir)
  const spec = normalizeDesignSpec(input, previous)
  if (spec.confirmed) {
    const missing = []
    if (spec.coreLoop.length < 6) missing.push('核心乐趣与30秒循环 (coreLoop)')
    if (spec.touchControls.length < 6) missing.push('直觉触控手势 (touchControls)')
    if (spec.artStyle.length < 6) missing.push('美术调性与材质质感 (artStyle)')
    if (missing.length) {
      throw new StudioError(`确认立项单前请先明确：${missing.join('、')}`, 'INCOMPLETE_DESIGN')
    }
  }
  await writeJson(paths.design(dir), spec)
  return spec
}

export function formatDesignBrief(design) {
  if (!isObject(design)) return ''
  const parts = [
    design.coreLoop && `核心循环：${design.coreLoop}`,
    design.touchControls && `触控手势：${design.touchControls}`,
    design.artStyle && `美术质感：${design.artStyle}`,
    design.juiceAndAudio && `反馈声效：${design.juiceAndAudio}`,
  ].filter(Boolean)
  return parts.join(' ｜ ').slice(0, 1000)
}

export async function readLatestPlaytestReport(dir) {
  const root = paths.playtests(dir)
  let runs
  try {
    runs = (await readdir(root)).filter(name => name.startsWith('run-')).sort().reverse()
  } catch {
    return null
  }
  for (const run of runs) {
    const report = await readJson(join(root, run, 'report.json')).catch(() => null)
    if (isObject(report)) return report
  }
  return null
}

// Executed inside Playwright page context during playtest at title and playing phases.
export function inspectViewportUiInPage({ vw, vh, cap }) {
  const skip = el => !el || el.id === '__dsh-wx-capsule-overlay' || el.closest?.('#__dsh-wx-capsule-overlay')
  const visibleRect = el => {
    if (skip(el)) return null
    const st = window.getComputedStyle(el)
    if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) < 0.05) return null
    const r = el.getBoundingClientRect()
    if (r.width < 8 || r.height < 8) return null
    if (r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) return null
    return {
      left: Math.max(0, Math.round(r.left)),
      top: Math.max(0, Math.round(r.top)),
      right: Math.min(vw, Math.round(r.right)),
      bottom: Math.min(vh, Math.round(r.bottom)),
      width: Math.round(r.width),
      height: Math.round(r.height),
    }
  }
  const labelOf = el => {
    const text = (el.getAttribute?.('aria-label') || el.innerText || el.textContent || el.id || el.tagName || '').replace(/\s+/g, ' ').trim()
    return text.slice(0, 28) || el.tagName.toLowerCase()
  }
  const intersectArea = (a, b) => {
    const w = Math.min(a.right, b.right) - Math.max(a.left, b.left)
    const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
    return w > 4 && h > 4 ? w * h : 0
  }

  const buttons = []
  for (const el of document.querySelectorAll('button, [role="button"], select, input')) {
    const rect = visibleRect(el)
    if (rect) buttons.push({ el, label: labelOf(el), rect })
  }

  const boxes = [...buttons]
  for (const el of document.querySelectorAll('body *')) {
    if (skip(el) || el.tagName === 'CANVAS' || el.tagName === 'SCRIPT' || el.tagName === 'STYLE') continue
    if (boxes.some(b => b.el === el)) continue
    const st = window.getComputedStyle(el)
    const hasCardBg = st.backgroundColor && st.backgroundColor !== 'rgba(0, 0, 0, 0)' && st.backgroundColor !== 'transparent'
    const isFloating = (st.position === 'fixed' || st.position === 'absolute') && hasCardBg
    if (!isFloating) continue
    const rect = visibleRect(el)
    if (!rect) continue
    if (rect.width >= vw * 0.92 && rect.height >= vh * 0.92) continue
    boxes.push({ el, label: labelOf(el), rect })
  }

  const capsuleCollisions = []
  if (cap) {
    for (const item of boxes) {
      if (intersectArea(item.rect, cap) >= 36) {
        capsuleCollisions.push({ label: item.label, rect: item.rect })
      }
    }
  }

  const elementOverlaps = []
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j]
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue
      const area = intersectArea(a.rect, b.rect)
      if (area >= 64) {
        elementOverlaps.push({ a: a.label, b: b.label, area })
      }
    }
  }

  let hudPixels = 0
  for (const item of boxes) {
    if (boxes.some(other => other !== item && other.el.contains(item.el))) continue
    hudPixels += Math.max(0, (item.rect.right - item.rect.left) * (item.rect.bottom - item.rect.top))
  }
  const hudCoverageRatio = Math.min(1, Math.round((hudPixels / Math.max(1, vw * vh)) * 1000) / 1000)

  return {
    buttonCount: buttons.length,
    capsuleCollisions: capsuleCollisions.slice(0, 5),
    elementOverlaps: elementOverlaps.slice(0, 5),
    hudCoverageRatio,
  }
}

export async function evaluateGameQuality({
  dir,
  manifest: givenManifest,
  design: givenDesign,
  playtestReport: givenPlaytest,
  versionsCount: givenVersionsCount,
  buildBytes: givenBuildBytes,
} = {}) {
  const manifest = givenManifest ?? await loadManifest(dir)
  const design = givenDesign !== undefined ? givenDesign : await readDesignSpec(dir)
  const report = givenPlaytest !== undefined ? givenPlaytest : await readLatestPlaytestReport(dir)
  const versionsCount = givenVersionsCount ?? (await listVersions(dir).catch(() => [])).length
  let buildBytes = givenBuildBytes
  if (buildBytes === undefined) {
    const st = await statOptional(paths.artifact(dir))
    buildBytes = st?.size ?? 0
  }
  const ledger = await loadLedger(dir).catch(() => ({ assets: {} }))
  const totalSlots = Object.keys(manifest.slots ?? {}).length
  const customSlots = Object.values(ledger.assets ?? {}).filter(a => a && a.source !== 'template').length

  const checks = []
  const blockers = []
  const suggestions = []
  let score = 0

  // 1. 立项与需求确认 (15 pts)
  const hasCorePillars = Boolean(design?.coreLoop && design?.touchControls && design?.artStyle)
  if (design?.confirmed && hasCorePillars) {
    score += 15
    checks.push({ id: 'design', label: '立项与需求确认', status: 'pass', detail: '已与用户确认核心循环、触控手势与美术调性' })
  } else if (hasCorePillars) {
    score += 8
    checks.push({ id: 'design', label: '立项与需求确认', status: 'warn', detail: '已填写设计草案，尚未完成明确需求确认' })
    suggestions.push('开写或大改前先与用户确认《立项设计确认单》，并将 confirmed 设为 true。')
  } else {
    checks.push({ id: 'design', label: '立项与需求确认', status: 'fail', detail: '未记录立项设计规格（易导致盲写偏离预期）' })
    blockers.push('缺少立项确认单：请先明确核心乐趣循环、直觉触控手势与视觉质感并与用户确认。')
  }

  // 2. 启动与运行稳定 (20 pts)
  const sawPlaying = Boolean(report?.phases?.some?.(p => p.phase === 'playing'))
  const errCount = Array.isArray(report?.errors) ? report.errors.length : 0
  const reqCount = Array.isArray(report?.requests) ? report.requests.length : 0
  const tapFailed = Array.isArray(report?.notes) && report.notes.some(n => /tap did not start/i.test(String(n)))
  if (report && sawPlaying && errCount === 0 && reqCount === 0 && !tapFailed) {
    score += 20
    checks.push({ id: 'stability', label: '启动与零报错', status: 'pass', detail: '触控顺畅进入局中，0 脚本错误，0 违规外联' })
  } else if (!report) {
    checks.push({ id: 'stability', label: '启动与零报错', status: 'warn', detail: '尚未运行微信视口 Playtest 体检' })
    blockers.push('尚未执行微信视口无头试玩体检（playtest）。')
  } else {
    const pts = (sawPlaying ? 8 : 0) + (errCount === 0 ? 4 : 0)
    score += pts
    const reason = errCount > 0
      ? `发现 ${errCount} 条脚本报错：` + String(report.errors[0]).slice(0, 60)
      : reqCount > 0
        ? `存在 ${reqCount} 个外部网络请求（小游戏离线包需自包含）`
        : tapFailed
          ? '触屏点击未能直接开局'
          : '未能进入 playing 阶段'
    checks.push({ id: 'stability', label: '启动与零报错', status: 'fail', detail: reason })
    blockers.push(reason)
  }

  // 3. 胶囊避让与界面零遮挡 (20 pts)
  const uiTitle = report?.uiAudit?.title
  const uiPlaying = report?.uiAudit?.playing
  const capHits = [...(uiTitle?.capsuleCollisions ?? []), ...(uiPlaying?.capsuleCollisions ?? [])]
  const overlaps = [...(uiTitle?.elementOverlaps ?? []), ...(uiPlaying?.elementOverlaps ?? [])]
  if (report && (uiTitle || uiPlaying)) {
    if (capHits.length === 0 && overlaps.length === 0) {
      score += 20
      checks.push({ id: 'layout', label: '胶囊避让与零遮挡', status: 'pass', detail: '右上角胶囊安全区留白正常，UI 控件无重叠' })
    } else {
      const issues = []
      if (capHits.length > 0) issues.push(`遮挡微信胶囊（${capHits[0].label}）`)
      if (overlaps.length > 0) issues.push(`控件互相重叠（${overlaps[0].a} ↔ ${overlaps[0].b}）`)
      score += capHits.length === 0 ? 8 : 4
      checks.push({ id: 'layout', label: '胶囊避让与零遮挡', status: 'fail', detail: issues.join('；') })
      blockers.push(`界面布局缺陷：${issues.join('；')}。`)
    }
  } else {
    score += 10
    checks.push({ id: 'layout', label: '胶囊避让与零遮挡', status: 'warn', detail: '运行最新微信视口体检后自动校验胶囊与重叠' })
  }

  // 4. 直觉触控与 HUD 纯净度 (15 pts)
  const playBtns = uiPlaying?.buttonCount ?? 0
  const hudRatio = uiPlaying?.hudCoverageRatio ?? 0
  if (report && uiPlaying) {
    if (playBtns <= 4 && hudRatio <= 0.26) {
      score += 15
      checks.push({ id: 'controls', label: '直觉触控与 HUD 纯净度', status: 'pass', detail: `局中按钮 ${playBtns} 个，HUD 占比 ${Math.round(hudRatio * 100)}%` })
    } else {
      score += 7
      const detail = `局中按钮 ${playBtns} 个、HUD 遮挡 ${Math.round(hudRatio * 100)}%（建议直接拖拽/触控主体，精简按钮栏）`
      checks.push({ id: 'controls', label: '直觉触控与 HUD 纯净度', status: 'warn', detail })
      suggestions.push('减少局中死板的模式/转向按钮，改为直接在角色或场景上拖拽、滑动完成核心交互。')
    }
  } else {
    score += 8
    checks.push({ id: 'controls', label: '直觉触控与 HUD 纯净度', status: 'warn', detail: '待局中 UI 采样验证 HUD 密度' })
  }

  // 5. 帧率流畅度与包体预算 (15 pts)
  const avgFps = report?.fps?.avg
  const overBudget = buildBytes > 4 * 1024 * 1024
  if (overBudget) {
    checks.push({ id: 'performance', label: '帧率与包体预算', status: 'fail', detail: `构建体积超 4 MiB 上限（${Math.round(buildBytes / 1024)} KB）` })
    blockers.push('单包体积超过微信小游戏 4 MiB 首包上限。')
  } else if (typeof avgFps === 'number') {
    if (avgFps >= 45) {
      score += 15
      checks.push({ id: 'performance', label: '帧率与包体预算', status: 'pass', detail: `平均 ${avgFps} FPS · 构建 ${Math.round(buildBytes / 1024)} KB` })
    } else if (avgFps >= 30) {
      score += 9
      checks.push({ id: 'performance', label: '帧率与包体预算', status: 'warn', detail: `平均 ${avgFps} FPS 偏低（建议 ≥ 45 FPS）` })
      suggestions.push(`当前平均帧率 ${avgFps} FPS，建议按 CRAFT-RUBRIC 落实标题页分帧预热、对象池与 InstancedMesh 硬上限、固定步长+渲染插值及三档自动画质降级，减少每帧 Canvas 重绘。`)
    } else {
      score += 3
      checks.push({ id: 'performance', label: '帧率与包体预算', status: 'fail', detail: `平均仅 ${avgFps} FPS，明显卡顿（上架要求 ≥ 45 FPS）` })
      blockers.push(`运行帧率过低（平均 ${avgFps} FPS），存在明显卡顿，需落实标题页分帧预热、对象池/实例化硬上限、固定步长渲染插值并降低贴图上传频率。`)
    }
  } else {
    score += buildBytes > 0 ? 8 : 0
    checks.push({ id: 'performance', label: '帧率与包体预算', status: 'warn', detail: buildBytes > 0 ? `已构建（${Math.round(buildBytes / 1024)} KB），待采样帧率` : '尚未构建产物' })
  }

  // 6. 视觉定制与多轮打磨 (15 pts)
  const untouched = Boolean(report?.untouched)
  const reachedEnd = Boolean(report?.phases?.some?.(p => p.phase === 'won' || p.phase === 'lost'))
  if (untouched) {
    checks.push({ id: 'polish', label: '视觉定制与多轮打磨', status: 'fail', detail: '仍为未修改的默认模板工程' })
    blockers.push('工程仍为默认模板，尚未实现定制玩法与美术。')
  } else if (versionsCount >= 2 && (customSlots > 0 || report?.drawsInCode) && reachedEnd) {
    score += 15
    checks.push({
      id: 'polish',
      label: '视觉定制与多轮打磨',
      status: 'pass',
      detail: `已迭代 ${versionsCount} 版 · 跑通完整胜负结算闭环${customSlots > 0 ? ` · 已定制 ${customSlots}/${totalSlots} 槽位` : ''}`,
    })
  } else {
    score += versionsCount >= 2 ? 10 : 5
    const notes = []
    if (versionsCount < 2) notes.push('仅构建 1 版初稿，缺少主动打磨迭代')
    if (!reachedEnd) notes.push('试玩未验证结算高光与重开闭环')
    if (customSlots === 0 && !report?.drawsInCode) notes.push('素材槽位仍全为默认模板图')
    checks.push({ id: 'polish', label: '视觉定制与多轮打磨', status: 'warn', detail: notes.join('；') || '建议继续打磨材质、手感与结算演出' })
    if (versionsCount < 2) suggestions.push('切勿一版直出：请对照试玩截图至少进行 1–2 轮材质光影、触控手感与结算演出的主动打磨。')
    if (!reachedEnd) suggestions.push('完善 __autoplay(state) 与结算页演出，确保完整验证通关高光表现与一键重开。')
  }

  const codeText = await readFile(paths.code(dir), 'utf8').catch(() => '')
  if (codeText && !untouched) {
    if (/transparent\s*:\s*true/u.test(codeText) && /opacity\s*:\s*0\.[4-9]/u.test(codeText) && !/depthWrite\s*:/u.test(codeText)) {
      suggestions.push('检测到半透明 3D 材质未声明 depthWrite：角色皮肤与肢体建议保持 opacity: 1 不透明，防止真机背面/内层穿帮透视。')
    }
    if (/['"`][^'"`\n]{0,24}(?:核心循环|空间精确构字|全新的汉字|垂直切片|三段式爽感)[^'"`\n]{0,24}['"`]/u.test(codeText)) {
      suggestions.push('检测到开发设计标语出现在游戏文案中，建议替换为符合游戏世界观的自然提示。')
    }
  }

  const grade = score >= 90 ? 'S' : score >= 78 ? 'A' : score >= 60 ? 'B' : 'C'
  const readyForShelf = blockers.length === 0 && score >= 78
  return {
    score,
    grade,
    readyForShelf,
    checks,
    blockers,
    suggestions,
    evaluatedAt: new Date().toISOString(),
  }
}
