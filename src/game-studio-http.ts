import { lstat, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ServerResponse } from 'node:http';
import { z } from 'zod';
import type { Workbench } from './workbench.js';
import { builtHtml, preflightWechat } from './game-preflight.js';
import { loadStudioEngine } from './studio-engine-loader.js';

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
  return { ...state, slots };
}

async function detectEnvironment(eng: Awaited<ReturnType<typeof loadStudioEngine>>, w: Workbench, project: import("./types.js").WorkProject) {
  const ghBin = eng.github.findGh();
  let ghLogin: string | null = null;
  if (ghBin) {
    try { ghLogin = await eng.github.ghLogin(ghBin); } catch { ghLogin = null; }
  }
  const cloudflared = Boolean(eng.tunnel.findCloudflared());
  const wechatCli = Boolean(eng.wechat.findWechatCli());
  const openai = Boolean(process.env.OPENAI_API_KEY?.trim());
  const codex = await w.host.studioCodexAvailable?.(project.assistant).catch(() => false) ?? false;
  return { gh: Boolean(ghBin), ghLogin, cloudflared, wechatCli, openai, codex };
}

// Only build-owned demos can render. Downloaded project HTML never runs under the Work origin.
export async function studioExample(path: string, root: string, res: ServerResponse) {
  const demo = /^\/hikwork\/examples\/(collector|voxel)\.html$/.exec(path)?.[1];
  if (!demo) return false;
  try {
    const content = await readFile(join(root, 'dist', `${demo}.html`));
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader(
      'Content-Security-Policy',
      "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'",
    );
    res.end(content);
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
    'game-studio/create', 'game-studio/build', 'game-studio/export', 'game-studio/export-wall',
    'game-studio/restore', 'game-studio/export-wechat', 'game-studio/upload-wechat',
    'game-studio/share', 'game-studio/publish', 'game-studio/generate-asset',
    'game-studio/apply-asset', 'game-studio/revert-asset', 'game-studio/playtest',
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
    const v = baseSchema.strict().parse(raw);
    const { gameDir } = await resolveProjectGameDir(target.path, v.gamePath);
    const result = await builtHtml(gameDir);
    ensureSameProject();
    return result;
  }

  const eng = await loadStudioEngine(packageRoot);

  if (route === 'game-studio/list') {
    z.object({ projectId: z.string().trim().min(1).max(200) }).strict().parse(raw);
    const realRoot = await realpath(target.path);
    const [scan, env] = await Promise.all([eng.operations.listGames(realRoot), detectEnvironment(eng, w, project)]);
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
    const state = await enrichStateWithThumbnails(gameDir, await eng.operations.readState(gameDir), eng.assets);
    ensureSameProject();
    await w.gameCenter?.recordStudioEvent({
      projectId: project.id, projectPath: target.path, gameDir, kind: 'wx-export',
      appid: exported.appid, detail: `包体 ${exported.packageBytes} 字节`, source: 'studio',
    });
    return { ...exported, state };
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
      provider: z.enum(['auto', 'openai', 'codex']).optional(),
      reference: z.string().trim().max(300).optional(),
    }).strict().parse(raw);
    const generated = await eng.operations.generateSlotAsset({
      dir: gameDir,
      slot: v.slot,
      prompt: v.prompt,
      count: v.count ?? 2,
      quality: v.quality ?? 'medium',
      provider: v.provider ?? 'auto',
      referencePath: v.reference,
      openaiApiKey: process.env.OPENAI_API_KEY,
      openaiBaseUrl: process.env.OPENAI_BASE_URL,
      codexGenerate: w.host.generateStudioAsset ? (input: import("./codex-studio-generation.js").StudioCodexInput) => {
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
    const passed = !report.errors.length && !report.requests.length && report.phases.some((p: any) => p.phase === 'playing');
    const shots: Record<string, string> = {};
    for (const key of ['title', 'mid', 'end']) {
      if (report.shots?.[key]) {
        const url = await resolveImageDataUrl(report.shots[key]);
        if (url) shots[key] = url;
      }
    }
    ensureSameProject();
    await w.gameCenter?.recordStudioEvent({
      projectId: project.id, projectPath: target.path, gameDir, kind: 'playtest',
      playtestPassed: passed, playtestFpsAvg: report.fps?.avg,
      detail: passed ? `${v.platform ?? 'wechat'} 试玩通过` : (report.errors?.[0] || '试玩发现异常'),
      source: 'studio',
    });
    return { ...report, passed, shotPreviews: shots };
  }
  return undefined;
}
