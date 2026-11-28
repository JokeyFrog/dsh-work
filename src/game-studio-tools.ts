import { z } from "zod";
import { loadStudioEngine } from "./studio-engine-loader.js";

export interface GameStudioToolsOptions {
  packageRoot: string;
  ctx: any;
  isAllowedAgent: (agentId: string) => boolean;
  generateCodexAsset?: (agent: any, input: import("./codex-studio-generation.js").StudioCodexInput) => Promise<unknown>;
  onStudioEvent?: (event: import("./game-center.js").StudioLifecycleEventInput) => Promise<unknown> | unknown;
}

function toolResult(value: unknown) {
  return [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }];
}

async function resolveApiKey(ctx: any, name = "OPENAI_API_KEY"): Promise<string | undefined> {
  try {
    const hit = await ctx?.credentials?.resolve?.(name);
    if (typeof hit?.value === "string" && hit.value.trim()) return hit.value.trim();
    const rec = await ctx?.credentials?.readRecord?.(name);
    if (rec?.kind === "api-key" && typeof rec.key === "string" && rec.key.trim()) return rec.key.trim();
  } catch { /* fall through */ }
  const envVal = process.env[name];
  return typeof envVal === "string" && envVal.trim() ? envVal.trim() : undefined;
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

  constructor(private opts: GameStudioToolsOptions) {}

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
    const cwdFor = async (exec: any) => {
      const dir = await this.opts.ctx?.workingDirectory?.ensure?.(exec?.agent, exec?.signal);
      if (typeof dir !== "string" || !dir.trim()) throw Error("无法确定当前工作区目录。");
      return dir;
    };
    const eng = () => loadStudioEngine(this.opts.packageRoot);

    const defs: Array<{ name: string; description: string; parameters: object; run: (args: any, exec: any) => Promise<unknown> }> = [
      {
        name: "game_studio_create",
        description: "Create a playable 2D (collector) or 3D (voxel) dual-platform game project inside the active workspace.",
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
          const cwd = await cwdFor(exec);
          const { operations, util, project } = await eng();
          const dir = util.resolveInside(cwd, v.path);
          return operations.create(dir, {
            template: v.template,
            title: v.title,
            orientation: v.orientation,
            slots: project.parseSlots(v.slots),
          });
        },
      },
      {
        name: "game_studio_build",
        description: "Build a game project into a standalone self-contained dist/index.html and record a snapshot version.",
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
          const cwd = await cwdFor(exec);
          const { operations, project, util } = await eng();
          const dir = util.resolveInside(cwd, v.path);
          await project.guardProject(dir);
          return operations.buildProject(dir, v.note);
        },
      },
      {
        name: "game_studio_playtest",
        description: "Run headless Chrome/Edge Playwright playtest on a built game and collect state, errors, requests, and screenshots.",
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
          const cwd = await cwdFor(exec);
          const { operations, project, util } = await eng();
          const dir = util.resolveInside(cwd, v.path);
          await project.guardProject(dir);
          return operations.playtest(dir, { platform: v.platform ?? "wechat", seconds: v.seconds ?? 10 });
        },
      },
      {
        name: "game_studio_generate_asset",
        description: "Generate AI sprite or background candidates for an asset slot using OpenAI or Codex CLI.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string" },
            slot: { type: "string" },
            prompt: { type: "string" },
            count: { type: "integer", minimum: 1, maximum: 4 },
            quality: { type: "string", enum: ["low", "medium", "high"] },
            provider: { type: "string", enum: ["openai", "codex"] },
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
            provider: z.enum(["openai", "codex"]).optional(),
            reference: z.string().optional(),
          }).strict().parse(raw);
          const cwd = await cwdFor(exec);
          const { operations, project, util } = await eng();
          const dir = util.resolveInside(cwd, v.path);
          await project.guardProject(dir);
          await askApproval(this.approvalSvc, this.opts.ctx, exec, "game_studio_generate_asset", "确认生成游戏素材", `为槽位「${v.slot}」生成 ${v.count ?? 2} 张候选图（可能消耗 API 额度或 Codex token）。`);
          const openaiApiKey = await resolveApiKey(this.opts.ctx);
          return operations.generateSlotAsset({
            dir, slot: v.slot, prompt: v.prompt, count: v.count ?? 2, quality: v.quality ?? "medium",
            provider: v.provider ?? "auto", referencePath: v.reference,
            attachments: this.opts.ctx?.attachments, openaiApiKey, openaiBaseUrl: process.env.OPENAI_BASE_URL,
            codexGenerate: this.opts.generateCodexAsset ? (input: import("./codex-studio-generation.js").StudioCodexInput) =>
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
          const cwd = await cwdFor(exec);
          const { operations, project, util } = await eng();
          const dir = util.resolveInside(cwd, v.path);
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
          const cwd = await cwdFor(exec);
          const { operations, project, util } = await eng();
          const dir = util.resolveInside(cwd, v.path);
          await project.guardProject(dir);
          return operations.revertSlot(dir, v.slot);
        },
      },
      {
        name: "game_studio_list",
        description: "List all Studio game projects in the active workspace.",
        parameters: { type: "object", properties: {}, additionalProperties: false },
        run: async (raw, exec) => {
          z.object({}).strict().parse(raw ?? {});
          const cwd = await cwdFor(exec);
          const { operations } = await eng();
          return operations.listGames(cwd, exec?.signal);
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
          const cwd = await cwdFor(exec);
          const { operations, project, util } = await eng();
          const dir = util.resolveInside(cwd, v.path);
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
          const cwd = await cwdFor(exec);
          const { operations, project, util } = await eng();
          const dir = util.resolveInside(cwd, v.path);
          await project.guardProject(dir);
          return operations.exportWechat(dir, { appid: v.appid });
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
          const cwd = await cwdFor(exec);
          const { operations, project, util } = await eng();
          const dir = util.resolveInside(cwd, v.path);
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
          const cwd = await cwdFor(exec);
          const { operations, project, util } = await eng();
          const dir = util.resolveInside(cwd, v.path);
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
          const cwd = await cwdFor(exec);
          const { operations, project, util } = await eng();
          const dir = util.resolveInside(cwd, v.path);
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
          const cwd = await cwdFor(exec);
          const { operations, project, util } = await eng();
          const dir = util.resolveInside(cwd, v.path);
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
          const { operations, project, util } = await eng();
          const dir = v.wall ? undefined : util.resolveInside(cwd, v.path ?? "");
          if (dir) await project.guardProject(dir);
          return operations.publishProjectToPages({
            cwd,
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

    for (const d of defs) {
      const dispose = tools.register({
        name: d.name,
        description: d.description,
        parameters: d.parameters,
        output: { schema: { type: "string" }, render: (_: unknown, value: string) => [{ type: "text", text: value }] },
        execute: async (args: any, exec: any) => {
          const id = exec?.agent?.id;
          if (typeof id !== "string" || !this.opts.isAllowedAgent(id)) {
            throw Error("当前会话不允许调用小游戏制作工具。");
          }
          const result = await d.run(args, exec);
          if (this.opts.onStudioEvent) {
            await notifyGameCenter(this.opts.onStudioEvent, d.name, args, result, exec, cwdFor, eng).catch(() => undefined);
          }
          return JSON.stringify(result);
        },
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
) {
  const relPath = typeof args?.path === "string" ? args.path.trim() : "";
  if (!relPath) return;
  const cwd = await cwdFor(exec);
  const { util } = await eng();
  const gameDir = util.resolveInside(cwd, relPath);
  if (toolName === "game_studio_create") {
    await onStudioEvent({
      projectPath: cwd, gameDir, kind: "created", title: args.title,
      template: args.template, orientation: args.orientation, source: "agent",
    });
  } else if (toolName === "game_studio_build") {
    await onStudioEvent({ projectPath: cwd, gameDir, kind: "build", detail: args.note, source: "agent" });
  } else if (toolName === "game_studio_playtest") {
    const passed = !result?.errors?.length && !result?.requests?.length && Boolean(result?.phases?.some((p: any) => p.phase === "playing"));
    await onStudioEvent({
      projectPath: cwd, gameDir, kind: "playtest", playtestPassed: passed,
      playtestFpsAvg: result?.fps?.avg, source: "agent",
    });
  } else if (toolName === "game_studio_apply_asset" || toolName === "game_studio_revert_asset") {
    await onStudioEvent({
      projectPath: cwd, gameDir, kind: "asset",
      title: toolName === "game_studio_apply_asset" ? `应用素材槽位 ${args.slot}` : `退回素材槽位 ${args.slot}`,
      source: "agent",
    });
  } else if (toolName === "game_studio_export_wechat") {
    await onStudioEvent({
      projectPath: cwd, gameDir, kind: "wx-export", appid: result?.appid,
      detail: result?.packageBytes ? `包体 ${result.packageBytes} 字节` : undefined, source: "agent",
    });
  } else if (toolName === "game_studio_upload_wechat") {
    await onStudioEvent({
      projectPath: cwd, gameDir, kind: "wx-upload", version: args.version, desc: args.desc,
      appid: result?.appid, uploadStatus: result?.status === "uploaded" ? "uploaded" : "confirmation_required",
      source: "wechat-cli",
    });
  } else if (toolName === "game_studio_restore_version") {
    await onStudioEvent({
      projectPath: cwd, gameDir, kind: "build", title: `恢复版本 v${args.version}`, source: "agent",
    });
  } else if (toolName === "game_studio_publish" && !args.wall && !args.remove) {
    await onStudioEvent({
      projectPath: cwd, gameDir, kind: "release",
      githubPagesUrl: result?.siteUrl || result?.url, githubRepo: result?.repo, source: "agent",
    });
  }
}
