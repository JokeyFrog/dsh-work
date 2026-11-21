// Host-agnostic Studio Engine operations shared by CLI, DSH Work HTTP API, and Agent Tools.
import { copyFile, mkdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { applyCandidate, readState, revertSlot, withProjectLock, writeState } from './assets.mjs'
import { buildProject } from './build.mjs'
import { generateCodexBatch, generateOpenaiBatch, prepareGeneration } from './generation.mjs'
import {
  createRepo, DEFAULT_GITHUB_REPO, DEFAULT_PAGES_TIMEOUT_MS, emptyRepoManifest,
  ensurePages, GAMES_FEED_FILE, ghLogin, guessDirectoryLang, loadRepoManifest,
  pickGameSlug, projectSourceId, publishFiles, renderDirectoryPage, renderGamesFeed,
  REPO_MARKER_FILE, repoExists, requireGh, siteBaseUrl, waitForPages,
} from './github.mjs'
import { playtest } from './playtest.mjs'
import { create, loadManifest, paths, statOptional } from './project.mjs'
import { CODEX_EFFORTS, resolveCodex } from './providers/codex.mjs'
import { OPENAI_DEFAULT_MODEL } from './providers/openai.mjs'
import { loadReference } from './reference.mjs'
import { startShare, stopShare } from './share.mjs'
import { resolveInside, sha256, StudioError, writeJson } from './util.mjs'
import { listVersions, restoreFiles } from './versions.mjs'
import { describeProject, exportWall, isPlainFile, listGames, readCoverAsset, renderOnlineWallPage } from './wall.mjs'
import { exportWechat, uploadWechat } from './wechat.mjs'

export {
  applyCandidate,
  buildProject,
  create,
  describeProject,
  exportWall,
  exportWechat,
  listGames,
  listVersions,
  playtest,
  readState,
  revertSlot,
  uploadWechat,
}

export async function restoreProjectVersion(dir, version) {
  return withProjectLock(dir, async () => {
    const existing = await listVersions(dir)
    if (!existing.some(v => v.number === Number(version))) {
      throw new StudioError(`找不到版本 ${version}。`, 'NO_VERSION')
    }
    await buildProject(dir, '恢复前自动保存')
    const restored = await restoreFiles(dir, Number(version))
    const build = await buildProject(dir, `恢复版本 ${restored.number}`)
    return { restored: restored.number, note: restored.note, buildId: build.buildId }
  })
}

export async function shareProjectGame(dir, minutes = 30, scope = 'lan', options = {}) {
  const info = await startShare(dir, minutes, {
    scope,
    cloudflaredPath: options.cloudflaredPath,
    tunnelTimeoutMs: options.tunnelTimeoutMs,
    signal: options.signal,
    onStopped: () => { void writeState(dir).catch(() => undefined) },
  })
  await writeState(dir)
  return info
}

export async function stopProjectShare(dir) {
  const stopped = stopShare(dir)
  await writeState(dir)
  return { stopped }
}

export async function exportProjectHtml(dir, fileName) {
  const manifest = await loadManifest(dir)
  const build = await buildProject(dir, 'Exported')
  const slug = String(fileName ?? manifest.title)
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/gu, '')
    .toLowerCase() || 'game'
  const target = join(paths.exportDir(dir), `${slug}.html`)
  await mkdir(paths.exportDir(dir), { recursive: true })
  await copyFile(build.artifact, target)
  return { file: target, bytes: (await stat(target)).size, buildId: build.buildId }
}

export async function publishProjectToPages(opts) {
  const {
    cwd,
    dir,
    wall = false,
    projects,
    remove = false,
    lang,
    ghPath,
    githubRepo,
    pagesTimeoutMs = DEFAULT_PAGES_TIMEOUT_MS,
    onApprove,
    signal,
  } = opts
  const gh = requireGh(ghPath)
  const owner = await ghLogin(gh, signal)
  const repo = String(githubRepo ?? DEFAULT_GITHUB_REPO).trim() || DEFAULT_GITHUB_REPO

  let titleEn = 'Game wall'
  let titleZh = '游戏墙'
  let artifactBytes
  let buildId = ''
  let singleProjectInfo
  let singleCoverAsset
  const wallBuiltGames = []

  if (wall) {
    if (!remove) {
      const scan = await listGames(cwd, signal)
      const byPath = new Map(scan.games.map(g => [g.project, g]))
      const chosen = projects?.length
        ? projects.map(p => byPath.get(resolveInside(cwd, p))).filter(Boolean)
        : scan.games
      for (const game of chosen) {
        const artifact = paths.artifact(game.project)
        if (!(await isPlainFile(artifact))) continue
        const bytes = await readFile(artifact)
        wallBuiltGames.push({
          game,
          artifactBytes: bytes,
          buildId: sha256(bytes).slice(0, 12),
          source: projectSourceId(game.project),
        })
      }
      if (!wallBuiltGames.length) {
        throw new StudioError('没有可发布的已构建游戏，请先 build 游戏工程。', 'NOTHING_TO_EXPORT')
      }
    }
  } else {
    if (!dir) throw new StudioError('发布单款游戏必须指定游戏目录。', 'BAD_PATH')
    const manifest = await loadManifest(dir)
    titleEn = manifest.title
    titleZh = manifest.title
    if (!remove) {
      const artifact = paths.artifact(dir)
      if (!(await isPlainFile(artifact))) throw new StudioError('请先构建游戏（build）再发布到 GitHub Pages。', 'NO_BUILD')
      artifactBytes = await readFile(artifact)
      buildId = sha256(artifactBytes).slice(0, 12)
      singleProjectInfo = await describeProject(dir)
      singleCoverAsset = await readCoverAsset(singleProjectInfo.cover)
    }
  }

  const { exists, branch: existingBranch } = await repoExists(gh, owner, repo, signal)
  let branch = existingBranch
  let repoManifest = exists ? await loadRepoManifest(gh, owner, repo, signal) : emptyRepoManifest()

  if (onApprove) {
    const actionZh = remove ? `从 GitHub Pages 仓库 ${owner}/${repo} 下架「${titleZh}」` : `将「${titleZh}」公开发布到 GitHub Pages 仓库 ${owner}/${repo}`
    const actionEn = remove ? `Unpublish "${titleEn}" from ${owner}/${repo}` : `Publish "${titleEn}" publicly to ${owner}/${repo}`
    await onApprove({
      en: `${actionEn}${!exists ? ` (will create public repo ${owner}/${repo})` : ''}.`,
      zh: `${actionZh}${!exists ? `（将新建公开仓库 ${owner}/${repo}）` : ''}。`,
    })
  }

  if (!exists) {
    if (remove) {
      if (!wall && dir) await rm(paths.published(dir), { force: true }).catch(() => undefined)
      throw new StudioError(`仓库 ${owner}/${repo} 不存在，无需下架。`, 'NOT_PUBLISHED')
    }
    const created = await createRepo(gh, repo, signal)
    branch = created.defaultBranch
    repoManifest = emptyRepoManifest()
  }

  const now = new Date().toISOString()
  let slug
  let commit

  if (wall) {
    slug = 'wall'
    if (remove) {
      if (!repoManifest.wall) throw new StudioError(`游戏墙尚未发布在 ${owner}/${repo}。`, 'NOT_PUBLISHED')
      repoManifest.wall = null
      const pageLang = guessDirectoryLang(repoManifest, lang)
      const indexHtml = renderDirectoryPage(repoManifest, owner, repo, pageLang)
      const gamesFeed = renderGamesFeed(repoManifest, owner, repo, pageLang)
      ;({ commit } = await publishFiles({
        gh, owner, repo, branch,
        files: [
          { path: '.nojekyll', content: Buffer.alloc(0) },
          { path: REPO_MARKER_FILE, content: Buffer.from(`${JSON.stringify(repoManifest, undefined, 2)}\n`, 'utf8') },
          { path: GAMES_FEED_FILE, content: Buffer.from(`${JSON.stringify(gamesFeed, undefined, 2)}\n`, 'utf8') },
          { path: 'index.html', content: Buffer.from(indexHtml, 'utf8') },
        ],
        remove: ['wall'],
        message: 'Remove game wall',
        signal,
      }))
    } else {
      const gameFiles = []
      const removePrefixes = []
      for (const item of wallBuiltGames) {
        const itemSlug = pickGameSlug(repoManifest, item.game.title, item.source)
        const existing = repoManifest.games[itemSlug]
        const needsUpload = !existing || existing.buildId !== item.buildId
        const coverAsset = needsUpload || !existing?.cover ? await readCoverAsset(item.game.cover) : undefined
        const coverPath = coverAsset ? `${itemSlug}/cover.${coverAsset.ext}` : (existing?.cover ?? null)
        if (needsUpload) {
          gameFiles.push({ path: `${itemSlug}/index.html`, content: item.artifactBytes })
          if (coverAsset) gameFiles.push({ path: `${itemSlug}/cover.${coverAsset.ext}`, content: coverAsset.bytes })
          if (existing) removePrefixes.push(itemSlug)
        } else if (coverAsset && !existing?.cover) {
          gameFiles.push({ path: `${itemSlug}/cover.${coverAsset.ext}`, content: coverAsset.bytes })
        }
        repoManifest.games[itemSlug] = {
          title: item.game.title,
          source: item.source,
          publishedAt: needsUpload ? now : (existing?.publishedAt ?? now),
          buildId: item.buildId,
          ...(item.game.dimension ? { dimension: item.game.dimension } : {}),
          orientation: item.game.orientation,
          cover: coverPath,
        }
      }
      repoManifest.wall = { publishedAt: now, games: Object.keys(repoManifest.games).length }
      const pageLang = guessDirectoryLang(repoManifest, lang)
      const indexHtml = renderDirectoryPage(repoManifest, owner, repo, pageLang)
      const gamesFeed = renderGamesFeed(repoManifest, owner, repo, pageLang)
      const wallHtml = renderOnlineWallPage(pageLang)
      ;({ commit } = await publishFiles({
        gh, owner, repo, branch, retryInitialRef: !exists,
        files: [
          { path: '.nojekyll', content: Buffer.alloc(0) },
          { path: REPO_MARKER_FILE, content: Buffer.from(`${JSON.stringify(repoManifest, undefined, 2)}\n`, 'utf8') },
          { path: GAMES_FEED_FILE, content: Buffer.from(`${JSON.stringify(gamesFeed, undefined, 2)}\n`, 'utf8') },
          { path: 'index.html', content: Buffer.from(indexHtml, 'utf8') },
          { path: 'wall/index.html', content: Buffer.from(wallHtml, 'utf8') },
          ...gameFiles,
        ],
        ...(removePrefixes.length > 0 ? { remove: removePrefixes } : {}),
        message: 'Publish game wall',
        signal,
      }))
    }
  } else {
    const source = projectSourceId(dir)
    if (remove) {
      const matched = Object.entries(repoManifest.games).find(([, g]) => g.source === source)?.[0]
      if (!matched) {
        await rm(paths.published(dir), { force: true }).catch(() => undefined)
        throw new StudioError(`该游戏尚未发布在 ${owner}/${repo}。`, 'NOT_PUBLISHED')
      }
      slug = matched
      delete repoManifest.games[slug]
      if (repoManifest.wall) {
        repoManifest.wall = { ...repoManifest.wall, games: Object.keys(repoManifest.games).length }
      }
      const pageLang = guessDirectoryLang(repoManifest, lang)
      const indexHtml = renderDirectoryPage(repoManifest, owner, repo, pageLang)
      const gamesFeed = renderGamesFeed(repoManifest, owner, repo, pageLang)
      ;({ commit } = await publishFiles({
        gh, owner, repo, branch,
        files: [
          { path: '.nojekyll', content: Buffer.alloc(0) },
          { path: REPO_MARKER_FILE, content: Buffer.from(`${JSON.stringify(repoManifest, undefined, 2)}\n`, 'utf8') },
          { path: GAMES_FEED_FILE, content: Buffer.from(`${JSON.stringify(gamesFeed, undefined, 2)}\n`, 'utf8') },
          { path: 'index.html', content: Buffer.from(indexHtml, 'utf8') },
        ],
        remove: [slug],
        message: `Unpublish ${slug}`,
        signal,
      }))
      await rm(paths.published(dir), { force: true }).catch(() => undefined)
      await writeState(dir)
      const siteUrl = siteBaseUrl(owner, repo)
      return { removed: true, repo: `${owner}/${repo}`, slug, url: `${siteUrl}${slug}/`, siteUrl, commit }
    }

    slug = pickGameSlug(repoManifest, singleProjectInfo.title, source)
    const existing = repoManifest.games[slug]
    const coverPath = singleCoverAsset ? `${slug}/cover.${singleCoverAsset.ext}` : null
    repoManifest.games[slug] = {
      title: singleProjectInfo.title,
      source,
      publishedAt: now,
      buildId,
      ...(singleProjectInfo.dimension ? { dimension: singleProjectInfo.dimension } : {}),
      orientation: singleProjectInfo.orientation,
      cover: coverPath,
    }
    if (repoManifest.wall) {
      repoManifest.wall = { ...repoManifest.wall, games: Object.keys(repoManifest.games).length }
    }
    const pageLang = guessDirectoryLang(repoManifest, lang)
    const indexHtml = renderDirectoryPage(repoManifest, owner, repo, pageLang)
    const gamesFeed = renderGamesFeed(repoManifest, owner, repo, pageLang)
    const files = [
      { path: '.nojekyll', content: Buffer.alloc(0) },
      { path: REPO_MARKER_FILE, content: Buffer.from(`${JSON.stringify(repoManifest, undefined, 2)}\n`, 'utf8') },
      { path: GAMES_FEED_FILE, content: Buffer.from(`${JSON.stringify(gamesFeed, undefined, 2)}\n`, 'utf8') },
      { path: 'index.html', content: Buffer.from(indexHtml, 'utf8') },
      { path: `${slug}/index.html`, content: artifactBytes },
      ...(singleCoverAsset ? [{ path: coverPath, content: singleCoverAsset.bytes }] : []),
    ]
    ;({ commit } = await publishFiles({
      gh, owner, repo, branch, retryInitialRef: !exists,
      files,
      ...(existing ? { remove: [slug] } : {}),
      message: `Publish ${singleProjectInfo.title}`,
      signal,
    }))
  }

  await ensurePages(gh, owner, repo, branch, signal)
  const status = await waitForPages(gh, owner, repo, pagesTimeoutMs, signal)
  const siteUrl = siteBaseUrl(owner, repo)
  const url = wall ? (remove ? siteUrl : `${siteUrl}wall/`) : `${siteUrl}${slug}/`
  const record = { url, siteUrl, repo: `${owner}/${repo}`, slug, publishedAt: now, buildId: buildId || undefined, status, commit }
  if (!wall && dir && !remove) {
    await writeJson(paths.published(dir), record)
    await writeState(dir)
  }
  return record
}

export async function generateSlotAsset(opts) {
  const {
    dir, slot, prompt, count = 2, quality = 'medium', provider: requestedProvider,
    referencePath, attachments, openaiApiKey, openaiBaseUrl, openaiModel = OPENAI_DEFAULT_MODEL,
    codexPath, codexModel, codexEffort = 'low', codexTimeoutMinutes = 15, signal,
  } = opts
  const clampedCount = Math.min(4, Math.max(1, Math.round(Number(count) || 2)))
  if (!['low', 'medium', 'high'].includes(quality)) throw new StudioError('生图质量仅支持 low、medium、high。', 'BAD_ARG')
  const reference = await loadReference(dir, referencePath, attachments)
  const generation = await prepareGeneration(dir, slot, prompt, reference)

  let chosen = requestedProvider && requestedProvider !== 'auto' ? requestedProvider : undefined
  if (!chosen) {
    if (openaiApiKey) chosen = 'openai'
    else {
      try { await resolveCodex(codexPath); chosen = 'codex' }
      catch { throw new StudioError('未配置生图服务：请在环境变量/DSH 凭据设置 OPENAI_API_KEY，或安装并登录 Codex CLI。', 'NO_PROVIDER') }
    }
  }
  if (chosen === 'openai') {
    if (!openaiApiKey) throw new StudioError('未找到 OpenAI API Key（OPENAI_API_KEY）。', 'NO_KEY')
    const candidates = await generateOpenaiBatch({
      dir, generation, count: clampedCount, quality, model: openaiModel,
      apiKey: openaiApiKey, baseUrl: openaiBaseUrl, reference, signal,
    })
    return { provider: 'openai', model: openaiModel, slot, candidates }
  }
  if (chosen === 'codex') {
    if (!CODEX_EFFORTS.includes(codexEffort)) throw new StudioError('codexEffort 无效。', 'BAD_CONFIG')
    const command = await resolveCodex(codexPath)
    const candidates = await generateCodexBatch({
      dir, generation, count: clampedCount,
      batch: { command, effort: codexEffort, model: codexModel, timeoutMs: Math.max(1, codexTimeoutMinutes) * 60_000 },
      reference, signal,
    })
    return { provider: 'codex', model: codexModel ?? 'codex', slot, candidates }
  }
  throw new StudioError(`不支持的生图提供方：${chosen}`, 'BAD_PROVIDER')
}
