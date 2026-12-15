import { randomUUID } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ServerResponse } from 'node:http';
import { z } from 'zod';
import type { Workbench } from './workbench.js';
import { builtHtml, PLAYABLE_FRAME_CSP, preflightWechat } from './game-preflight.js';
import { loadStudioEngine } from './studio-engine-loader.js';
import { resolveStudioImageConfig, type StudioImageConfig } from './studio-image-config.js';

const kits: Record<string, string> = {
  'game-studio/starter.zip': 'wechat-minigame.zip',
  'game-studio/engine.zip': 'studio-engine.zip',
  'game-studio/collector.zip': 'collector.zip',
  'game-studio/voxel.zip': 'voxel.zip',
};

function isContained(root: string, target: string) {
  const rel = relative(root, target);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
}

async function resolveProjectGameDir(projectPath: string, gamePath?: string, mustExist = true) {
  const realRoot = await realpath(projectPath);
  const rel = gamePath?.trim() || '.';
  if (rel.includes('\0')) throw Error('项目子目录路径无效。');
  const candidate = resolve(realRoot, rel);
  if (!isContained(realRoot, candidate)) throw Error('游戏目录超出了当前已关联项目。');
  if (mustExist) {
    const info = await lstat(candidate).catch(() => null);
    if (!info || info.isSymbolicLink() || !info.isDirectory()) throw Error('指定的游戏目录不存在或为符号链接。');
    const actual = await realpath(candidate);
    if (!isContained(realRoot, actual) || actual !== candidate) throw Error('游戏目录包含链接，请使用真实子目录。');
  }
  return { realRoot, gameDir: candidate, rel: relative(realRoot, candidate).replace(/\\/g, '/') || '.' };
}

async function resolveImageDataUrl(filePath: string): Promise<string | undefined> {
  try {
    const info = await lstat(filePath);
    if (!info.isFile() || info.size > 4 * 1024 * 1024) return undefined;
    const lower = filePath.toLowerCase();
    const mime = lower.endsWith('.png') ? 'image/png'
      : lower.endsWith('.jpg') || lower.endsWith('.jpeg') ? 'image/jpeg'
      : lower.endsWith('.webp') ? 'image/webp'
      : lower.endsWith('.svg') ? 'image/svg+xml'
      : undefined;
    if (!mime) return undefined;
    const bytes = await readFile(filePath);
    return `data:${mime};base64,${bytes.toString('base64')}`;
  } catch { return undefined; }
}

async function enrichStateWithThumbnails(gameDir: string, state: any, assetsMod: any) {
  if (!state?.slots) return state;
  const slots: Record<string, unknown> = {};
  for (const [slot, info] of Object.entries<any>(state.slots)) {
    const currentPreview = info.file ? await resolveImageDataUrl(join(gameDir, info.file)) : undefined;
    const candidates = await Promise.all((info.candidates ?? []).map(async (c: any) => ({
      ...c,
      preview: await assetsMod.readCandidateImageDataUrl(gameDir, slot, c.file).catch(() => undefined),
    })));
    slots[slot] = { ...info, currentPreview, candidates };
  }
  let wechatPreview = state.wechatPreview ?? null;
  if (wechatPreview && typeof wechatPreview.expiresAt === 'string' && Date.parse(wechatPreview.expiresAt) > Date.now()) {
    const qrDataUrl = await resolveImageDataUrl(join(gameDir, '.studio', 'preview-qr.png'));
    wechatPreview = qrDataUrl ? { ...wechatPreview, qrDataUrl } : null;
  } else {
    wechatPreview = null;
  }
  return { ...state, slots, wechatPreview };
}

async function detectEnvironment(
  eng: Awaited<ReturnType<typeof loadStudioEngine>>,
  w: Workbench,
  project: import("./types.js").WorkProject,
  packageRoot: string,
  imageConfig?: StudioImageConfig,
) {
  const ghBin = eng.github.findGh();
  let ghLogin: string | null = null;
  if (ghBin) {
    try { ghLogin = await eng.github.ghLogin(ghBin); } catch { ghLogin = null; }
  }
  const cloudflared = Boolean(eng.tunnel.findCloudflared());
  const wechatCli = Boolean(eng.wechat.findWechatCli());
  const openai = Boolean(imageConfig?.openaiApiKey || process.env.OPENAI_API_KEY?.trim());
  const gemini = Boolean(imageConfig?.geminiApiKey && imageConfig?.geminiBaseUrl);
  const codex = project.assistant ? await w.host?.studioCodexAvailable?.(project.assistant).catch(() => false) ?? false : false;
  let isWorkbenchRepo = false;
  if (project.target.kind === 'local') {
    const [realProj, realPkg] = await Promise.all([
      realpath(project.target.path).catch(() => null),
      realpath(packageRoot).catch(() => null),
    ]);
    isWorkbenchRepo = Boolean(realProj && realPkg && realProj.toLowerCase() === realPkg.toLowerCase());
  }
  return { gh: Boolean(ghBin), ghLogin, cloudflared, wechatCli, openai, gemini, codex, isWorkbenchRepo };
}

// Only build-owned demos can render. Downloaded project HTML never runs under the Work origin.
export async function studioExample(path: string, root: string, res: ServerResponse) {
  const demo = /^\/hikwork\/examples\/(collector|voxel)\.html$/.exec(path)?.[1];
  if (!demo) return false;
  try {
    const content = await readFile(join(root, 'dist', `${demo}.html`));
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', PLAYABLE_FRAME_CSP);
    res.end(content);
  } catch {
    res.writeHead(404);
    res.end();
  }
  return true;
}

export async function studioPlayableFrame(w: Workbench, reqUrl: string, res: ServerResponse) {
  const url = new URL(reqUrl, 'http://localhost');
  const path = url.pathname.replace(/^\/amr-test-work(?=\/|$)/, '/hikwork');
  if (path !== '/hikwork/studio-playable') return false;
  try {
    w.requireLogin();
    const projectId = url.searchParams.get('projectId')?.trim() ?? '';
    const gamePath = url.searchParams.get('gamePath')?.trim() || undefined;
    if (!projectId || projectId.length > 200 || (gamePath && gamePath.length > 300)) {
      throw Error('试玩参数无效。');
    }
    const owner = w.s.account;
    const project = w.s.projects.find(p => p.id === projectId && !p.controller);
    if (!owner || project?.target.kind !== 'local') throw Error('请选择当前工作台已关联的本地小游戏项目。');
    const target = project.target;
    await w.validateTarget(target);
    const { gameDir } = await resolveProjectGameDir(target.path, gamePath);
    const result = await builtHtml(gameDir);
    if (owner !== w.s.account || !w.s.projects.includes(project) || target !== project.target) {
      throw Error('项目已变更，请刷新后重试。');
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', PLAYABLE_FRAME_CSP);
    res.end(result.html);
  } catch {
    res.writeHead(404);
    res.end();
  }
  return true;
}

export async function studioDownload(w: Workbench, root: string, route: string, res: ServerResponse) {
  const name = Object.hasOwn(kits, route) ? kits[route] : undefined;
  if (!name) return false;
  w.requireLogin();
  const bytes = await readFile(join(root, 'dist', name)).catch(() => {
    throw Error('工具包未构建，请先运行插件构建。');
  });
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.end(bytes);
  return true;
}

const baseSchema = z.object({ projectId: z.string().trim().min(1).max(200), gamePath: z.string().trim().max(300).optional() });

export async function studioOperation(w: Workbench, packageRoot: string, route: string, readInput: () => Promise<unknown>) {
  const known = new Set([
    'game-studio/preflight', 'game-studio/playable', 'game-studio/list', 'game-studio/state',
    'game-studio/create', 'game-studio/save-design', 'game-studio/audit', 'game-studio/build', 'game-studio/export', 'game-studio/export-wall',
    'game-studio/restore', 'game-studio/export-wechat', 'game-studio/preview-wechat', 'game-studio/upload-wechat',
    'game-studio/share', 'game-studio/publish', 'game-studio/generate-asset',
    'game-studio/apply-asset', 'game-studio/revert-asset', 'game-studio/playtest',
    'game-studio/create-todo', 'game-studio/draft-target',
  ]);
  if (!known.has(route)) return undefined;

  const raw = await readInput();
  const { projectId } = z.object({ projectId: z.string().trim().min(1).max(200) }).parse(raw);
  const owner = w.s.account;
  const project = w.s.projects.find(p => p.id === projectId && !p.controller);
  if (!owner || project?.target.kind !== 'local') throw Error('请选择当前工作台已关联的本地小游戏项目。');
  const target = project.target;
  await w.validateTarget(target);
  const ensureSameProject = () => {
    if (owner !== w.s.account || !w.s.projects.includes(project) || target !== project.target) {
      throw Error('项目已变更，请刷新后重试。');
    }
  };

  if (route === 'game-studio/preflight') {
    const v = baseSchema.strict().parse(raw);
    const { gameDir } = await resolveProjectGameDir(target.path, v.gamePath);
    const result = await preflightWechat(gameDir);
    ensureSameProject();
    return result;
  }
  if (route === 'game-studio/playable') {
    const v = baseSchema.extend({ metaOnly: z.boolean().optional() }).strict().parse(raw);
    const { gameDir } = await resolveProjectGameDir(target.path, v.gamePath);
    const result = await builtHtml(gameDir);
    ensureSameProject();
    const qs = new URLSearchParams({ projectId: v.projectId });
    if (v.gamePath) qs.set('gamePath', v.gamePath);
    const url = `./studio-playable?${qs.toString()}`;
    return v.metaOnly ? { bytes: result.bytes, url } : { ...result, url };
  }

  if (route === 'game-studio/create-todo' || route === 'game-studio/draft-target') {
    const { gamePath } = baseSchema.parse(raw);
    const { gameDir, rel } = await resolveProjectGameDir(target.path, gamePath);
    const registered = w.s.gameCenter?.games.some(g => g.projectId === project.id && g.gamePath === rel &&
      (!g.workspaceId || g.workspaceId === target.workspaceId) && (!g.absolutePath || g.absolutePath === gameDir));
    if (!registered) {
      const engine = await loadStudioEngine(packageRoot);
      await engine.project.guardProject(gameDir);
      await engine.project.loadManifest(gameDir);
    }
    ensureSameProject();
    if (route === 'game-studio/draft-target') {
      baseSchema.strict().parse(raw);
      const assistant = project.assistant;
      const issue = await w.host.checkWorkerModel?.(assistant, 'codex', AbortSignal.timeout(10_000));
      if (issue) throw Error(issue);
      if (!await w.host.studioCodexAvailable?.(assistant)) throw Error('请检查 Codex CLI 和项目模型的 Responses 接入，或先复制任务。');
      ensureSameProject();
      if (project.assistant !== assistant) throw Error('项目模型已变更，请重新打开草稿。');
      return { workspaceId: target.workspaceId, model: { provider: assistant.provider, model: assistant.model } };
    }
    const v = baseSchema.extend({
      title: z.string().trim().min(2).max(120),
      detail: z.string().trim().min(2).max(4000),
      action: z.enum(['investigate', 'test', 'change']).default('investigate'),
      acceptance: z.array(z.string().trim().min(1).max(500)).max(12).optional(),
    }).strict().parse(raw);
    return w.serial(async () => {
      ensureSameProject();
      const dup = w.s.todos.find(
        t => t.projectId === project.id && (t.gamePath ?? '.') === rel && t.title === v.title && (t.state === 'pending' || t.state === 'running'),
      );
      if (dup) {
        return { todoId: dup.id, created: false, todosCount: w.s.todos.filter(t => t.projectId === project.id).length };
      }
      const todo: import('./types.js').Todo = {
        id: randomUUID(),
        title: v.title,
        detail: v.detail,
        gamePath: rel,
        acceptance: v.acceptance,
        action: v.action,
        messageIds: [],
        chatId: `game-studio:${project.id}`,
        senderId: owner.username,
        senderName: '游戏工坊',
        state: 'pending',
        autoAdvance: false,
        createdAt: Date.now(),
        projectId: project.id,
        target: structuredClone(project.target),
      };
      w.s.todos.push(todo);
      await w.store.save();
      return { todoId: todo.id, created: true, todosCount: w.s.todos.filter(t => t.projectId === project.id).length };
    });
  }

  const eng = await loadStudioEngine(packageRoot);

  if (route === 'game-studio/list') {
    z.object({ projectId: z.string().trim().min(1).max(200) }).strict().parse(raw);
    const realRoot = await realpath(target.path);
    const imageConfig = (await w.host?.studioImageConfig?.()) ?? await resolveStudioImageConfig();
    const [scan, env] = await Promise.all([eng.operations.listGames(realRoot), detectEnvironment(eng, w, project, packageRoot, imageConfig)]);
    const games = await Promise.all((scan.games ?? []).map(async (g: any) => ({
      ...g,
      relativePath: relative(realRoot, g.project).replace(/\\/g, '/') || '.',
      coverPreview: g.cover ? await resolveImageDataUrl(g.cover) : undefined,
    })));
    ensureSameProject();
    return { root: realRoot, games, partial: Boolean(scan.partial), env };
  }

  if (route === 'game-studio/create') {
    const v = z.object({
      projectId: z.string().trim().min(1).max(200),
      gamePath: z.string().trim().min(1).max(200),
      title: z.string().trim().min(1).max(120),
      template: z.enum(['collector', 'voxel']).default('collector'),
      orientation: z.enum(['portrait', 'landscape']).default('portrait'),
    }).strict().parse(raw);
    const [realProj, realPkg] = await Promise.all([
      realpath(target.path).catch(() => null),
      realpath(packageRoot).catch(() => null),
    ]);
    if (realProj && realPkg && realProj.toLowerCase() === realPkg.toLowerCase()) {
      throw Error('请勿把 dsh-work 工作台插件仓库本身当作小游戏工程目录；请切换到独立的游戏工作区（如 weixin-game）再新建小游戏。');
    }
    const { gameDir, rel } = await resolveProjectGameDir(target.path, v.gamePath, false);
    const created = await eng.operations.create(gameDir, { template: v.template, title: v.title, orientation: v.orientation });
    const built = await eng.operations.buildProject(gameDir, '初始化工程');
    const state = await enrichStateWithThumbnails(gameDir, await eng.operations.readState(gameDir), eng.assets);
    ensureSameProject();
    await w.gameCenter?.recordStudioEvent({
      projectId: project.id, projectPath: target.path, gameDir, kind: 'created',
      title: v.title, template: v.template, orientation: v.orientation, source: 'studio',
    });
    return { ...created, relativePath: rel, build: built, state };
  }

  if (route === 'game-studio/export-wall') {
    const v = z.object({
      projectId: z.string().trim().min(1).max(200),
      projects: z.array(z.string().trim().min(1).max(200)).optional(),
      lang: z.enum(['zh', 'en']).optional(),
      name: z.string().trim().min(1).max(80).optional(),
    }).strict().parse(raw);
    const realRoot = await realpath(target.path);
    const wall = await eng.operations.exportWall({ root: realRoot, projects: v.projects, lang: v.lang, name: v.name });
    const html = await readFile(wall.file, 'utf8');
    ensureSameProject();
    return { ...wall, html };
  }

  if (route === 'game-studio/publish') {
    const v = z.object({
      projectId: z.string().trim().min(1).max(200),
      gamePath: z.string().trim().max(300).optional(),
      wall: z.boolean().optional(),
      projects: z.array(z.string().trim().min(1).max(200)).optional(),
      remove: z.boolean().optional(),
      lang: z.enum(['zh', 'en']).optional(),
      githubRepo: z.string().trim().min(1).max(100).optional(),
    }).strict().parse(raw);
    const realRoot = await realpath(target.path);
    let gameDir: string | undefined;
    if (!v.wall) {
      ({ gameDir } = await resolveProjectGameDir(target.path, v.gamePath));
      await eng.project.guardProject(gameDir);
    }
    const published = await eng.operations.publishProjectToPages({
      cwd: realRoot,
      dir: gameDir,
      wall: Boolean(v.wall),
      projects: v.projects,
      remove: Boolean(v.remove),
      lang: v.lang,
      githubRepo: v.githubRepo,
    });
    const state = gameDir ? await enrichStateWithThumbnails(gameDir, await eng.operations.readState(gameDir), eng.assets) : undefined;
    ensureSameProject();
    if (gameDir && !v.remove) {
      await w.gameCenter?.recordStudioEvent({
        projectId: project.id, projectPath: target.path, gameDir, kind: 'release',
        githubPagesUrl: published.siteUrl || published.url, githubRepo: published.repo, source: 'studio',
      });
    }
    return { ...published, ...(state ? { state } : {}) };
  }

  // Remaining operations operate on a specific studio game directory inside the bound local project.
  const { gamePath } = z.object({ gamePath: z.string().trim().max(300).optional() }).parse(raw);
  const { gameDir, rel } = await resolveProjectGameDir(target.path, gamePath);
  await eng.project.guardProject(gameDir);
  await eng.project.loadManifest(gameDir);

  if (route === 'game-studio/state') {
    baseSchema.strict().parse(raw);
    const state = await enrichStateWithThumbnails(gameDir, await eng.operations.readState(gameDir), eng.assets);
    ensureSameProject();
    return { ...state, relativePath: rel };
  }
  if (route === 'game-studio/save-design') {
    const v = baseSchema.extend({
      confirmed: z.boolean().optional(),
      confirmedBy: z.string().trim().max(40).optional(),
      coreLoop: z.string().trim().max(600).optional(),
      touchControls: z.string().trim().max(600).optional(),
      artStyle: z.string().trim().max(600).optional(),
      juiceAndAudio: z.string().trim().max(600).optional(),
      sessionAndGoal: z.string().trim().max(600).optional(),
      referenceNotes: z.string().trim().max(1000).optional(),
    }).strict().parse(raw);
    const saved = await eng.operations.saveProjectDesign(gameDir, v);
    const state = await enrichStateWithThumbnails(gameDir, saved.state, eng.assets);
    const brief = eng.operations.formatDesignBrief(saved.design);
    ensureSameProject();
    await w.gameCenter?.recordStudioEvent({
      projectId: project.id,
      projectPath: target.path,
      gameDir,
      kind: 'note',
      title: saved.design.confirmed ? '确认游戏立项与需求规格' : '保存立项设计草案',
      detail: brief ? brief.slice(0, 160) : undefined,
      designBrief: brief || undefined,
      source: 'studio',
    });
    return { design: saved.design, state, relativePath: rel };
  }
  if (route === 'game-studio/audit') {
    baseSchema.strict().parse(raw);
    const audited = await eng.operations.auditProjectQuality(gameDir);
    const state = await enrichStateWithThumbnails(gameDir, audited.state, eng.assets);
    ensureSameProject();
    return { quality: audited.quality, design: audited.design, state, relativePath: rel };
  }
  if (route === 'game-studio/build') {
    const v = baseSchema.extend({ note: z.string().trim().max(120).optional() }).strict().parse(raw);
    const build = await eng.operations.buildProject(gameDir, v.note || '工作台构建');
    const state = await enrichStateWithThumbnails(gameDir, await eng.operations.readState(gameDir), eng.assets);
    ensureSameProject();
    await w.gameCenter?.recordStudioEvent({
      projectId: project.id, projectPath: target.path, gameDir, kind: 'build',
      detail: v.note || '工作台构建', source: 'studio',
    });
    return { build, state, relativePath: rel };
  }
  if (route === 'game-studio/export') {
    const v = baseSchema.extend({ name: z.string().trim().max(80).optional() }).strict().parse(raw);
    const exported = await eng.operations.exportProjectHtml(gameDir, v.name);
    const html = await readFile(exported.file, 'utf8');
    ensureSameProject();
    return { ...exported, html };
  }
  if (route === 'game-studio/restore') {
    const v = baseSchema.extend({ version: z.number().int().min(1) }).strict().parse(raw);
    const restored = await eng.operations.restoreProjectVersion(gameDir, v.version);
    const state = await enrichStateWithThumbnails(gameDir, await eng.operations.readState(gameDir), eng.assets);
    ensureSameProject();
    await w.gameCenter?.recordStudioEvent({
      projectId: project.id, projectPath: target.path, gameDir, kind: 'build',
      title: `恢复版本 v${v.version}`, detail: restored.note, source: 'studio',
    });
    return { ...restored, state };
  }
  if (route === 'game-studio/export-wechat') {
    const v = baseSchema.extend({ appid: z.string().trim().max(32).optional() }).strict().parse(raw);
    const exported = await eng.operations.exportWechat(gameDir, { ...(v.appid ? { appid: v.appid } : {}) });
    const [rawState, preflight] = await Promise.all([
      eng.operations.readState(gameDir),
      preflightWechat(gameDir).catch(() => undefined),
    ]);
    const state = await enrichStateWithThumbnails(gameDir, rawState, eng.assets);
    ensureSameProject();
    await w.gameCenter?.recordStudioEvent({
      projectId: project.id, projectPath: target.path, gameDir, kind: 'wx-export',
      appid: exported.appid, detail: `包体 ${exported.packageBytes} 字节`, source: 'studio',
    });
    return { ...exported, ...(preflight ? { preflight } : {}), state };
  }
  if (route === 'game-studio/preview-wechat') {
    const v = baseSchema.extend({
      appid: z.string().trim().max(32).optional(),
    }).strict().parse(raw);
    const preview = await eng.operations.previewProjectWechat(gameDir, {
      ...(v.appid ? { appid: v.appid } : {}),
    });
    const [rawState, preflight] = await Promise.all([
      eng.operations.readState(gameDir),
      preflightWechat(gameDir).catch(() => undefined),
    ]);
    const state = await enrichStateWithThumbnails(gameDir, rawState, eng.assets);
    ensureSameProject();
    await w.gameCenter?.recordStudioEvent({
      projectId: project.id, projectPath: target.path, gameDir, kind: 'wx-export',
      title: '生成微信真机预览二维码',
      appid: preview.appid,
      detail: `包体 ${preview.packageBytes} 字节 · 二维码已就绪`,
      source: 'wechat-cli',
    });
    return { ...preview, ...(preflight ? { preflight } : {}), state };
  }
  if (route === 'game-studio/upload-wechat') {
    const v = baseSchema.extend({
      version: z.string().trim().min(1).max(40),
      desc: z.string().trim().max(200).optional(),
      appid: z.string().trim().max(32).optional(),
      confirmToken: z.string().trim().max(200).optional(),
    }).strict().parse(raw);
    const uploaded = await eng.operations.uploadWechat(gameDir, {
      version: v.version,
      desc: v.desc,
      appid: v.appid,
      confirmToken: v.confirmToken,
    });
    ensureSameProject();
    await w.gameCenter?.recordStudioEvent({
      projectId: project.id, projectPath: target.path, gameDir, kind: 'wx-upload',
      version: v.version, desc: v.desc, appid: uploaded.appid,
      uploadStatus: uploaded.status === 'uploaded' ? 'uploaded' : 'confirmation_required',
      detail: uploaded.desc, source: 'wechat-cli',
    });
    return uploaded;
  }
  if (route === 'game-studio/share') {
    const v = baseSchema.extend({
      action: z.enum(['start', 'stop']).default('start'),
      minutes: z.number().int().min(1).max(240).optional(),
      scope: z.enum(['lan', 'public']).optional(),
    }).strict().parse(raw);
    const result = v.action === 'stop'
      ? await eng.operations.stopProjectShare(gameDir)
      : await eng.operations.shareProjectGame(gameDir, v.minutes ?? 30, v.scope ?? 'lan');
    const state = await enrichStateWithThumbnails(gameDir, await eng.operations.readState(gameDir), eng.assets);
    ensureSameProject();
    return { share: v.action === 'stop' ? null : result, state };
  }
  if (route === 'game-studio/generate-asset') {
    const v = baseSchema.extend({
      slot: z.string().trim().min(1).max(40),
      prompt: z.string().trim().min(1).max(1000),
      count: z.number().int().min(1).max(4).optional(),
      quality: z.enum(['low', 'medium', 'high']).optional(),
      provider: z.enum(['auto', 'openai', 'gemini', 'codex']).optional(),
      reference: z.string().trim().max(300).optional(),
    }).strict().parse(raw);
    const imageConfig = (await w.host?.studioImageConfig?.()) ?? await resolveStudioImageConfig();
    const generated = await eng.operations.generateSlotAsset({
      dir: gameDir,
      slot: v.slot,
      prompt: v.prompt,
      count: v.count ?? 2,
      quality: v.quality ?? 'medium',
      provider: v.provider ?? 'auto',
      referencePath: v.reference,
      openaiApiKey: imageConfig.openaiApiKey,
      openaiBaseUrl: imageConfig.openaiBaseUrl,
      geminiApiKey: imageConfig.geminiApiKey,
      geminiBaseUrl: imageConfig.geminiBaseUrl,
      geminiHeaders: imageConfig.geminiHeaders,
      geminiModel: imageConfig.geminiModel,
      codexGenerate: w.host?.generateStudioAsset && project.assistant ? (input: import("./codex-studio-generation.js").StudioCodexInput) => {
        ensureSameProject();
        return w.host.generateStudioAsset!(project.assistant, input);
      } : undefined,
    });
    const state = await enrichStateWithThumbnails(gameDir, await eng.operations.readState(gameDir), eng.assets);
    ensureSameProject();
    return { ...generated, state };
  }
  if (route === 'game-studio/apply-asset') {
    const v = baseSchema.extend({
      slot: z.string().trim().min(1).max(40),
      candidate: z.string().trim().min(1).max(64),
    }).strict().parse(raw);
    const applied = await eng.operations.applyCandidate(gameDir, v.slot, v.candidate);
    const state = await enrichStateWithThumbnails(gameDir, await eng.operations.readState(gameDir), eng.assets);
    ensureSameProject();
    await w.gameCenter?.recordStudioEvent({
      projectId: project.id, projectPath: target.path, gameDir, kind: 'asset',
      title: `应用素材槽位 ${v.slot}`, source: 'studio',
    });
    return { ...applied, state };
  }
  if (route === 'game-studio/revert-asset') {
    const v = baseSchema.extend({ slot: z.string().trim().min(1).max(40) }).strict().parse(raw);
    const reverted = await eng.operations.revertSlot(gameDir, v.slot);
    const state = await enrichStateWithThumbnails(gameDir, await eng.operations.readState(gameDir), eng.assets);
    ensureSameProject();
    await w.gameCenter?.recordStudioEvent({
      projectId: project.id, projectPath: target.path, gameDir, kind: 'asset',
      title: `退回素材槽位 ${v.slot}`, source: 'studio',
    });
    return { ...reverted, state };
  }
  if (route === 'game-studio/playtest') {
    const v = baseSchema.extend({
      seconds: z.number().int().min(1).max(60).optional(),
      platform: z.enum(['web', 'wechat']).optional(),
    }).strict().parse(raw);
    const report = await eng.operations.playtest(gameDir, { platform: v.platform ?? 'wechat', seconds: v.seconds ?? 8 });
    const passed = typeof report.passed === 'boolean'
      ? report.passed
      : (!report.errors.length && !report.requests.length && report.phases.some((p: any) => p.phase === 'playing'));
    const resolveShotPath = (key: string): string | undefined => {
      if (Array.isArray(report.shots)) {
        return report.shots.find((s: any) => s?.name === key)?.file;
      }
      return report.shots?.[key];
    };
    const shots: Record<string, string> = {};
    for (const key of ['title', 'mid', 'end']) {
      const shotFile = resolveShotPath(key);
      if (shotFile) {
        const url = await resolveImageDataUrl(shotFile);
        if (url) shots[key] = url;
      }
    }
    const state = await enrichStateWithThumbnails(gameDir, await eng.operations.readState(gameDir), eng.assets);
    ensureSameProject();
    const q = report.quality ?? state?.quality;
    const qualityTag = q ? ` · 品质 ${q.grade} (${q.score}分)` : '';
    await w.gameCenter?.recordStudioEvent({
      projectId: project.id, projectPath: target.path, gameDir, kind: 'playtest',
      playtestPassed: passed, playtestFpsAvg: report.fps?.avg,
      detail: passed ? `${v.platform ?? 'wechat'} 试玩通过${qualityTag}` : (report.errors?.[0] || '试玩发现异常'),
      source: 'studio',
    });
    return { ...report, passed, shotPreviews: shots, state };
  }
  return undefined;
}
