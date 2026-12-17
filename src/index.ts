import { codexRecoveryProjection } from "./codex-recovery.js";
import { cliTodosProjection } from "./cli-todos.js";
import { codexAdvisoriesProjection } from "./codex-advisories.js";
import { codexHeaderProjection } from "./codex-header.js";
import { loadBuiltinModels } from "./dsh-codex-model.js";
import { ControllerHandoff } from "./controller-handoff.js";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { Store } from "./store.js";
import { Cloud } from "./cloud.js";
import { DshHost } from "./dsh.js";
import type { CodexInputSdk } from "./codex-input.js";
import { Workbench } from "./workbench.js";
import { createHandler } from "./http.js";
import { MemoryTools } from './memory-tools.js';
import { GameStudioTools } from './game-studio-tools.js';
import { GameCenterTools } from './game-center-tools.js';
import { createGameWorkbenchMcpService } from './game-workbench-mcp.js';
import { dshCredentialEntries } from "./dsh-credential-store.js";
import { PluginUpdates } from "./plugin-updates.js";
import { CodexRuntime } from "./codex-runtime.js";
import { codexMetricsProjection, conversationHarnessProjection } from "./codex-metrics.js";
export const name = "amr-test-work";

export async function handleDshRouteRequest(ctx: any, req: any, res: any, peer: any, handler: any) {
  // New hosts authenticate required routes before dispatch. Only older hosts
  // need the legacy raw-request admission fallback.
  const admission = peer ? { peer } : ctx.connection.admit(req);
  if (admission.rejection) {
    res.writeHead(admission.rejection);
    res.end(admission.rejection === 401 ? "unauthorized" : "forbidden");
    return;
  }
  if (admission.peer.principal.kind !== "owner") {
    res.writeHead(403);
    res.end("forbidden");
    return;
  }
  return handler(req, res);
}

export const inject = [
  "webServer",
  "connection",
  "commands",
  "workspaceRegistry",
  "workingDirectory",
  "sessionController",
  "sessionQuery",
  "sessionPersistence",
  "sessions",
  "sessionProjections",
  "agentPresets",
  "tokenMeter",
  "agents",
  "llm",
  "attachments",
  "tools",
  "credentials",
  "settings",
  "profileContext",
];
export async function apply(ctx: any, config: { dataDir?: string } = {}) {
  const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
  const root = config.dataDir ?? join(homedir(), ".dsh", "hikwork");
  const store = new Store(root);
  const updates = new PluginUpdates(root, packageRoot, ctx.profileContext?.dir ?? join(homedir(), ".dsh", "profiles", "desktop"));
  await updates.init();
  ctx.effect(() => () => updates.stop());
  let codexSdk: CodexInputSdk | undefined;
  const resources=(process as NodeJS.Process & {resourcesPath?:string}).resourcesPath;
  const hostRequire=createRequire(resources ? join(resources,"app.asar","dsh","package.json") : import.meta.url);
  let appendRecord: CodexInputSdk["appendRecord"] | undefined;
  try {
    const session=await import(pathToFileURL(hostRequire.resolve("@deepseek-ai/dsh-session")).href);
    appendRecord=session.appendPluginRecord;
  } catch { /* DSH reports an unavailable record writer to the durable outbox at delivery. */ }
  if(resources && appendRecord)try {
    const llm=await import(pathToFileURL(hostRequire.resolve("@deepseek-ai/dsh-llm")).href);
    const agent=await import(pathToFileURL(hostRequire.resolve("@deepseek-ai/dsh-agent")).href);
    if (typeof agent.emitAgentEvent === "function") codexSdk = { ...llm, appendRecord, emitAgentEvent:agent.emitAgentEvent } as unknown as CodexInputSdk;
  } catch { /* Older SDKs retain DSH execution; Codex refuses without the native marker. */ }
  if (codexSdk) try {
    codexSdk.builtinModels = await loadBuiltinModels(hostRequire.resolve("@deepseek-ai/dsh-llm-pi-ai"));
  } catch { /* Explicit Responses profiles remain available without the optional catalog. */ }
  if (codexSdk) try {
    const references = await import(pathToFileURL(hostRequire.resolve("@deepseek-ai/dsh-session-reference")).href);
    codexSdk.parseSessionReferenceText = references.parseSessionReferenceText;
  } catch { /* Older SDKs can still run Codex conversations without references. */ }
  await ctx.sessionProjections.register(codexHeaderProjection);
  await ctx.sessionProjections.register(codexRecoveryProjection);
  await ctx.sessionProjections.register(cliTodosProjection);
  await ctx.sessionProjections.register(codexAdvisoriesProjection);
  await ctx.sessionProjections.register(codexMetricsProjection);
  await ctx.sessionProjections.register(conversationHarnessProjection);
  const codexRuntime = new CodexRuntime(root);
  const host = new DshHost(ctx, root, packageRoot,codexSdk,codexRuntime,appendRecord);
  ctx.effect(() => () => host.dispose());
  const credentials = dshCredentialEntries(ctx.credentials);
  const workbench = new Workbench(
    store,
    undefined,
    host,
    new Cloud(root),
    packageRoot,
    credentials,
  );
  await codexRuntime.cleanRequests();
  codexRuntime.workerWait = (session, canYield) => workbench.workerWaits.open(session, canYield);
  host.memoryTools = new MemoryTools(workbench, ctx);
  ctx.effect(() => () => host.memoryTools?.dispose());
  const gameStudioTools = new GameStudioTools({
    packageRoot,
    ctx,
    isAllowedAgent: id => host.isWorkspaceGameAgent(id),
    allowedRoots: async () => {
      const bound = workbench.s.projects
        .filter(p => !p.controller && p.target.kind === "local")
        .map(p => (p.target.kind === "local" ? p.target.path : ""))
        .filter(Boolean);
      const opened = (await workbench.localProjects().catch(() => [])).map(p => p.path);
      return [...new Set([...bound, ...opened])];
    },
    generateCodexAsset: (agent, input) => {
      const model = agent.model.current();
      return host.generateStudioAsset({ ...model, name: "Codex CLI", path: input.workDir }, input);
    },
    onStudioEvent: ev => workbench.gameCenter.recordStudioEvent(ev),
  });
  gameStudioTools.registerAll();
  ctx.effect(() => () => gameStudioTools.dispose());
  const gameCenterTools = new GameCenterTools({
    ctx,
    gameCenter: workbench.gameCenter,
    isAllowedAgent: id => host.isWorkspaceGameAgent(id),
  });
  gameCenterTools.registerAll();
  ctx.effect(() => () => gameCenterTools.dispose());
  host.gameWorkbenchMcp = async agent => createGameWorkbenchMcpService({
    agent,
    isAllowedAgent: id => host.isWorkspaceGameAgent(id),
    gameStudioTools,
    gameCenterTools,
  });
  let disposed=false;
  ctx.effect(() => () => { disposed=true; return workbench.stop(); });
  workbench.handoff = new ControllerHandoff(workbench);
  await workbench.init();
  await host.ready();
  if (disposed) return;
  const handler = createHandler(workbench, packageRoot, () => undefined, updates, codexRuntime);
  ctx.effect(() =>
    ctx.webServer.register({
      kind: "prefix", path: "/amr-test-work", auth: "required",
      handler: async (req: any, res: any, peer: any) => handleDshRouteRequest(ctx, req, res, peer, handler),
    }),
  );
  workbench.start();
}
