// Publish games or the game wall to GitHub Pages using the user's signed-in GitHub CLI (gh).
import { execFile, spawn } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { promisify } from 'node:util'
import { sha256, StudioError } from './util.mjs'

const execFileAsync = promisify(execFile)

export const DEFAULT_GITHUB_REPO = 'dsh-games'
export const REPO_MARKER_FILE = '.dsh-game-studio.json'
export const GAMES_FEED_FILE = 'games.json'
export const DEFAULT_PAGES_TIMEOUT_MS = 180_000
const DEFAULT_PAGES_POLL_MS = 5_000
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/gu

function isExecutable(path) {
  try {
    accessSync(path, process.platform === 'win32' ? constants.F_OK : constants.X_OK)
    return statSync(path).isFile()
  } catch { return false }
}

export function findGh(configured) {
  if (configured !== undefined && configured !== '') {
    return isExecutable(configured) ? configured : undefined
  }
  const names = process.platform === 'win32' ? ['gh.exe', 'gh'] : ['gh']
  for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    for (const name of names) {
      const candidate = join(dir, name)
      if (isExecutable(candidate)) return candidate
    }
  }
  if (process.platform !== 'win32') {
    for (const candidate of ['/opt/homebrew/bin/gh', '/usr/local/bin/gh']) {
      if (isExecutable(candidate)) return candidate
    }
  }
  return undefined
}

export function ghInstallCommand(platform = process.platform) {
  if (platform === 'win32') return 'winget install --id GitHub.cli'
  if (platform === 'linux') return 'https://cli.github.com'
  return 'brew install gh'
}

export function ghInstallHint(platform = process.platform) {
  return `请先安装 GitHub CLI（${ghInstallCommand(platform)}）并执行 \`gh auth login\` 登录后再发布到 GitHub Pages。`
}

export function requireGh(configured, platform = process.platform) {
  const found = findGh(configured)
  if (found) return found
  throw new StudioError(`未找到 GitHub CLI (gh)。${ghInstallHint(platform)}`, 'NO_GH')
}

async function runGh(gh, args, { input, signal, timeoutMs = 60_000 } = {}) {
  const env = { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' }
  delete env.FORCE_COLOR
  const isCmd = process.platform === 'win32' && /\.(?:bat|cmd)$/iu.test(gh)
  const bin = isCmd ? (process.env.ComSpec || 'cmd.exe') : gh
  const finalArgs = isCmd ? ['/d', '/c', gh, ...args] : args
  if (input === undefined) {
    try {
      const { stdout, stderr } = await execFileAsync(bin, finalArgs, { env, signal, timeoutMs, maxBuffer: 16 * 1024 * 1024 })
      return { code: 0, stdout, stderr }
    } catch (err) {
      return { code: typeof err.code === 'number' ? err.code : 1, stdout: String(err.stdout ?? ''), stderr: String(err.stderr ?? err.message ?? '') }
    }
  }
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(bin, finalArgs, { env, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = '', stderr = ''
    const timer = setTimeout(() => { try { child.kill('SIGTERM') } catch { /* ignore */ } }, timeoutMs)
    const onAbort = () => { clearTimeout(timer); try { child.kill('SIGTERM') } catch { /* ignore */ }; rejectRun(new StudioError('GitHub 发布已取消。', 'CANCELLED')) }
    signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.on('data', c => { stdout += c.toString('utf8') })
    child.stderr.on('data', c => { stderr += c.toString('utf8') })
    child.on('error', e => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); rejectRun(e) })
    child.on('close', code => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); resolveRun({ code: code ?? 1, stdout, stderr }) })
    child.stdin.end(input)
  })
}

async function ghApiJson(gh, endpoint, { method = 'GET', body, signal } = {}) {
  const args = ['api', endpoint]
  if (method !== 'GET') args.push('-X', method)
  let input
  if (body !== undefined) {
    args.push('--input', '-')
    input = JSON.stringify(body)
  }
  const res = await runGh(gh, args, { input, signal })
  const text = res.stdout.trim()
  let parsed = null
  if (text) { try { parsed = JSON.parse(text) } catch { parsed = null } }
  return { ok: res.code === 0, code: res.code, data: parsed, stderr: res.stderr.replace(ANSI, '').trim(), stdout: text }
}

export async function ghLogin(gh, signal) {
  const res = await ghApiJson(gh, 'user', { signal })
  if (!res.ok || !res.data?.login) {
    throw new StudioError('GitHub CLI 尚未登录，请先在终端执行 `gh auth login`。', 'GH_NOT_LOGGED_IN')
  }
  return String(res.data.login)
}

export async function repoExists(gh, owner, repo, signal) {
  const res = await ghApiJson(gh, `repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, { signal })
  if (!res.ok) {
    if (/404|Not Found/iu.test(res.stderr + res.stdout)) return { exists: false, branch: 'main' }
    throw new StudioError(`查询仓库 ${owner}/${repo} 失败：${res.stderr || res.stdout}`, 'GH_FAILED')
  }
  return { exists: true, branch: String(res.data?.default_branch || 'main') }
}

export async function createRepo(gh, repo, signal) {
  const res = await runGh(gh, ['repo', 'create', repo, '--public', '--description', 'Games published from DSH Game Studio'], { signal })
  if (res.code !== 0) {
    throw new StudioError(`创建公开仓库 ${repo} 失败：${res.stderr.trim() || res.stdout.trim()}`, 'GH_FAILED')
  }
  return { defaultBranch: 'main' }
}

export function emptyRepoManifest() {
  return { tool: 'dsh-game-studio', version: 1, games: {}, wall: null }
}

export async function loadRepoManifest(gh, owner, repo, signal) {
  const res = await ghApiJson(gh, `repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${REPO_MARKER_FILE}`, { signal })
  if (!res.ok) {
    if (/404|Not Found|This repository is empty/iu.test(res.stderr + res.stdout)) {
      // Distinguish empty repo vs existing repo without our marker
      const tree = await ghApiJson(gh, `repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/`, { signal })
      if (!tree.ok && /empty/iu.test(tree.stderr + tree.stdout)) return emptyRepoManifest()
      if (tree.ok && Array.isArray(tree.data) && tree.data.length === 0) return emptyRepoManifest()
      const err = new StudioError(`仓库 ${owner}/${repo} 已存在且不是由 DSH Game Studio 创建（缺少 ${REPO_MARKER_FILE}），为避免覆盖已停止写入。`, 'REPO_NOT_OURS')
      err.repo = `${owner}/${repo}`
      throw err
    }
    throw new StudioError(`读取 ${REPO_MARKER_FILE} 失败：${res.stderr || res.stdout}`, 'GH_FAILED')
  }
  try {
    const decoded = Buffer.from(String(res.data?.content ?? ''), 'base64').toString('utf8')
    const parsed = JSON.parse(decoded)
    if (parsed?.tool === 'dsh-game-studio' && parsed?.games && typeof parsed.games === 'object') return parsed
  } catch { /* fall through */ }
  const err = new StudioError(`仓库 ${owner}/${repo} 的 ${REPO_MARKER_FILE} 格式无效。`, 'REPO_NOT_OURS')
  err.repo = `${owner}/${repo}`
  throw err
}

export function projectSourceId(dir) {
  return sha256(String(dir)).slice(0, 12)
}

function slugify(title) {
  return String(title || '').normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/gu, '').toLowerCase() || 'game'
}

export function pickGameSlug(manifest, title, source) {
  const existing = Object.entries(manifest.games).find(([, g]) => g.source === source)?.[0]
  if (existing) return existing
  const base = slugify(title)
  if (!Object.hasOwn(manifest.games, base) && base !== 'wall') return base
  let n = 2
  while (Object.hasOwn(manifest.games, `${base}-${n}`)) n++
  return `${base}-${n}`
}

export function guessDirectoryLang(manifest, explicitLang) {
  if (explicitLang === 'zh' || explicitLang === 'en') return explicitLang
  return Object.values(manifest.games).some(g => /[\u3400-\u9fff]/u.test(g.title)) ? 'zh' : 'en'
}

export function siteBaseUrl(owner, repo) {
  if (repo.toLowerCase() === `${owner.toLowerCase()}.github.io`) return `https://${owner}.github.io/`
  return `https://${owner}.github.io/${repo}/`
}

export function renderGamesFeed(manifest, owner, repo, lang) {
  const site = siteBaseUrl(owner, repo)
  const games = Object.entries(manifest.games)
    .map(([slug, g]) => ({
      slug,
      title: g.title,
      url: `${site}${slug}/`,
      cover: g.cover ?? null,
      ...(g.dimension ? { dimension: g.dimension } : {}),
      orientation: g.orientation ?? 'portrait',
      publishedAt: g.publishedAt,
    }))
    .sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)))
  return {
    format: 'dsh-games-feed',
    version: 1,
    name: lang === 'zh' ? `${owner} 的小游戏` : `${owner}'s Games`,
    author: owner,
    updatedAt: new Date().toISOString(),
    games,
    wall: manifest.wall ? `${site}wall/` : null,
  }
}

export function renderDirectoryPage(manifest, owner, repo, lang) {
  const zh = lang === 'zh'
  const entries = Object.entries(manifest.games).sort((a, b) => String(b[1].publishedAt).localeCompare(String(a[1].publishedAt)))
  const cards = entries.map(([slug, g]) => {
    const safeTitle = String(g.title).replace(/[&<>"]/gu, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
    const cover = g.cover ? `<img src="./${slug}/${g.cover.split('/').slice(1).join('/')}" alt="">` : `<span>${(g.dimension || '2D').toUpperCase()}</span>`
    return `<article class="card"><a href="./${slug}/"><div class="thumb">${cover}</div><div class="meta"><h2>${safeTitle}</h2><span>${(g.dimension || '2d').toUpperCase()} · ${g.orientation || 'portrait'}</span></div></a></article>`
  }).join('\n')
  const wallBanner = manifest.wall ? `<a class="wall" href="./wall/">${zh ? '打开在线游戏墙' : 'Open Game Wall'}</a>` : ''
  return `<!doctype html>
<html lang="${zh ? 'zh-CN' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${zh ? `${owner} 的小游戏合集` : `${owner}'s Games`}</title>
<style>body{margin:0;background:#0e1015;color:#eef1f6;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
header{max-width:1040px;margin:0 auto;padding:28px 20px 14px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.wall{background:#2653d8;color:#fff;padding:8px 14px;border-radius:8px;text-decoration:none}
main{max-width:1040px;margin:0 auto;padding:12px 20px 40px;display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:16px}
.card{background:#171b24;border:1px solid #262c3a;border-radius:12px;overflow:hidden}
.card a{color:inherit;text-decoration:none;display:block}
.thumb{height:150px;background:#10131a;display:flex;align-items:center;justify-content:center;overflow:hidden}
.thumb img{width:100%;height:100%;object-fit:contain}
.meta{padding:12px}.meta h2{margin:0 0 4px;font-size:15px}.meta span{font-size:12px;color:#9aa5ba}</style></head>
<body><header><h1>${zh ? `${owner} 的小游戏 (${entries.length})` : `${owner}'s Games (${entries.length})`}</h1>${wallBanner}</header>
<main>${cards || `<p>${zh ? '暂无已发布游戏。' : 'No published games yet.'}</p>`}</main></body></html>`
}

export async function publishFiles({ gh, owner, repo, branch, files, remove = [], message, retryInitialRef = false, signal }) {
  const basePath = `repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  let refRes = await ghApiJson(gh, `${basePath}/git/ref/heads/${encodeURIComponent(branch)}`, { signal })
  if (!refRes.ok && retryInitialRef) {
    // Empty repo: seed initial .nojekyll via contents API so refs/heads/<branch> exists.
    await ghApiJson(gh, `${basePath}/contents/.nojekyll`, {
      method: 'PUT',
      body: { message: 'Initialize GitHub Pages repository', content: '', branch },
      signal,
    })
    refRes = await ghApiJson(gh, `${basePath}/git/ref/heads/${encodeURIComponent(branch)}`, { signal })
  }
  if (!refRes.ok || !refRes.data?.object?.sha) {
    throw new StudioError(`获取仓库分支 ${branch} 失败：${refRes.stderr || refRes.stdout}`, 'GH_FAILED')
  }
  const parentCommitSha = String(refRes.data.object.sha)
  const commitRes = await ghApiJson(gh, `${basePath}/git/commits/${parentCommitSha}`, { signal })
  if (!commitRes.ok || !commitRes.data?.tree?.sha) {
    throw new StudioError(`读取提交树失败：${commitRes.stderr}`, 'GH_FAILED')
  }
  const baseTreeSha = String(commitRes.data.tree.sha)

  const treeItems = []
  if (remove.length > 0) {
    const existingTree = await ghApiJson(gh, `${basePath}/git/trees/${baseTreeSha}?recursive=1`, { signal })
    if (existingTree.ok && Array.isArray(existingTree.data?.tree)) {
      for (const item of existingTree.data.tree) {
        if (item.type !== 'blob' || typeof item.path !== 'string') continue
        if (remove.some(prefix => item.path === prefix || item.path.startsWith(`${prefix}/`))) {
          if (!files.some(f => f.path === item.path)) {
            treeItems.push({ path: item.path, mode: '100644', type: 'blob', sha: null })
          }
        }
      }
    }
  }

  for (const file of files) {
    const blobRes = await ghApiJson(gh, `${basePath}/git/blobs`, {
      method: 'POST',
      body: { content: Buffer.from(file.content).toString('base64'), encoding: 'base64' },
      signal,
    })
    if (!blobRes.ok || !blobRes.data?.sha) {
      throw new StudioError(`上传文件 ${file.path} 失败：${blobRes.stderr}`, 'GH_FAILED')
    }
    treeItems.push({ path: file.path, mode: '100644', type: 'blob', sha: String(blobRes.data.sha) })
  }

  const newTreeRes = await ghApiJson(gh, `${basePath}/git/trees`, {
    method: 'POST',
    body: { base_tree: baseTreeSha, tree: treeItems },
    signal,
  })
  if (!newTreeRes.ok || !newTreeRes.data?.sha) {
    throw new StudioError(`创建 Git Tree 失败：${newTreeRes.stderr}`, 'GH_FAILED')
  }

  const newCommitRes = await ghApiJson(gh, `${basePath}/git/commits`, {
    method: 'POST',
    body: { message, tree: String(newTreeRes.data.sha), parents: [parentCommitSha] },
    signal,
  })
  if (!newCommitRes.ok || !newCommitRes.data?.sha) {
    throw new StudioError(`创建提交失败：${newCommitRes.stderr}`, 'GH_FAILED')
  }

  const newSha = String(newCommitRes.data.sha)
  const updateRef = await ghApiJson(gh, `${basePath}/git/refs/heads/${encodeURIComponent(branch)}`, {
    method: 'PATCH',
    body: { sha: newSha },
    signal,
  })
  if (!updateRef.ok) throw new StudioError(`更新分支引用失败：${updateRef.stderr}`, 'GH_FAILED')
  return { commit: newSha }
}

export async function ensurePages(gh, owner, repo, branch, signal) {
  const base = `repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pages`
  const cur = await ghApiJson(gh, base, { signal })
  if (!cur.ok) {
    const created = await ghApiJson(gh, base, {
      method: 'POST',
      body: { build_type: 'legacy', source: { branch, path: '/' } },
      signal,
    })
    if (!created.ok && !/already enabled/iu.test(created.stderr)) {
      throw new StudioError(`启用 GitHub Pages 失败：${created.stderr || created.stdout}`, 'GH_FAILED')
    }
  }
}

export async function waitForPages(gh, owner, repo, timeoutMs = DEFAULT_PAGES_TIMEOUT_MS, signal) {
  const deadline = Date.now() + timeoutMs
  const endpoint = `repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pages/builds/latest`
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new StudioError('等待 Pages 部署已取消。', 'CANCELLED')
    const res = await ghApiJson(gh, endpoint, { signal })
    const status = String(res.data?.status ?? '')
    if (status === 'built') return 'built'
    if (status === 'errored') throw new StudioError(`GitHub Pages 构建失败：${res.data?.error?.message || '未知错误'}`, 'GH_FAILED')
    await new Promise(r => setTimeout(r, DEFAULT_PAGES_POLL_MS))
  }
  return 'building'
}
