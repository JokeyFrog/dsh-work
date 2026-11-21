// Multi-game offline and online Game Wall builder.
import { lstat, mkdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { RUNTIMES, runtimeTag } from './build.mjs'
import { decodePng, encodePng, shrinkToWidth } from './png.mjs'
import { paths } from './project.mjs'
import { describeGame, scanShelf } from './shelf.mjs'
import { resolveInside, StudioError, writeFileAtomic } from './util.mjs'

const MAX_WALL_BYTES = 64 * 1024 * 1024
const COVER_WIDTH = 480
const MAX_COVER_BYTES = 600 * 1024

export async function isPlainFile(path) {
  try { return (await lstat(path)).isFile() } catch { return false }
}

export function listGames(root, signal = new AbortController().signal) {
  return scanShelf(root, signal)
}

export function describeProject(dir) {
  return describeGame(dir)
}

export async function readCoverAsset(path) {
  if (!path || !(await isPlainFile(path))) return undefined
  const bytes = await readFile(path)
  const lower = path.toLowerCase()
  if (lower.endsWith('.png')) {
    try {
      const small = encodePng(shrinkToWidth(decodePng(bytes), COVER_WIDTH))
      return { ext: 'png', mime: 'image/png', bytes: Buffer.from(small) }
    } catch { return undefined }
  }
  if (bytes.byteLength > MAX_COVER_BYTES) return undefined
  if (lower.endsWith('.svg')) return { ext: 'svg', mime: 'image/svg+xml', bytes }
  if (lower.endsWith('.webp')) return { ext: 'webp', mime: 'image/webp', bytes }
  if (/\.jpe?g$/u.test(lower)) return { ext: 'jpg', mime: 'image/jpeg', bytes }
  return undefined
}

async function coverData(path) {
  const asset = await readCoverAsset(path)
  return asset ? `data:${asset.mime};base64,${asset.bytes.toString('base64')}` : undefined
}

function slugOf(name) {
  return String(name || '').normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/gu, '').toLowerCase() || 'game-wall'
}

function scriptJson(value) {
  return JSON.stringify(value).replace(/</gu, '\\u003c').replace(/\u2028/gu, '\\u2028').replace(/\u2029/gu, '\\u2029')
}

function guessLang(games) {
  return games.some(g => /[\u3400-\u9fff]/u.test(g.title)) ? 'zh' : 'en'
}

const WALL_STYLE = `*{box-sizing:border-box}html,body{margin:0;min-height:100%;background:#0e1015;color:#eef1f6;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
header{max-width:1120px;margin:0 auto;padding:28px 20px 12px;display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between}
h1{margin:0;font-size:22px}
.controls{display:flex;gap:8px;flex-wrap:wrap}
input,button{border:1px solid #2c3342;background:#171b24;color:#eef1f6;border-radius:8px;padding:7px 12px;font:inherit}
button{cursor:pointer}button.active{background:#3466f6;border-color:#3466f6}
main{max-width:1120px;margin:0 auto;padding:12px 20px 40px;display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:16px}
.card{background:#171b24;border:1px solid #262c3a;border-radius:12px;overflow:hidden;display:flex;flex-direction:column}
.thumb{height:150px;background:#10131a;display:flex;align-items:center;justify-content:center;overflow:hidden}
.thumb img{width:100%;height:100%;object-fit:contain}
.meta{padding:12px;display:flex;flex-direction:column;gap:8px;flex:1}
.meta h2{margin:0;font-size:15px}.badges{display:flex;gap:6px;font-size:12px;color:#9aa5ba}
.meta button{margin-top:auto;background:#2653d8;border-color:#2653d8}
.player{position:fixed;inset:0;background:#000;display:none;flex-direction:column;z-index:50}
.player.open{display:flex}.bar{height:44px;padding:0 14px;background:#12151d;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #242a37}
iframe{flex:1;width:100%;border:0;background:#000}`

export async function exportWall(options) {
  const { root } = options
  const signal = options.signal ?? new AbortController().signal
  const scan = await listGames(root, signal)
  const byPath = new Map(scan.games.map(g => [g.project, g]))
  const skipped = []
  let chosen
  if (options.projects && options.projects.length > 0) {
    chosen = []
    for (const p of options.projects) {
      const dir = resolveInside(root, p)
      const g = byPath.get(dir)
      if (g) chosen.push(g)
      else skipped.push({ path: p, reason: '未发现有效游戏工程' })
    }
  } else {
    chosen = scan.games
  }

  const entries = []
  for (const game of chosen) {
    const artifact = paths.artifact(game.project)
    if (!(await isPlainFile(artifact))) {
      skipped.push({ path: relative(root, game.project) || '.', reason: '尚未构建 dist/index.html' })
      continue
    }
    let html = await readFile(artifact, 'utf8')
    const usedRuntimes = []
    for (const rt of RUNTIMES) {
      const tag = await runtimeTag(rt)
      if (html.includes(tag)) {
        usedRuntimes.push(rt)
        html = html.replace(tag, `<script>window.__WALL_SHARED__=1;<\/script>`)
      }
    }
    entries.push({
      title: game.title,
      dimension: game.dimension ?? '2d',
      orientation: game.orientation,
      cover: await coverData(game.cover),
      runtimes: usedRuntimes,
      html,
    })
  }
  if (entries.length === 0) throw new StudioError('没有可导出到游戏墙的已构建游戏，请先 build。', 'NOTHING_TO_EXPORT')

  const lang = options.lang ?? guessLang(chosen)
  const labels = lang === 'zh'
    ? { heading: '小游戏墙', search: '搜索游戏…', all: '全部', play: '开始试玩', back: '返回游戏墙' }
    : { heading: 'Game Wall', search: 'Search games…', all: 'All', play: 'Play', back: 'Back to Wall' }

  const sharedRuntimeScripts = {}
  for (const rt of RUNTIMES) {
    if (entries.some(e => e.runtimes.includes(rt))) sharedRuntimeScripts[rt] = await runtimeTag(rt)
  }

  const wallHtml = [
    '<!doctype html>',
    `<html lang="${lang === 'zh' ? 'zh-CN' : 'en'}"><head><meta charset="utf-8">`,
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${labels.heading}</title><style>${WALL_STYLE}</style></head><body>`,
    `<header><h1>${labels.heading} (${entries.length})</h1><div class="controls"><input id="q" placeholder="${labels.search}"><button data-f="all" class="active">${labels.all}</button><button data-f="2d">2D</button><button data-f="3d">3D</button></div></header>`,
    '<main id="grid"></main>',
    '<div id="player" class="player"><div class="bar"><strong id="ptitle"></strong><button id="close">' + labels.back + '</button></div><iframe id="frame" sandbox="allow-scripts"></iframe></div>',
    `<script>const GAMES=${scriptJson(entries)};const SHARED=${scriptJson(sharedRuntimeScripts)};const L=${scriptJson(labels)};`,
    `const grid=document.getElementById('grid'),q=document.getElementById('q'),player=document.getElementById('player'),frame=document.getElementById('frame'),ptitle=document.getElementById('ptitle');let f='all';`,
    `function render(){const k=q.value.trim().toLowerCase();grid.innerHTML='';GAMES.forEach((g,i)=>{if(f!=='all'&&g.dimension!==f)return;if(k&&!g.title.toLowerCase().includes(k))return;const c=document.createElement('article');c.className='card';const img=g.cover?'<img src="'+g.cover+'" alt="">':'<span>'+g.dimension.toUpperCase()+'</span>';c.innerHTML='<div class="thumb">'+img+'</div><div class="meta"><h2></h2><div class="badges"><span>'+g.dimension.toUpperCase()+'</span><span>'+g.orientation+'</span></div><button>'+L.play+'</button></div>';c.querySelector('h2').textContent=g.title;c.querySelector('button').onclick=()=>openGame(g);grid.appendChild(c);});}`,
    `function openGame(g){let h=g.html;for(const r of g.runtimes||[]){if(SHARED[r])h=h.replace('<script>window.__WALL_SHARED__=1;<\\/script>',SHARED[r]);}ptitle.textContent=g.title;frame.srcdoc=h;player.classList.add('open');}`,
    `document.getElementById('close').onclick=()=>{frame.srcdoc='';player.classList.remove('open');};q.oninput=render;document.querySelectorAll('[data-f]').forEach(b=>b.onclick=()=>{document.querySelectorAll('[data-f]').forEach(x=>x.classList.remove('active'));b.classList.add('active');f=b.dataset.f;render();});render();<\/script></body></html>`,
  ].join('\n')

  const bytes = Buffer.byteLength(wallHtml, 'utf8')
  if (bytes > MAX_WALL_BYTES) throw new StudioError(`游戏墙体积 ${(bytes / 1048576).toFixed(1)} MB 超出 64 MB 上限，请减少入选游戏数量。`, 'TOO_LARGE')
  const fileName = slugOf(options.name || 'game-wall') + '.html'
  const outDir = join(root, 'exports')
  await mkdir(outDir, { recursive: true })
  const file = join(outDir, fileName)
  await writeFileAtomic(file, wallHtml)
  return { file, bytes, games: entries.length, skipped }
}

export function renderOnlineWallPage(lang = 'zh') {
  const zh = lang === 'zh'
  const heading = zh ? '在线游戏墙' : 'Game Wall'
  const search = zh ? '搜索游戏…' : 'Search games…'
  const all = zh ? '全部' : 'All'
  const play = zh ? '开始试玩' : 'Play'
  return `<!doctype html>
<html lang="${zh ? 'zh-CN' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${heading}</title><style>${WALL_STYLE}</style></head><body>
<header><h1>${heading}</h1><div class="controls"><input id="q" placeholder="${search}"><button data-f="all" class="active">${all}</button><button data-f="2d">2D</button><button data-f="3d">3D</button></div></header>
<main id="grid"></main>
<script>
let GAMES=[],f='all';const grid=document.getElementById('grid'),q=document.getElementById('q');
function render(){const k=q.value.trim().toLowerCase();grid.innerHTML='';GAMES.forEach(g=>{if(f!=='all'&&g.dimension!==f)return;if(k&&!g.title.toLowerCase().includes(k))return;const c=document.createElement('article');c.className='card';const img=g.cover?'<img src="../'+g.cover+'" alt="">':'<span>'+(g.dimension||'2D').toUpperCase()+'</span>';c.innerHTML='<div class="thumb">'+img+'</div><div class="meta"><h2></h2><div class="badges"><span>'+(g.dimension||'2d').toUpperCase()+'</span><span>'+g.orientation+'</span></div><a href="'+g.url+'" style="margin-top:auto;display:block;text-align:center;background:#2653d8;color:#fff;padding:7px 12px;border-radius:8px;text-decoration:none">${play}</a></div>';c.querySelector('h2').textContent=g.title;grid.appendChild(c);});}
fetch('../games.json').then(r=>r.json()).then(d=>{GAMES=d.games||[];render();});
q.oninput=render;document.querySelectorAll('[data-f]').forEach(b=>b.onclick=()=>{document.querySelectorAll('[data-f]').forEach(x=>x.classList.remove('active'));b.classList.add('active');f=b.dataset.f;render();});
</script></body></html>`
}
