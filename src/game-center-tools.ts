import { z } from "zod";
import type { GameCenterService } from "./game-center.js";

export interface GameCenterToolsOptions {
  ctx: any;
  gameCenter: GameCenterService;
  isAllowedAgent: (agentId: string) => boolean;
}

const stageSchema = z.enum(["design", "developing", "review", "released", "iterating"]);
const auditStatusSchema = z.enum(["none", "pending", "approved", "rejected", "withdrawn", "delayed"]);

export class GameCenterTools {
  private disposers: Array<() => void> = [];
  private disposed = false;

  constructor(private opts: GameCenterToolsOptions) {}

  registerAll(): void {
    const tools = this.opts.ctx?.tools;
    if (!tools || typeof tools.register !== "function") return;
    const when = (ctx: any) => {
      const id = ctx?.agent?.id;
      return typeof id === "string" && this.opts.isAllowedAgent(id);
    };

    const defs: Array<{
      name: string;
      description: string;
      parameters: Record<string, unknown>;
      run: (raw: unknown, exec: any) => Promise<unknown>;
    }> = [
      {
        name: "game_center_list",
        description: "List all games in Game Center with their 5-stage lifecycle (design, developing, review, released, iterating), local build/preflight facts, and WeChat Mini Game sync status.",
        parameters: {
          type: "object",
          properties: {
            scan: { type: "boolean", description: "Scan bound local workspaces before listing." },
          },
          additionalProperties: false,
        },
        run: async raw => {
          const v = z.object({ scan: z.boolean().optional() }).strict().parse(raw ?? {});
          if (v.scan) await this.opts.gameCenter.scanWorkspaceGames();
          const view = await this.opts.gameCenter.listViewEntries();
          return {
            sync: view.sync,
            games: view.games.map(({ coverPreview: _cover, ...rest }) => rest),
          };
        },
      },
      {
        name: "game_center_register",
        description: "Register a new game (design stage or existing native WeChat mini-game) into Game Center.",
        parameters: {
          type: "object",
          properties: {
            title: { type: "string" },
            projectId: { type: "string" },
            gamePath: { type: "string" },
            template: { type: "string", enum: ["collector", "voxel", "native", "custom"] },
            dimension: { type: "string", enum: ["2d", "3d"] },
            orientation: { type: "string", enum: ["portrait", "landscape"] },
            designBrief: { type: "string" },
            appid: { type: "string" },
            stage: { type: "string", enum: ["design", "developing", "review", "released", "iterating"] },
            currentVersion: { type: "string" },
          },
          required: ["title"],
          additionalProperties: false,
        },
        run: async raw => {
          const v = z.object({
            title: z.string().trim().min(1).max(120),
            projectId: z.string().trim().min(1).max(200).optional(),
            gamePath: z.string().trim().max(200).optional(),
            template: z.enum(["collector", "voxel", "native", "custom"]).optional(),
            dimension: z.enum(["2d", "3d"]).optional(),
            orientation: z.enum(["portrait", "landscape"]).optional(),
            designBrief: z.string().trim().max(1000).optional(),
            appid: z.string().trim().max(32).optional(),
            stage: stageSchema.optional(),
            currentVersion: z.string().trim().max(40).optional(),
          }).strict().parse(raw);
          return this.opts.gameCenter.registerGame({ ...v, source: "agent" });
        },
      },
      {
        name: "game_center_update",
        description: "Update a game's lifecycle stage, design brief, stage notes, manual WeChat audit/release status, or append a timeline milestone note.",
        parameters: {
          type: "object",
          properties: {
            gameId: { type: "string" },
            title: { type: "string" },
            stage: { type: "string", enum: ["design", "developing", "review", "released", "iterating"] },
            stageMode: { type: "string", enum: ["auto", "manual"] },
            designBrief: { type: "string" },
            currentVersion: { type: "string" },
            appid: { type: "string" },
            stageNotes: { type: "object" },
            audit: {
              type: "object",
              properties: {
                status: { type: "string", enum: ["none", "pending", "approved", "rejected", "withdrawn", "delayed"] },
                version: { type: "string" },
                auditId: { type: "string" },
                reason: { type: "string" },
              },
              required: ["status"],
              additionalProperties: false,
            },
            release: {
              type: "object",
              properties: {
                status: { type: "string", enum: ["unreleased", "live", "gray"] },
                version: { type: "string" },
                desc: { type: "string" },
              },
              required: ["status"],
              additionalProperties: false,
            },
            note: { type: "string" },
          },
          required: ["gameId"],
          additionalProperties: false,
        },
        run: async raw => {
          const v = z.object({
            gameId: z.string().uuid(),
            title: z.string().trim().min(1).max(120).optional(),
            stage: stageSchema.optional(),
            stageMode: z.enum(["auto", "manual"]).optional(),
            designBrief: z.string().trim().max(1000).optional(),
            currentVersion: z.string().trim().max(40).optional(),
            appid: z.string().trim().max(32).optional(),
            stageNotes: z.record(stageSchema, z.string().trim().max(500)).optional(),
            audit: z.object({
              status: auditStatusSchema,
              version: z.string().trim().max(40).optional(),
              auditId: z.string().trim().max(64).optional(),
              reason: z.string().trim().max(500).optional(),
            }).strict().optional(),
            release: z.object({
              status: z.enum(["unreleased", "live", "gray"]),
              version: z.string().trim().max(40).optional(),
              desc: z.string().trim().max(300).optional(),
            }).strict().optional(),
            note: z.string().trim().max(300).optional(),
          }).strict().parse(raw);
          return this.opts.gameCenter.updateGame({ ...v, source: "agent" });
        },
      },
      {
        name: "game_center_sync_wechat",
        description: "Trigger real-time WeChat Mini Game status sync for one game or all sync-enabled games.",
        parameters: {
          type: "object",
          properties: {
            gameId: { type: "string" },
          },
          additionalProperties: false,
        },
        run: async (raw, exec) => {
          const v = z.object({ gameId: z.string().uuid().optional() }).strict().parse(raw ?? {});
          if (v.gameId) {
            return this.opts.gameCenter.syncGame(v.gameId, exec?.signal);
          }
          return this.opts.gameCenter.syncAll({ scheduledOnly: false, signal: exec?.signal });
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
            throw Error("当前会话不允许调用游戏中心工具。");
          }
          const result = await d.run(args, exec);
          return JSON.stringify(result);
        },
      }, { when });
      if (typeof dispose === "function") this.disposers.push(dispose);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const d of this.disposers) d();
    this.disposers = [];
  }
}
