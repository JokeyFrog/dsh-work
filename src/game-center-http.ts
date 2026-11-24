import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { z } from "zod";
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
    const eng = await loadStudioEngine(packageRoot);
    const ghBin = eng.github.findGh();
    let ghLogin: string | null = null;
    if (ghBin) {
      try { ghLogin = await eng.github.ghLogin(ghBin); } catch { ghLogin = null; }
    }
    return {
      wechatCli: Boolean(eng.wechat.findWechatCli()),
      gh: Boolean(ghBin),
      ghLogin,
    };
  };

  if (read && route === "game-center/games") {
    const state = w.gameCenter.ensureState();
    if (!state.games.length && localProjects().length) {
      await w.gameCenter.scanWorkspaceGames();
    }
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
      return { game: view.games.find(g => g.id === entry.id) ?? entry, ...view };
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
    return { game: view.games.find(g => g.id === entry.id) ?? entry, ...view };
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
    return { game: view.games.find(g => g.id === updated.id) ?? updated, ...view };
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
    return { game: view.games.find(g => g.id === updated.id) ?? updated, ...view };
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
    return { ...summary, ...view };
  }

  if (route === "game-center/sync-settings") {
    const v = z.object({
      enabled: z.boolean().optional(),
      intervalMinutes: z.number().int().min(1).max(1440).optional(),
    }).strict().parse(raw);
    const sync = await w.gameCenter.updateSyncConfig(v);
    return { sync };
  }

  if (route === "game-center/remove") {
    const v = z.object({ gameId: z.string().uuid() }).strict().parse(raw);
    await w.gameCenter.removeGame(v.gameId);
    const view = await w.gameCenter.listViewEntries();
    return { ok: true, ...view };
  }

  return undefined;
}
