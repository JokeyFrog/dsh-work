import { lstat, realpath } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { z } from "zod";
import { loadStudioEngine } from "./studio-engine-loader.js";
import { resolveStudioImageConfig } from "./studio-image-config.js";

export interface GameStudioToolsOptions {
  packageRoot: string;
  ctx: any;
  isAllowedAgent: (agentId: string) => boolean;
  allowedRoots?: () => Promise<string[]> | string[];
  generateCodexAsset?: (agent: any, input: import("./codex-studio-generation.js").StudioCodexInput) => Promise<unknown>;
  onStudioEvent?: (event: import("./game-center.js").StudioLifecycleEventInput) => Promise<unknown> | unknown;
}

export interface GameWorkbenchToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

function isContainedOrEqual(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep));
}

function toolResult(value: unknown) {
  return [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }];
}

async function askApproval(approvalSvc: any, ctx: any, exec: any, toolName: string, title: string, message: string): Promise<void> {
  const approval = approvalSvc ?? ctx?.get?.("approval") ?? ctx?.approval;
  if (!approval || typeof approval.request !== "function") {
    throw Error(`${toolName} 需要用户明确确认，当前宿主未提供交互确认服务。请改为在「小游戏工作台 → 制作工具」页面手动点击执行。`);
  }
  const decision = await approval.request({
    agent: exec?.agent,
    toolName,
    ...(exec?.callId !== undefined ? { callId: exec.callId } : {}),
    reason: message,
    displayReason: { en: `${title}: ${message}`, zh: `${title}：${message}` },
    title,
    message,
    signal: exec?.signal,
  });
  if (decision !== "allowed-once" && decision !== true && decision?.approved !== true && decision?.kind !== "approved") {
    throw Error(`用户取消了 ${toolName} 操作。`);
  }
}

export class GameStudioTools {
  private disposers: (() => void)[] = [];
  private approvalSvc: any;
  private disposed = false;
  private defsCache?: Array<{ name: string; description: string; parameters: Record<string, unknown>; run: (args: any, exec: any) => Promise<unknown> }>;

  constructor(private opts: GameStudioToolsOptions) {}

  private async cwdFor(exec: any): Promise<string> {
    const dir = await this.opts.ctx?.workingDirectory?.ensure?.(exec?.agent, exec?.signal);
    if (typeof dir !== "string" || !dir.trim()) throw Error("无法确定当前工作区目录。");
    return dir;
  }

  private async collectAllowedRoots(): Promise<string[]> {
    const fromWorkspace = (this.opts.ctx?.workspaceRegistry?.list?.() ?? [])
      .map((w: any) => (typeof w?.path === "string" ? w.path : ""))
      .filter(Boolean);
    const extra = this.opts.allowedRoots ? await this.opts.allowedRoots() : [];
    return [...new Set([...fromWorkspace, ...extra])];
  }

  private async resolveAllowedDir(
    cwd: string,
    rawPath: string,
    util: { resolveInside: (base: string, rel: string) => string },
    opts: { forbidWorkbenchRoot?: boolean } = {},
  ): Promise<{ dir: string; rootPath: string }> {
    const pkgReal = await realpath(this.opts.packageRoot).catch(() => resolve(this.opts.packageRoot));
    const checkNotPluginRepo = async (candidate: string) => {
      if (!opts.forbidWorkbenchRoot) return;
      const candReal = await realpath(candidate).catch(() => resolve(candidate));
      if (isContainedOrEqual(pkgReal.toLowerCase(), candReal.toLowerCase())) {
        throw Error("请勿在 dsh-work 工作台插件仓库内创建小游戏；请改为在独立的游戏工作区目录（如 G:\\weixin-game\\<game>）中创建。");
      }
    };

    try {
      const inside = util.resolveInside(cwd, rawPath);
      await checkNotPluginRepo(inside);
      return { dir: inside, rootPath: cwd };
    } catch (primaryErr) {
      if (primaryErr instanceof Error && primaryErr.message.includes("dsh-work 工作台插件仓库")) {
        throw primaryErr;
      }
      const trimmed = rawPath.trim();
      if (!trimmed || trimmed.includes("\0")) throw primaryErr;
      const roots = await this.collectAllowedRoots();
      for (const rootCandidate of roots) {
        const realRoot = await realpath(rootCandidate).catch(() => null);
        if (!realRoot) continue;
        const resolvedTarget = isAbsolute(trimmed) ? resolve(trimmed) : resolve(realRoot, trimmed);
        const existingReal = await realpath(resolvedTarget).catch(() => null);
        if (existingReal) {
          if (isContainedOrEqual(realRoot.toLowerCase(), existingReal.toLowerCase())) {
            await checkNotPluginRepo(existingReal);
            return { dir: existingReal, rootPath: realRoot };
          }
        } else if (isAbsolute(trimmed)) {
          const parent = dirname(resolvedTarget);
          const parentInfo = await lstat(parent).catch(() => null);
          const parentReal = parentInfo && !parentInfo.isSymbolicLink() ? await realpath(parent).catch(() => null) : null;
          if (parentReal && isContainedOrEqual(realRoot.toLowerCase(), parentReal.toLowerCase())) {
            await checkNotPluginRepo(resolvedTarget);
            return { dir: resolvedTarget, rootPath: realRoot };
          }
        }
      }
      throw primaryErr;
    }
  }

  private buildDefs() {
    if (this.defsCache) return this.defsCache;
    const cwdFor = (exec: any) => this.cwdFor(exec);
    const eng = () => loadStudioEngine(this.opts.packageRoot);
    const resolveGame = async (exec: any, rawPath: string, forbidWorkbenchRoot = false) => {
      const cwd = await cwdFor(exec);
      const { util } = await eng();
      return this.resolveAllowedDir(cwd, rawPath, util, { forbidWorkbenchRoot });
    };

    const defs: Array<{ name: string; description: string; parameters: Record<string, unknown>; run: (args: any, exec: any) => Promise<unknown> }> = [
      {
        name: "game_studio_create",
        description: "Create a playable 2D (collector) or 3D (voxel) dual-platform game project inside the active workspace. IMPORTANT: Before writing custom gameplay in game.js, confirm the 5-part Game Design Brief (coreLoop, touchControls, artStyle, juiceAndAudio, sessionAndGoal) with the user and call game_studio_save_design with confirmed=true.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string", description: "Relative folder inside the workspace for the new game." },
            title: { type: "string", description: "Game title shown on title screen (prefer simplified Chinese for WeChat)." },
            template: { type: "string", enum: ["collector", "voxel"] },
            orientation: { type: "string", enum: ["portrait", "landscape"] },
            slots: { description: "Optional JSON object or string defining/renaming art slots (null removes a stock slot)." },
          },
          required: ["path", "title"],
          additionalProperties: false,
        },
        run: async (raw, exec) => {
          const v = z.object({
            path: z.string().min(1), title: z.string().min(1),
            template: z.enum(["collector", "voxel"]).optional(),
            orientation: z.enum(["portrait", "landscape"]).optional(),
            slots: z.unknown().optional(),
          }).strict().parse(raw);
          const { operations, project } = await eng();
          const { dir } = await resolveGame(exec, v.path, true);
          const created = await operations.create(dir, {
            template: v.template,
            title: v.title,
            orientation: v.orientation,
            slots: project.parseSlots(v.slots),
          });
          return {
            ...created,
            nextStep: "在改写 game.js 之前，先向用户输出《游戏立项设计确认单》（核心循环、操控手感、轮廓材质、打击反馈与声效层次、单局节奏/暗箱平衡与垂直切片拆分），确认后调用 game_studio_save_design(confirmed=true) 落盘；含主场景入口或多子玩法时须逐层切片（Vertical Slice）构建验收，切勿单轮堆砌全部子模块。",
          };
        },
      },
      {
        name: "game_studio_save_design",
        description: "Save or confirm the structured Game Design Brief (.studio/design.json). Set confirmed=true ONLY after the user explicitly confirms the core loop, control feel, and visual/material style.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string", description: "Relative game folder inside the workspace." },
            confirmed: { type: "boolean", description: "True only after the user explicitly approves the design brief." },
            confirmedBy: { type: "string" },
            coreLoop: { type: "string", description: "30-second core fun loop, objective, and escalation." },
            touchControls: { type: "string", description: "Direct touch/dual-finger ergonomics or forgiving action controls (coyote time, input buffer, inertia)." },
            artStyle: { type: "string", description: "Palette, warm lighting, soft/tactile material feel, and visual contrast." },
            juiceAndAudio: { type: "string", description: "Graded hitstop/impact reaction, particles, layered audio/pitch ladder, or showcase reveal." },
            sessionAndGoal: { type: "string", description: "Single-round duration (30-90s), win/fail state, instant replay, and WeChat capsule safety." },
            referenceNotes: { type: "string", description: "Insights decomposed from user reference games, links, or screenshots." },
          },
          required: ["path"],
          additionalProperties: false,
        },
        run: async (raw, exec) => {
          const v = z.object({
            path: z.string().min(1),
            confirmed: z.boolean().optional(),
            confirmedBy: z.string().max(40).optional(),
            coreLoop: z.string().max(600).optional(),
            touchControls: z.string().max(600).optional(),
            artStyle: z.string().max(600).optional(),
            juiceAndAudio: z.string().max(600).optional(),
            sessionAndGoal: z.string().max(600).optional(),
            referenceNotes: z.string().max(1000).optional(),
          }).strict().parse(raw);
          const { operations, project } = await eng();
          const { dir } = await resolveGame(exec, v.path);
          await project.guardProject(dir);
          const saved = await operations.saveProjectDesign(dir, v);
          return { design: saved.design, quality: saved.state?.quality };
        },
      },
      {
        name: "game_studio_audit",
        description: "Audit shelf-readiness quality (0-100 score, S/A/B/C grade, 6 checks, blockers, and polish suggestions) for a game project.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string" },
          },
          required: ["path"],
          additionalProperties: false,
        },
        run: async (raw, exec) => {
          const v = z.object({ path: z.string().min(1) }).strict().parse(raw);
          const { operations, project } = await eng();
          const { dir } = await resolveGame(exec, v.path);
          await project.guardProject(dir);
          const audited = await operations.auditProjectQuality(dir);
          return { quality: audited.quality, design: audited.design };
        },
      },
      {
        name: "game_studio_build",
        description: "Build the current vertical slice into a standalone self-contained dist/index.html and record a snapshot version. Build and verify one slice at a time via game_studio_playtest (wechat viewport) + view_image before stacking additional sub-games or modules.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string" },
            note: { type: "string" },
          },
          required: ["path"],
          additionalProperties: false,
        },
        run: async (raw, exec) => {
          const v = z.object({ path: z.string().min(1), note: z.string().optional() }).strict().parse(raw);
          const { operations, project } = await eng();
          const { dir } = await resolveGame(exec, v.path);
          await project.guardProject(dir);
          const built = await operations.buildProject(dir, v.note);
          const design = await operations.readDesignSpec(dir);
          const coachHint = !design?.confirmed
            ? "当前尚未确认立项需求单（.studio/design.json confirmed!=true）。请确保已与用户确认核心循环、操控手感与美术调性，再运行 game_studio_playtest 检查实机截图与品质评分。"
            : "请接着运行 game_studio_playtest（wechat 视口），用 view_image 逐张核验当前垂直切片的 title/mid/end 截图（帧率 ≥ 45 FPS、无胶囊遮挡与塑料拼接感），本层达标后再推进下一层切片或打磨交付。";
          return { ...built, coachHint };
        },
      },
      {
        name: "game_studio_playtest",
        description: "Run headless Chrome/Edge Playwright playtest (default WeChat viewport with capsule overlay) and evaluate 6-dimension shelf quality. Always inspect report.shots visually and fix all report.quality.blockers across >=2 polish rounds before handing off.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string" },
            seconds: { type: "integer", minimum: 1, maximum: 60 },
            platform: { type: "string", enum: ["web", "wechat"] },
          },
          required: ["path"],
          additionalProperties: false,
        },
        run: async (raw, exec) => {
          const v = z.object({
            path: z.string().min(1),
            seconds: z.number().int().min(1).max(60).optional(),
            platform: z.enum(["web", "wechat"]).optional(),
          }).strict().parse(raw);
          const { operations, project } = await eng();
          const { dir } = await resolveGame(exec, v.path);
          await project.guardProject(dir);
          const report = await operations.playtest(dir, { platform: v.platform ?? "wechat", seconds: v.seconds ?? 10, signal: exec?.signal });
          const coachHint = report?.quality?.readyForShelf
            ? "自动品质体检达标，仍请用 view_image 检查 report.shots 的 title/mid/end 三张实机图，确认色彩质感、高光反差与触控手感无瑕疵。"
            : `尚未达到可上架水准（当前 ${report?.quality?.grade ?? "C"} 级 ${report?.quality?.score ?? 0} 分）。请用 view_image 查看 report.shots，并主动修复阻塞项与改进建议后重新 build + playtest。`;
          return { ...report, coachHint };
        },
      },
      {
        name: "game_studio_generate_asset",
        description: "Generate AI sprite or background candidates for an asset slot using OpenAI, Gemini, or Codex CLI.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string" },
            slot: { type: "string" },
            prompt: { type: "string" },
            count: { type: "integer", minimum: 1, maximum: 4 },
            quality: { type: "string", enum: ["low", "medium", "high"] },
            provider: { type: "string", enum: ["openai", "gemini", "codex"] },
            reference: { type: "string" },
          },
          required: ["path", "slot", "prompt"],
          additionalProperties: false,
        },
        run: async (raw, exec) => {
          const v = z.object({
            path: z.string().min(1), slot: z.string().min(1), prompt: z.string().min(1),
            count: z.number().int().min(1).max(4).optional(),
            quality: z.enum(["low", "medium", "high"]).optional(),
            provider: z.enum(["openai", "gemini", "codex"]).optional(),
            reference: z.string().optional(),
          }).strict().parse(raw);
          const { operations, project } = await eng();
          const { dir } = await resolveGame(exec, v.path);
          await project.guardProject(dir);
          if (!exec?.mcp) {
            await askApproval(this.approvalSvc, this.opts.ctx, exec, "game_studio_generate_asset", "确认生成游戏素材", `为槽位「${v.slot}」生成 ${v.count ?? 2} 张候选图（可能消耗 API 额度或 Codex token）。`);
          }
          const imageConfig = await resolveStudioImageConfig(this.opts.ctx);
          return operations.generateSlotAsset({
            dir, slot: v.slot, prompt: v.prompt, count: v.count ?? 2, quality: v.quality ?? "medium",
            provider: v.provider ?? "auto", referencePath: v.reference,
            attachments: this.opts.ctx?.attachments,
            openaiApiKey: imageConfig.openaiApiKey,
            openaiBaseUrl: imageConfig.openaiBaseUrl,
            geminiApiKey: imageConfig.geminiApiKey,
            geminiBaseUrl: imageConfig.geminiBaseUrl,
            geminiHeaders: imageConfig.geminiHeaders,
            geminiModel: imageConfig.geminiModel,
            codexGenerate: this.opts.generateCodexAsset && exec?.agent ? (input: import("./codex-studio-generation.js").StudioCodexInput) =>
              this.opts.generateCodexAsset!(exec.agent, input) : undefined,
            signal: exec?.signal,
          });
        },
      },
      {
        name: "game_studio_apply_asset",
        description: "Apply a generated candidate image to an asset slot.",
        parameters: {
          type: "object",
          properties: { path: { type: "string" }, slot: { type: "string" }, candidate: { type: "string" } },
          required: ["path", "slot", "candidate"],
          additionalProperties: false,
        },
        run: async (raw, exec) => {
          const v = z.object({ path: z.string().min(1), slot: z.string().min(1), candidate: z.string().min(1) }).strict().parse(raw);
          const { operations, project } = await eng();
          const { dir } = await resolveGame(exec, v.path);
          await project.guardProject(dir);
          return operations.applyCandidate(dir, v.slot, v.candidate);
        },
      },
      {
        name: "game_studio_revert_asset",
        description: "Revert an asset slot back to its previous image version.",
        parameters: {
          type: "object",
          properties: { path: { type: "string" }, slot: { type: "string" } },
          required: ["path", "slot"],
          additionalProperties: false,
        },
        run: async (raw, exec) => {
          const v = z.object({ path: z.string().min(1), slot: z.string().min(1) }).strict().parse(raw);
          const { operations, project } = await eng();
          const { dir } = await resolveGame(exec, v.path);
          await project.guardProject(dir);
          return operations.revertSlot(dir, v.slot);
        },
      },
      {
        name: "game_studio_list",
        description: "List all Studio game projects in the active workspace (or across opened DSH workspaces when the current repo contains none).",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string", description: "Optional workspace folder path to scan." },
          },
          additionalProperties: false,
        },
        run: async (raw, exec) => {
          const v = z.object({ path: z.string().optional() }).strict().parse(raw ?? {});
          const { operations } = await eng();
          if (v.path) {
            const { dir } = await resolveGame(exec, v.path);
            return operations.listGames(dir, exec?.signal);
          }
          const cwd = await cwdFor(exec);
          const primary = await operations.listGames(cwd, exec?.signal);
          if (primary.games?.length) return primary;
          const extraRoots = await this.collectAllowedRoots();
          const seen = new Set<string>();
          const games: any[] = [];
          for (const root of extraRoots) {
            const scanned = await operations.listGames(root, exec?.signal).catch(() => ({ games: [] }));
            for (const g of scanned.games ?? []) {
              const key = String(g.project ?? "").toLowerCase();
              if (!key || seen.has(key)) continue;
              seen.add(key);
              games.push(g);
            }
          }
          return games.length ? { root: cwd, games } : primary;
        },
      },
      {
        name: "game_studio_export_wall",
        description: "Export an offline multi-game HTML wall containing built games from the workspace.",
        parameters: {
          type: "object",
          properties: {
            projects: { type: "array", items: { type: "string" } },
            lang: { type: "string", enum: ["zh", "en"] },
            name: { type: "string" },
          },
          additionalProperties: false,
        },
        run: async (raw, exec) => {
          const v = z.object({
            projects: z.array(z.string()).optional(),
            lang: z.enum(["zh", "en"]).optional(),
            name: z.string().optional(),
          }).strict().parse(raw ?? {});
          const cwd = await cwdFor(exec);
          const { operations } = await eng();
          return operations.exportWall({ root: cwd, projects: v.projects, lang: v.lang, name: v.name, signal: exec?.signal });
        },
      },
      {
        name: "game_studio_export",
        description: "Build and export a standalone zero-network HTML file under exports/.",
        parameters: {
          type: "object",
          properties: { path: { type: "string" }, name: { type: "string" } },
          required: ["path"],
          additionalProperties: false,
        },
        run: async (raw, exec) => {
          const v = z.object({ path: z.string().min(1), name: z.string().optional() }).strict().parse(raw);
          const { operations, project } = await eng();
          const { dir } = await resolveGame(exec, v.path);
          await project.guardProject(dir);
          return operations.exportProjectHtml(dir, v.name);
        },
      },
      {
        name: "game_studio_export_wechat",
        description: "Export a < 4 MB WeChat Mini Game package into <project>/wx-minigame/.",
        parameters: {
          type: "object",
          properties: { path: { type: "string" }, appid: { type: "string" } },
          required: ["path"],
          additionalProperties: false,
        },
        run: async (raw, exec) => {
          const v = z.object({ path: z.string().min(1), appid: z.string().optional() }).strict().parse(raw);
          const { operations, project } = await eng();
          const { dir } = await resolveGame(exec, v.path);
          await project.guardProject(dir);
          return operations.exportWechat(dir, { appid: v.appid });
        },
      },
      {
        name: "game_studio_preview_wechat",
        description: "Build, export wx-minigame/, and generate a real-device WeChat scan preview QR code (.studio/preview-qr.png, valid ~25 min) via local WeChat DevTools CLI. Renders the QR image directly in chat when called via MCP.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string", description: "Game project directory path." },
            appid: { type: "string", description: "Formal WeChat Mini Game AppID (wx + 16 hex chars)." },
          },
          required: ["path"],
          additionalProperties: false,
        },
        run: async (raw, exec) => {
          const v = z.object({ path: z.string().min(1), appid: z.string().optional() }).strict().parse(raw);
          const { operations, project } = await eng();
          const { dir } = await resolveGame(exec, v.path);
          await project.guardProject(dir);
          return operations.previewProjectWechat(dir, { appid: v.appid, signal: exec?.signal });
        },
      },
      {
        name: "game_studio_upload_wechat",
        description: "Upload <project>/wx-minigame/ as a WeChat Mini Game experience build via local WeChat DevTools CLI.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string" },
            version: { type: "string" },
            desc: { type: "string" },
            appid: { type: "string" },
            confirmToken: { type: "string" },
          },
          required: ["path", "version"],
          additionalProperties: false,
        },
        run: async (raw, exec) => {
          const v = z.object({
            path: z.string().min(1), version: z.string().min(1),
            desc: z.string().optional(), appid: z.string().optional(), confirmToken: z.string().optional(),
          }).strict().parse(raw);
          const { operations, project } = await eng();
          const { dir } = await resolveGame(exec, v.path);
          await project.guardProject(dir);
          return operations.uploadWechat(dir, { version: v.version, desc: v.desc, appid: v.appid, confirmToken: v.confirmToken, signal: exec?.signal });
        },
      },
      {
        name: "game_studio_versions",
        description: "List saved snapshot versions of a game project.",
        parameters: {
          type: "object",
          properties: { path: { type: "string" } },
          required: ["path"],
          additionalProperties: false,
        },
        run: async (raw, exec) => {
          const v = z.object({ path: z.string().min(1) }).strict().parse(raw);
          const { operations, project } = await eng();
          const { dir } = await resolveGame(exec, v.path);
          await project.guardProject(dir);
          return (await operations.listVersions(dir)).map(({ files, ...meta }: any) => meta);
        },
      },
      {
        name: "game_studio_restore_version",
        description: "Restore a game project back to a saved version number and rebuild.",
        parameters: {
          type: "object",
          properties: { path: { type: "string" }, version: { type: "integer", minimum: 1 } },
          required: ["path", "version"],
          additionalProperties: false,
        },
        run: async (raw, exec) => {
          const v = z.object({ path: z.string().min(1), version: z.number().int().min(1) }).strict().parse(raw);
          const { operations, project } = await eng();
          const { dir } = await resolveGame(exec, v.path);
          await project.guardProject(dir);
          return operations.restoreProjectVersion(dir, v.version);
        },
      },
      {
        name: "game_studio_share",
        description: "Start or stop a temporary read-only LAN or public trycloudflare preview link with QR code.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string" },
            minutes: { type: "integer", minimum: 1, maximum: 240 },
            public: { type: "boolean" },
            stop: { type: "boolean" },
          },
          required: ["path"],
          additionalProperties: false,
        },
        run: async (raw, exec) => {
          const v = z.object({
            path: z.string().min(1),
            minutes: z.number().int().min(1).max(240).optional(),
            public: z.boolean().optional(),
            stop: z.boolean().optional(),
          }).strict().parse(raw);
          const { operations, project } = await eng();
          const { dir } = await resolveGame(exec, v.path);
          await project.guardProject(dir);
          if (v.stop) return operations.stopProjectShare(dir);
          if (v.public) {
            await askApproval(this.approvalSvc, this.opts.ctx, exec, "game_studio_share", "确认开启公网临时试玩链接", "将通过 cloudflared 创建可公开访问的临时链接（trycloudflare.com）。");
          }
          return operations.shareProjectGame(dir, v.minutes ?? 30, v.public ? "public" : "lan", { signal: exec?.signal });
        },
      },
      {
        name: "game_studio_publish",
        description: "Publish a built game or the workspace Game Wall to GitHub Pages via signed-in gh CLI (or remove it).",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string" },
            wall: { type: "boolean" },
            projects: { type: "array", items: { type: "string" } },
            remove: { type: "boolean" },
            lang: { type: "string", enum: ["zh", "en"] },
            githubRepo: { type: "string" },
          },
          additionalProperties: false,
        },
        run: async (raw, exec) => {
          const v = z.object({
            path: z.string().optional(),
            wall: z.boolean().optional(),
            projects: z.array(z.string()).optional(),
            remove: z.boolean().optional(),
            lang: z.enum(["zh", "en"]).optional(),
            githubRepo: z.string().optional(),
          }).strict().parse(raw ?? {});
          const cwd = await cwdFor(exec);
          const { operations, project } = await eng();
          const resolved = v.wall ? undefined : await resolveGame(exec, v.path ?? "");
          const dir = resolved?.dir;
          if (dir) await project.guardProject(dir);
          return operations.publishProjectToPages({
            cwd: resolved?.rootPath ?? cwd,
            dir,
            wall: Boolean(v.wall),
            projects: v.projects,
            remove: Boolean(v.remove),
            lang: v.lang,
            githubRepo: v.githubRepo,
            signal: exec?.signal,
            onApprove: async (notice: { zh: string }) => {
              await askApproval(this.approvalSvc, this.opts.ctx, exec, "game_studio_publish", "确认发布到 GitHub Pages", notice.zh);
            },
          });
        },
      },
    ];

    this.defsCache = defs;
    return defs;
  }

  toolDefinitions(): GameWorkbenchToolDef[] {
    return this.buildDefs().map(({ name, description, parameters }) => ({ name, description, parameters }));
  }

  async executeTool(name: string, args: unknown, exec: any): Promise<{ result: any; text: string; pngBase64?: string }> {
    const id = exec?.agent?.id;
    if (typeof id !== "string" || !this.opts.isAllowedAgent(id)) {
      throw Error("当前会话不允许调用小游戏制作工具。");
    }
    const def = this.buildDefs().find(d => d.name === name);
    if (!def) throw Error(`未知的小游戏制作工具：${name}`);
    const result: any = await def.run(args, exec);
    if (this.opts.onStudioEvent) {
      await notifyGameCenter(
        this.opts.onStudioEvent,
        def.name,
        args,
        result,
        exec,
        (e: any) => this.cwdFor(e),
        () => loadStudioEngine(this.opts.packageRoot),
        (cwd, rel, util) => this.resolveAllowedDir(cwd, rel, util),
      ).catch(() => undefined);
    }
    let pngBase64: string | undefined;
    let serializable = result;
    if (result && typeof result === "object" && typeof result.qrDataUrl === "string" && result.qrDataUrl.startsWith("data:image/png;base64,")) {
      pngBase64 = result.qrDataUrl.slice("data:image/png;base64,".length);
      const { qrDataUrl: _omit, ...rest } = result;
      serializable = rest;
    }
    return { result, text: JSON.stringify(serializable), pngBase64 };
  }

  registerAll(): void {
    this.opts.ctx?.inject?.(["approval"], (child: any) => {
      this.approvalSvc = child.approval;
      child.effect?.(() => () => { this.approvalSvc = undefined; });
    });
    const tools = this.opts.ctx?.tools;
    if (!tools || typeof tools.register !== "function") return;
    const when = (context: any) => {
      const id = context?.agent?.id;
      return typeof id === "string" && this.opts.isAllowedAgent(id);
    };
    for (const d of this.buildDefs()) {
      const dispose = tools.register({
        name: d.name,
        description: d.description,
        parameters: d.parameters,
        output: { schema: { type: "string" }, render: (_: unknown, value: string) => [{ type: "text", text: value }] },
        execute: async (args: any, exec: any) => (await this.executeTool(d.name, args, exec)).text,
      }, { when });
      if (typeof dispose === "function") this.disposers.push(dispose);
    }
    void toolResult;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const d of this.disposers) d();
    this.disposers = [];
    void loadStudioEngine(this.opts.packageRoot)
      .then(({ share }) => share.stopAllShares())
      .catch(() => undefined);
  }
}

async function notifyGameCenter(
  onStudioEvent: NonNullable<GameStudioToolsOptions["onStudioEvent"]>,
  toolName: string,
  args: any,
  result: any,
  exec: any,
  cwdFor: (exec: any) => Promise<string>,
  eng: () => Promise<Awaited<ReturnType<typeof loadStudioEngine>>>,
  resolveDir: (cwd: string, rel: string, util: any) => Promise<{ dir: string; rootPath: string }>,
) {
  const relPath = typeof args?.path === "string" ? args.path.trim() : "";
  if (!relPath) return;
  const cwd = await cwdFor(exec);
  const { util } = await eng();
  const { dir: gameDir, rootPath } = await resolveDir(cwd, relPath, util);
  if (toolName === "game_studio_create") {
    await onStudioEvent({
      projectPath: rootPath, gameDir, kind: "created", title: args.title,
      template: args.template, orientation: args.orientation, source: "agent",
    });
  } else if (toolName === "game_studio_save_design") {
    const { operations } = await eng();
    const brief = operations.formatDesignBrief(result?.design);
    await onStudioEvent({
      projectPath: rootPath, gameDir, kind: "note",
      title: result?.design?.confirmed ? "确认游戏立项与需求规格" : "保存立项设计草案",
      detail: brief ? brief.slice(0, 160) : undefined,
      designBrief: brief || undefined,
      source: "agent",
    });
  } else if (toolName === "game_studio_audit") {
    const q = result?.quality;
    if (q) {
      await onStudioEvent({
        projectPath: rootPath, gameDir, kind: "note",
        title: `上架品质体检 ${q.grade} (${q.score}分)`,
        detail: q.readyForShelf ? "通过上架门禁" : (q.blockers?.[0] || "待继续打磨"),
        source: "agent",
      });
    }
  } else if (toolName === "game_studio_build") {
    await onStudioEvent({ projectPath: rootPath, gameDir, kind: "build", detail: args.note, source: "agent" });
  } else if (toolName === "game_studio_playtest") {
    const passed = !result?.errors?.length && !result?.requests?.length && Boolean(result?.phases?.some((p: any) => p.phase === "playing"));
    await onStudioEvent({
      projectPath: rootPath, gameDir, kind: "playtest", playtestPassed: passed,
      playtestFpsAvg: result?.fps?.avg, source: "agent",
    });
  } else if (toolName === "game_studio_apply_asset" || toolName === "game_studio_revert_asset") {
    await onStudioEvent({
      projectPath: rootPath, gameDir, kind: "asset",
      title: toolName === "game_studio_apply_asset" ? `应用素材槽位 ${args.slot}` : `退回素材槽位 ${args.slot}`,
      source: "agent",
    });
  } else if (toolName === "game_studio_export_wechat") {
    await onStudioEvent({
      projectPath: rootPath, gameDir, kind: "wx-export", appid: result?.appid,
      detail: result?.packageBytes ? `包体 ${result.packageBytes} 字节` : undefined, source: "agent",
    });
  } else if (toolName === "game_studio_preview_wechat") {
    await onStudioEvent({
      projectPath: rootPath, gameDir, kind: "wx-export",
      title: "生成微信真机预览二维码",
      appid: result?.appid,
      detail: result?.packageBytes ? `包体 ${result.packageBytes} 字节 · 二维码已就绪` : "真机预览二维码已生成",
      source: "wechat-cli",
    });
  } else if (toolName === "game_studio_upload_wechat") {
    await onStudioEvent({
      projectPath: rootPath, gameDir, kind: "wx-upload", version: args.version, desc: args.desc,
      appid: result?.appid, uploadStatus: result?.status === "uploaded" ? "uploaded" : "confirmation_required",
      source: "wechat-cli",
    });
  } else if (toolName === "game_studio_restore_version") {
    await onStudioEvent({
      projectPath: rootPath, gameDir, kind: "build", title: `恢复版本 v${args.version}`, source: "agent",
    });
  } else if (toolName === "game_studio_publish" && !args.wall && !args.remove) {
    await onStudioEvent({
      projectPath: rootPath, gameDir, kind: "release",
      githubPagesUrl: result?.siteUrl || result?.url, githubRepo: result?.repo, source: "agent",
    });
  }
}
