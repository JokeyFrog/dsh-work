import { randomUUID } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { ServerResponse } from "node:http";
import { z } from "zod";
import { builtHtml } from "./game-preflight.js";
import { loadStudioEngine } from "./studio-engine-loader.js";
import type { Workbench } from "./workbench.js";

const stageSchema = z.enum(["ideation", "design", "developing", "testing", "review", "released", "iterating", "archived"]);
const auditStatusSchema = z.enum(["none", "pending", "approved", "rejected", "withdrawn", "delayed"]);
const qaSchema = z.object({
  iosTested: z.boolean().optional(),
  androidTested: z.boolean().optional(),
  coldStartOk: z.boolean().optional(),
  capsuleSafeOk: z.boolean().optional(),
  notes: z.string().trim().max(500).optional(),
}).strict();
const complianceSchema = z.object({
  icpNumber: z.string().trim().max(80).optional(),
  privacyChecked: z.boolean().optional(),
  ageRating: z.enum(["none", "8+", "12+", "16+"]).optional(),
  copyrightChecked: z.boolean().optional(),
  monetization: z.enum(["free", "ads", "iap"]).optional(),
  antiAddictionChecked: z.boolean().optional(),
}).strict();

function isContained(root: string, target: string) {
  const rel = relative(root, target);
  return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep);
}

async function resolveNewGameDir(projectPath: string, gamePath: string) {
  const realRoot = await realpath(projectPath);
  const rel = gamePath.trim();
  if (!rel || rel.includes("\0")) throw Error("游戏子目录路径无效。");
  const candidate = resolve(realRoot, rel);
  if (!isContained(realRoot, candidate)) throw Error("游戏目录超出了当前已关联项目。");
  const parent = resolve(candidate, "..");
  const parentInfo = await lstat(parent).catch(() => null);
  if (parentInfo?.isSymbolicLink()) throw Error("游戏父目录不能为符号链接。");
  return { realRoot, gameDir: candidate };
}

async function loadPlayableForGame(w: Workbench, gameId: string) {
  const entry = w.gameCenter.ensureState().games.find(g => g.id === gameId);
  if (!entry) throw Error("找不到指定的游戏记录。");
  if (!entry.absolutePath) throw Error("该游戏尚未绑定本地工程目录，无法本地试玩。");
  const realGame = await realpath(entry.absolutePath).catch(() => null);
  if (!realGame) throw Error("游戏目录不存在或无法访问。");
  const boundRoots = w.s.projects
    .filter(p => !p.controller && p.target.kind === "local")
    .map(p => p.target.kind === "local" ? p.target.path : "")
    .filter(Boolean);
  const openedRoots = (await w.localProjects().catch(() => [])).map(ws => ws.path);
  let allowed = false;
  for (const root of [...boundRoots, ...openedRoots]) {
    const realRoot = await realpath(root).catch(() => null);
    if (realRoot && isContained(realRoot, realGame)) { allowed = true; break; }
  }
  if (!allowed) throw Error("游戏目录不在当前 DSH 已打开的工作区或已关联项目中。");
  const result = await builtHtml(realGame);
  return { entry, result };
}

export async function gameCenterPlayableFrame(w: Workbench, path: string, res: ServerResponse) {
  const id = /^\/hikwork\/playable\/([0-9a-f-]{36})\.html$/i.exec(path)?.[1];
  if (!id) return false;
  try {
    w.requireLogin();
    const { result } = await loadPlayableForGame(w, id);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader(
      "Content-Security-Policy",
      "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'",
    );
    res.end(result.html);
  } catch {
    res.writeHead(404);
    res.end();
  }
  return true;
}

const envCache = new Map<string, { at: number; value: { wechatCli: boolean; gh: boolean; ghLogin: string | null } }>();

export async function gameCenterRoute(
  w: Workbench,
  packageRoot: string,
  route: string,
  read: boolean,
  readInput: () => Promise<unknown>,
) {
  if (!route.startsWith("game-center/")) return undefined;
  w.requireLogin();

  const localProjects = () =>
    w.s.projects
      .filter(p => !p.controller && p.target.kind === "local")
      .map(p => ({ id: p.id, name: p.name, path: p.target.kind === "local" ? p.target.path : "" }));

  const detectEnv = async () => {
    const now = Date.now();
    const cached = envCache.get(packageRoot);
    if (cached && now - cached.at < 60_000) return cached.value;
    const eng = await loadStudioEngine(packageRoot);
    const ghBin = eng.github.findGh();
    const value = {
      wechatCli: Boolean(eng.wechat.findWechatCli()),
      gh: Boolean(ghBin),
      ghLogin: null as string | null,
    };
    envCache.set(packageRoot, { at: now, value });
    return value;
  };

  if (read && route === "game-center/games") {
    await w.gameCenter.scanWorkspaceGamesIfStale();
    const [view, env] = await Promise.all([w.gameCenter.listViewEntries(), detectEnv()]);
    return { ...view, projects: localProjects(), env };
  }

  if (read) return undefined;
  const raw = await readInput();

  if (route === "game-center/scan") {
    const v = z.object({ projectId: z.string().trim().min(1).max(200).optional() }).strict().parse(raw ?? {});
    await w.gameCenter.scanWorkspaceGames(v.projectId);
    const [view, env] = await Promise.all([w.gameCenter.listViewEntries(), detectEnv()]);
    return { ...view, projects: localProjects(), env };
  }

  if (route === "game-center/create") {
    const v = z.object({
      mode: z.enum(["studio", "register"]).default("studio"),
      projectId: z.string().trim().min(1).max(200).optional(),
      gamePath: z.string().trim().max(200).optional(),
      title: z.string().trim().min(1).max(120),
      template: z.enum(["collector", "voxel", "native", "custom"]).optional(),
      dimension: z.enum(["2d", "3d"]).optional(),
      orientation: z.enum(["portrait", "landscape"]).default("portrait"),
      designBrief: z.string().trim().max(1000).optional(),
      appid: z.string().trim().max(32).optional(),
      stage: stageSchema.optional(),
      currentVersion: z.string().trim().max(40).optional(),
      compliance: complianceSchema.optional(),
    }).strict().parse(raw);

    if (v.mode === "studio") {
      if (!v.projectId) throw Error("创建双端工程须先选择已关联的本地项目。");
      const project = w.s.projects.find(p => p.id === v.projectId && !p.controller);
      if (!project || project.target.kind !== "local") throw Error("请选择当前工作台已关联的本地项目。");
      await w.validateTarget(project.target);
      const gamePath = v.gamePath?.trim() || "my-game";
      const { gameDir } = await resolveNewGameDir(project.target.path, gamePath);
      const eng = await loadStudioEngine(packageRoot);
      const tpl = v.template === "voxel" ? "voxel" : "collector";
      await eng.operations.create(gameDir, { template: tpl, title: v.title, orientation: v.orientation });
      await eng.operations.buildProject(gameDir, "初始化工程");
      const entry = await w.gameCenter.recordStudioEvent({
        projectId: project.id,
        projectPath: project.target.path,
        gameDir,
        kind: "created",
        title: v.title,
        template: tpl,
        orientation: v.orientation,
        designBrief: v.designBrief,
        appid: v.appid,
        source: "studio",
      });
      if (v.compliance) {
        await w.gameCenter.updateGame({ gameId: entry.id, compliance: v.compliance, source: "user" });
      }
      const view = await w.gameCenter.listViewEntries();
      return { game: view.games.find(g => g.id === entry.id) ?? entry, ...view, projects: localProjects(), env: await detectEnv() };
    }

    const entry = await w.gameCenter.registerGame({
      projectId: v.projectId,
      gamePath: v.gamePath,
      title: v.title,
      template: v.template ?? "native",
      dimension: v.dimension,
      orientation: v.orientation,
      designBrief: v.designBrief,
      appid: v.appid,
      stage: v.stage,
      currentVersion: v.currentVersion,
      compliance: v.compliance,
      source: "user",
    });
    const view = await w.gameCenter.listViewEntries();
    return { game: view.games.find(g => g.id === entry.id) ?? entry, ...view, projects: localProjects(), env: await detectEnv() };
  }

  if (route === "game-center/update") {
    const v = z.object({
      gameId: z.string().uuid(),
      title: z.string().trim().min(1).max(120).optional(),
      stage: stageSchema.optional(),
      stageMode: z.enum(["auto", "manual"]).optional(),
      designBrief: z.string().trim().max(1000).optional(),
      currentVersion: z.string().trim().max(40).optional(),
      appid: z.string().trim().max(32).optional(),
      archived: z.boolean().optional(),
      archivedReason: z.string().trim().max(300).optional(),
      qa: qaSchema.optional(),
      compliance: complianceSchema.optional(),
      stageNotes: z.record(stageSchema, z.string().trim().max(500)).optional(),
      audit: z.object({
        status: auditStatusSchema,
        version: z.string().trim().max(40).optional(),
        auditId: z.string().trim().max(64).optional(),
        reason: z.string().trim().max(500).optional(),
      }).strict().optional(),
      release: z.object({
        status: z.enum(["unreleased", "live", "gray", "offline"]),
        version: z.string().trim().max(40).optional(),
        desc: z.string().trim().max(300).optional(),
      }).strict().optional(),
      note: z.string().trim().max(300).optional(),
    }).strict().parse(raw);
    const updated = await w.gameCenter.updateGame({ ...v, source: "user" });
    const view = await w.gameCenter.listViewEntries();
    return { game: view.games.find(g => g.id === updated.id) ?? updated, ...view, projects: localProjects(), env: await detectEnv() };
  }

  if (route === "game-center/wechat-config") {
    const v = z.object({
      gameId: z.string().uuid(),
      appid: z.string().trim().max(32).optional(),
      appSecret: z.string().trim().max(256).optional(),
      authorizerToken: z.string().trim().max(1024).optional(),
      customStatusUrl: z.string().trim().max(500).optional(),
      customToken: z.string().trim().max(1024).optional(),
      syncEnabled: z.boolean().optional(),
      syncIntervalMinutes: z.number().int().min(1).max(1440).optional(),
      clearSecret: z.boolean().optional(),
      clearAuthorizerToken: z.boolean().optional(),
      clearCustomToken: z.boolean().optional(),
    }).strict().parse(raw);
    const updated = await w.gameCenter.configureWechat(v);
    const view = await w.gameCenter.listViewEntries();
    return { game: view.games.find(g => g.id === updated.id) ?? updated, ...view, projects: localProjects(), env: await detectEnv() };
  }

  if (route === "game-center/sync") {
    const v = z.object({ gameId: z.string().uuid().optional() }).strict().parse(raw ?? {});
    let summary: { synced: number; errors: number };
    if (v.gameId) {
      const updated = await w.gameCenter.syncGame(v.gameId);
      summary = { synced: 1, errors: updated.wechat.lastSyncStatus === "error" ? 1 : 0 };
    } else {
      summary = await w.gameCenter.syncAll({ scheduledOnly: false });
    }
    const view = await w.gameCenter.listViewEntries();
    return { ...summary, ...view, projects: localProjects(), env: await detectEnv() };
  }

  if (route === "game-center/sync-settings") {
    const v = z.object({
      enabled: z.boolean().optional(),
      intervalMinutes: z.number().int().min(1).max(1440).optional(),
    }).strict().parse(raw);
    const sync = await w.gameCenter.updateSyncConfig(v);
    return { sync };
  }

  if (route === "game-center/ensure-project") {
    const v = z.object({ gameId: z.string().uuid() }).strict().parse(raw);
    const state = w.gameCenter.ensureState();
    const entry = state.games.find(g => g.id === v.gameId);
    if (!entry) throw Error("找不到指定的游戏记录。");

    if (entry.projectId) {
      const existingProj = w.s.projects.find(p => p.id === entry.projectId && !p.controller && p.target.kind === "local");
      if (existingProj) {
        const view = await w.gameCenter.listViewEntries();
        return {
          bound: false,
          projectId: existingProj.id,
          gamePath: entry.gamePath,
          game: view.games.find(g => g.id === entry.id) ?? entry,
          ...view,
          projects: localProjects(),
          env: await detectEnv(),
        };
      }
    }

    if (!entry.absolutePath) throw Error("该游戏尚未关联本地目录，请先在 DSH 打开对应工作区后扫描。");
    const realGame = await realpath(entry.absolutePath).catch(() => null);
    if (!realGame) throw Error("游戏本地目录不存在或无法访问。");

    for (const proj of w.s.projects) {
      if (proj.controller || proj.target.kind !== "local") continue;
      const realProj = await realpath(proj.target.path).catch(() => null);
      if (realProj && (realProj.toLowerCase() === realGame.toLowerCase() || isContained(realProj, realGame))) {
        await w.gameCenter.scanWorkspaceGames(proj.id, { forcePreflight: false });
        const view = await w.gameCenter.listViewEntries();
        const refreshed = view.games.find(g => g.id === entry.id) ?? entry;
        return {
          bound: false,
          projectId: proj.id,
          gamePath: refreshed.gamePath,
          game: refreshed,
          ...view,
          projects: localProjects(),
          env: await detectEnv(),
        };
      }
    }

    const opened = await w.localProjects().catch(() => []);
    let matchedWs: { id: string; name: string; path: string } | undefined;
    for (const ws of opened) {
      const realWs = await realpath(ws.path).catch(() => null);
      if (!realWs) continue;
      if (realWs.toLowerCase() === realGame.toLowerCase() || isContained(realWs, realGame)) {
        if (!matchedWs || realWs.length > matchedWs.path.length) {
          matchedWs = { id: ws.id, name: ws.name, path: ws.path };
        }
      }
    }
    if (!matchedWs) {
      throw Error("请先在 DSH 中打开包含该游戏的工作区目录，再执行一键接入。");
    }

    let chosen: { provider: string; model: string; reasoningEffort?: string; harness: "dsh" | "codex" } | undefined;
    for (const candidate of w.s.projects.filter(p => !p.controller && p.assistant)) {
      const h = candidate.harness === "codex" ? "codex" : "dsh";
      try {
        await w.validateModel(candidate.assistant.provider, candidate.assistant.model, candidate.assistant.reasoningEffort, h);
        chosen = {
          provider: candidate.assistant.provider,
          model: candidate.assistant.model,
          reasoningEffort: candidate.assistant.reasoningEffort,
          harness: h,
        };
        break;
      } catch { /* try next */ }
    }
    if (!chosen) {
      const models = await w.host.models().catch(() => []);
      const codexModel = models.find(m => m.harnesses?.includes("codex"));
      const fallbackModel = codexModel ?? models[0];
      if (!fallbackModel) {
        throw Error("当前 DSH 未配置可用模型，请先在 DSH 模型设置中配置至少一个模型后再绑定项目。");
      }
      chosen = {
        provider: fallbackModel.provider,
        model: fallbackModel.id,
        harness: codexModel ? "codex" : "dsh",
      };
    }

    const created = await w.createProject({
      id: randomUUID(),
      target: {
        kind: "local",
        workspaceId: matchedWs.id,
        path: matchedWs.path,
        name: matchedWs.name,
      },
      chatIds: [],
      provider: chosen.provider,
      model: chosen.model,
      reasoningEffort: chosen.reasoningEffort,
      harness: chosen.harness,
    });
    await w.gameCenter.scanWorkspaceGames(created.id, { forcePreflight: false });
    const view = await w.gameCenter.listViewEntries();
    const refreshed = view.games.find(g => g.id === entry.id) ?? entry;
    return {
      bound: true,
      projectId: created.id,
      gamePath: refreshed.gamePath,
      game: refreshed,
      ...view,
      projects: localProjects(),
      env: await detectEnv(),
    };
  }

  if (route === "game-center/playable") {
    const v = z.object({ gameId: z.string().uuid() }).strict().parse(raw);
    const { entry, result } = await loadPlayableForGame(w, v.gameId);
    return {
      bytes: result.bytes,
      title: entry.title,
      orientation: entry.orientation,
      buildId: entry.local.buildId,
      url: `./playable/${encodeURIComponent(entry.id)}.html`,
    };
  }

  if (route === "game-center/remove") {
    const v = z.object({ gameId: z.string().uuid() }).strict().parse(raw);
    await w.gameCenter.removeGame(v.gameId);
    const view = await w.gameCenter.listViewEntries();
    return { ok: true, ...view, projects: localProjects(), env: await detectEnv() };
  }

  return undefined;
}
