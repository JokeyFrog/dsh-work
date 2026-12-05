import type { NativeMemoryService } from "./native-memory-mcp.js";
import type { GameStudioTools } from "./game-studio-tools.js";
import type { GameCenterTools } from "./game-center-tools.js";

export function createGameWorkbenchMcpService(opts: {
  agent: any;
  isAllowedAgent: (agentId: string) => boolean;
  gameStudioTools: GameStudioTools;
  gameCenterTools: GameCenterTools;
}): NativeMemoryService[] {
  const agentId = opts.agent?.id;
  if (typeof agentId !== "string" || !opts.isAllowedAgent(agentId)) return [];
  const studioDefs = opts.gameStudioTools.toolDefinitions();
  const centerDefs = opts.gameCenterTools.toolDefinitions();
  const studioNames = new Set(studioDefs.map(d => d.name));
  const centerNames = new Set(centerDefs.map(d => d.name));

  return [
    {
      name: "amr_game_workbench",
      binding: "amr_game_workbench:v1",
      toolTimeoutSeconds: 300,
      rpc: async (method, params, signal) => {
        signal.throwIfAborted();
        if (!opts.isAllowedAgent(agentId)) {
          throw Error("当前会话不允许调用小游戏工作台工具。");
        }
        if (method === "tools/list") {
          return {
            tools: [...studioDefs, ...centerDefs].map(d => ({
              name: d.name,
              description: d.description,
              inputSchema: d.parameters,
            })),
          };
        }
        const call = (params ?? {}) as { name?: string; arguments?: unknown };
        const toolName = String(call.name ?? "");
        const exec = { agent: opts.agent, signal, mcp: true };
        try {
          if (studioNames.has(toolName)) {
            const { text, pngBase64 } = await opts.gameStudioTools.executeTool(toolName, call.arguments ?? {}, exec);
            const content: Array<{ type: "text"; text: string } | { type: "image"; mimeType: "image/png"; data: string }> = [
              { type: "text", text },
            ];
            if (pngBase64) {
              content.push({ type: "image", mimeType: "image/png", data: pngBase64 });
            }
            return { content };
          }
          if (centerNames.has(toolName)) {
            const { text } = await opts.gameCenterTools.executeTool(toolName, call.arguments ?? {}, exec);
            return { content: [{ type: "text", text }] };
          }
          return {
            isError: true,
            content: [{ type: "text", text: `未知的小游戏工作台工具：${toolName}` }],
          };
        } catch (err) {
          return {
            isError: true,
            content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
          };
        }
      },
    },
  ];
}
