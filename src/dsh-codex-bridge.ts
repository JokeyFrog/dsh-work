import { codexCommandRequiresHistory, commandMessage, registerCodexCommands, queuedCodexCommand, type CodexSessionCommand } from "./codex-session-command.js";
import type { NativeMemoryService } from './native-memory-mcp.js';
import type { CodexRuntime } from "./codex-runtime.js";
import { mkdir, readFile, writeFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { Host, Harness, ConversationHarness, ConversationModelMenu } from "./types.js";
import { CodexHarness, codexExecutable, type CodexRun } from "./codex-harness.js";
import { cliModelCatalog, cliProfiles, modelMenuProviders, resolveCodexModel } from "./dsh-codex-model.js";
import { codexInput, codexUserMessage, switchHistory, type CodexInputSdk } from "./codex-input.js";
import { codexDiagnostic } from "./codex-diagnostics.js";
import { codexInteraction } from "./codex-interactions.js";
import { dshSessionBusy } from "./dsh-session-driver.js";
import { codexConversation } from "./codex-conversation.js";
import { DshCodexArchives } from "./dsh-codex-archives.js";
import { CodexMirror } from "./codex-mirror.js";
import { codexSessionPolicy } from "./codex-policy.js";

import { externalHarness, harnessIds, harnessNames, harnessProtocols } from "./harness-options.js";

type Resolver = Parameters<NonNullable<Host["bindProjectHarness"]>>[0];
type Policy = { sandbox: "read-only" | "workspace-write"; approvalPolicy: "never" };
type Selection = { harness: Harness; policy?: Policy; source?: "conversation"; sessionCreatedAt?: number };
type ThreadLink = { archiveState?: "pending" | "archived"; sessionId: string; sessionCreatedAt: number; threadId: string; nativeCursor: number; lastTurnId?: string; defaultEffort?: string | null };
const messageDigest = (message: any) => createHash("sha256").update(JSON.stringify(message)).digest("hex");

type Active = {
  agent: any; position: { turn: number; step: number }; mirror: CodexMirror;
  ready: Promise<CodexRun>; control?: CodexRun; steering: Promise<void>; done: boolean;
  push: (value: any) => void; signal: AbortSignal; route: any; supportsImages: boolean; ended: boolean; steerError?: Error; nativeTurnId?: string;
  command?: CodexSessionCommand;
  permissionAbort: AbortController; permissionChanged?: boolean;
};

/** DSH admits input and paints events; the unmodified Codex app-server owns the harness. */
export class DshCodexBridge {
  private archives: DshCodexArchives;
  private resolveProject?: Resolver;
  private closed = false;
  private commandDisposers = new Map<any, () => void>();
  private ports = new Map<any, ReturnType<typeof codexConversation>>();
  readonly ready: Promise<void>;
  private noSavedSelection = new WeakSet<object>();
  private hints = new Map<string, Selection>();
  private heldSteers = new WeakMap<object, Map<string, string>>();
  private uncertainSessions = new Set<string>();
  private active = new Map<string, Active>();
  private threads = new Map<string, ThreadLink>();
  private writes = new Map<string, Promise<void>>();
  private selections = new Map<string, Promise<void>>();
  private executing = new Map<string, Harness>();
  private inherited = new WeakMap<object, Harness>();
  private hasModelHistory = new WeakSet<object>();
  constructor(
    private ctx: any, private root: string,
    private sdk?: CodexInputSdk,
    private runner = new CodexHarness(),
    private runtime?: CodexRuntime,
    private memoryServices?: (agent: any, signal: AbortSignal) => Promise<NativeMemoryService[]>,
  ) {
    this.archives = new DshCodexArchives(ctx, root, (id, archived, current) => this.syncArchive(id, archived, current));
    ctx.on("agent/created", async ({ agent }: any) => { this.defaultModel(agent); await this.attach(agent); });
    ctx.on("domain/changed", (change: any) => {
      if (change.domain === "workspace" && change.table === "" && change.operation === "put" && Array.isArray(change.value?.archivedSessionIds))
        this.archives.committed(change.value.archivedSessionIds);
      if (change.domain !== "workspace" || change.table !== "workspaces" || change.operation !== "put") return;
      const project = this.resolveProject?.(String(change.key));
      if (!project) return;
      for (const id of change.value.sessionIds ?? []) {
        const agent = this.ctx.agents.get(id);
        if (!agent || this.inherited.has(agent.session) || this.hints.has(id)) continue;
        this.defaultModel(agent, project);
        if (externalHarness(this.inheritHarness(agent.session, project))) this.installPort(agent);
      }
    });
    this.ready = this.refreshAgents();
    ctx.on("agent/inbox/inserted", ({ agent }: any) => {
      const run = this.active.get(agent.id);
      if (run && !run.done) { this.steer(run); return; }
      this.defaultModel(agent);
    });
    ctx.on("agent/status", ({ agent, status }: any) => {
      if (status === "idle") this.executing.delete(agent.id);
    });
    ctx.on("session/event", (session: any, event: any) => {
      if (event.type === "sandbox/mode" || event.type === "approval/policy") {
        const agent = this.ctx.agents.get(session.id);
        if (agent?.session !== session) return;
        // A preset publishes both knobs synchronously. Never append during publication.
        queueMicrotask(() => {
          if (this.hints.get(session.id)?.policy) return; // Explicit unattended-task boundary.
          const active = this.active.get(session.id);
          if (active && active.agent.session === session && !active.done) {
            active.permissionChanged = true;
            active.permissionAbort.abort();
          }
          // New permissions must not reattach to an old privileged terminal process.
          this.runner.release(this.sessionKey(agent));
        });
        return;
      }
      const run = this.active.get(session.id);
      if (!run || run.agent.session !== session) return;
      if (event.type === "assistant/message" && run.done) {
        // Session publication forbids reentrant appends, including plugin records.
        queueMicrotask(() => {
          run.mirror.settle(event);
          const link = this.threads.get(session.id);
          if (link) {
            const checkpoint={...link,nativeCursor:event.seq,...(run.nativeTurnId?{lastTurnId:run.nativeTurnId}:{})};
            void this.saveThread(checkpoint).catch(() => { this.uncertainSessions.add(session.id); });
            try { this.sdk?.appendRecord(session,"plugin:amr-codex/checkpoint",{...run.position,...checkpoint}); } catch {}
          }
        });
      }
      if (event.type === "turn/end") queueMicrotask(() => {
        run.mirror.end(event.data.reason?.kind !== "completed");
        if (this.active.get(session.id) === run) this.active.delete(session.id);
      });
    });
    ctx.on("agent/disposed", ({ agent }: any) => {
      const run = this.active.get(agent.id);
      if (run && run.agent === agent) { run.mirror.end(true); void run.ready.then(stop => stop(), () => {}); this.active.delete(agent.id); }
      this.runner.release(this.sessionKey(agent));
      this.executing.delete(agent.id);
      void this.removePort(agent);
    });
  }
  private async attach(agent: any) {
    if (!agent.send) return;
    if (await this.enabled(agent.id)) this.installPort(agent);
  }
  async refreshAgents(workspaceId?: string) {
    const workspace = workspaceId && this.ctx.workspaceRegistry?.list().find((w: any) => String(w.id) === workspaceId);
    for (const agent of this.ctx.agents?.list?.() ?? []) {
      if (workspaceId && !workspace?.sessionIds.includes(agent.id)) continue;
      try {
        this.defaultModel(agent);
        await this.attach(agent);
      } catch (error) { this.ctx.logger?.warn?.('会话 CLI 设置无法加载', String(error)); }
    }
  }
  private installPort(agent: any) {
    if (!agent?.send || this.closed || this.ctx.agents.get(agent.id) !== agent) return;
    const harness = () => this.hints.get(agent.id)?.harness ?? this.inheritHarness(agent.session, this.project(agent.id));
    const choice = this.hints.get(agent.id);
    if (harness() === "codex" && (!choice || choice.source === "conversation")) {
      const registry = agent.ctx?.get?.("commands");
      if (registry && !this.commandDisposers.has(agent)) this.commandDisposers.set(agent,
        registerCodexCommands(registry, (caller, command, id, signal) => this.submitCommand(caller, command, id, signal)));
    } else this.removeCommands(agent);
    if (this.ports.has(agent)) return;
    const port = codexConversation(agent, this.ctx, this.sdk ?? { appendRecord() {} }, () => {
      this.defaultModel(agent);
      return externalHarness(harness());
    }, request => this.execute(request, harness()), () => this.selections.has(agent.id), () => harnessNames[harness()], () => {
      const choice = this.hints.get(agent.id);
      if (choice?.source === "conversation" && externalHarness(choice.harness))
        this.checkModelProtocol(choice.harness, agent.model.current());
    }, message => this.steerHeld(agent.session, message));
    this.ports.set(agent, port);
  }
  bind(resolve: Resolver) { this.resolveProject = resolve; }
  async dispose() {
    this.closed = true;
    for (const agent of this.commandDisposers.keys()) this.removeCommands(agent);
    const pending = [...this.ports.values()].map(dispose => dispose()); this.ports.clear();
    for (const run of this.active.values()) run.mirror.end(true);
    this.runner.dispose();
    await Promise.allSettled([this.ready, this.archives.dispose(), ...pending]);
    this.active.clear(); this.executing.clear();
  }
  uncertain(id: string) { return this.uncertainSessions.has(id); }
  async enabled(id: string) { await this.selections.get(id); return externalHarness((await this.selection(id)).harness); }
  async configure(id: string, harness: Harness, policy?: Policy) {
    if (externalHarness(harness) && (!this.sdk?.appendRecord || !this.sdk?.emitAgentEvent)) throw Error("当前 DSH SDK 不支持 " + harnessNames[harness] + "，请更新 DSH");
    await this.saveSelection(id, { harness, ...(policy ? { policy } : {}) });
  }
  private async saveSelection(id: string, selection: Selection, inheritHistory = false) {
    if (!/^[\w-]+$/.test(id)) throw Error("执行对话标识无效");
    const folder = join(this.root, "harness-sessions");
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const file = join(folder, id + ".json"), temporary = file + "." + randomUUID() + ".tmp";
    const agent = this.ctx.agents?.get(id);
    const persist = async (value: Selection) => {
      await writeFile(temporary, JSON.stringify(value), {mode:0o600});
      await rename(temporary, file);
    };
    await persist(selection);
    try {
      if (agent?.session && selection.source === "conversation")
        this.sdk?.appendRecord(agent.session, "plugin:amr-codex/selection", { harness: selection.harness, ...(inheritHistory ? { inheritHistory } : {}) });
    } catch (error) {
      const previous = this.hints.get(id);
      if (previous) await persist(previous);
      else await rm(file, {force:true});
      throw error;
    }
    this.hints.set(id, selection);
    if (externalHarness(selection.harness)) this.installPort(agent);
    else if (agent) await this.removePort(agent);
  }
  private removeCommands(agent: any) {
    this.commandDisposers.get(agent)?.();
    this.commandDisposers.delete(agent);
  }
  private async removePort(agent: any) {
    this.removeCommands(agent);
    const dispose = this.ports.get(agent);
    if (!dispose) return;
    this.ports.delete(agent);
    await dispose();
  }
  private async requireCli() {
    if (!this.runtime) return codexExecutable(this.root);
    const cli = await this.runtime.cliStatus();
    if (cli.health !== "ready") throw Error("请在工作台设置中安装或修复 Codex CLI");
    return cli.path;
  }
  private checkModelProtocol(harness: "codex", model: {provider: string; model: string}) {
    const protocol = "openai-responses";
    if (cliProfiles(this.ctx, this.sdk?.builtinModels)(model.provider, model.model)?.api !== protocol)
      throw Error("当前对话模型不支持 " + harnessNames[harness] + "，请在模型菜单中选择 " + harnessProtocols[harness] + " 协议模型");
  }
  private async openConversation(id: string) {
    if (!this.ctx.agents.get(id)) {
      if (!this.ctx.sessionController?.agents) throw Error("当前宿主无法打开此历史对话");
      const resolved = await this.ctx.sessionController.agents.resolveAgent(id);
      if ("error" in resolved) throw resolved.error;
    }
  }
  private async menuContext(id: string) {
    if (!/^[\w-]{1,256}$/.test(id)) throw Error("执行对话标识无效");
    const project = this.project(id);
    if (!project) return;
    await this.openConversation(id);
    await this.selections.get(id);
    const selection = await this.selection(id);
    const source = this.hints.has(id) ? selection.source ?? "task" : "project";
    const running = dshSessionBusy(this.ctx.agents.get(id)) || this.active.has(id);
    const harness = running ? this.executing.get(id) ?? selection.harness : selection.harness;
    return { project, harness, source, running } as const;
  }
  async conversationModelMenu(id: string): Promise<ConversationModelMenu | undefined> {
    const context = await this.menuContext(id);
    if (!context) return;
    const { harness, source } = context;
    if (!externalHarness(harness) || source === "task" || !this.sdk?.emitAgentEvent ||
        !this.sdk?.appendRecord || !this.ctx.sessionController?.modelCatalog) return { harness };
    return { harness, providers: modelMenuProviders(this.ctx, harness, this.sdk.builtinModels) };
  }
  async conversation(id: string, forHarness?: Harness | "current" | "selection"): Promise<ConversationHarness | undefined> {
    const context = await this.menuContext(id);
    if (!context) return;
    const { project, harness, source, running } = context;
    if (forHarness === "selection" || running) return {
      harness, source, running, available: [],
      ...(source === "task" ? { reason: "自动任务使用派发时的 CLI，不能在此切换" } : {}),
    };
    const available: Harness[] = ["dsh"];
    const requiresModel: Harness[] = [];
    const modelChoices: NonNullable<ConversationHarness["modelChoices"]> = {};
    let reason: string | undefined;
    if (source === "task") reason = "自动任务使用派发时的 CLI，不能在此切换";
    else if (!this.sdk?.emitAgentEvent || !this.sdk?.appendRecord) reason = "当前 DSH SDK 不支持外部 CLI，请更新 DSH";
    else {
      const { provider, model } = this.model(id, project);
      const profile = cliProfiles(this.ctx, this.sdk?.builtinModels)(provider, model);
      const candidates = (["codex"] as const).map(candidate => ({
        candidate, compatible: profile?.api === "openai-responses",
      })).filter(({ compatible }) => compatible || (this.ctx.sessionController?.modelCatalog && !running));
      const probes = await Promise.allSettled(candidates.map(() => this.requireCli()));
      for (const [index, probe] of probes.entries()) {
        const { candidate, compatible } = candidates[index]!;
        if (probe.status === "rejected") reason = (probe.reason as Error).message;
        else (compatible ? available : requiresModel).push(candidate);
      }
      const target = forHarness === "current" ? harness : forHarness;
      if (externalHarness(target) && this.ctx.sessionController?.modelCatalog &&
          (forHarness === "current" || requiresModel.includes(target))) {
        const catalog = await cliModelCatalog(this.ctx, this.sdk?.builtinModels);
        modelChoices[target] = catalog.filter(m => m.harnesses?.includes(target))
          .map(({ provider, providerName, id, name }) => ({ provider, providerName, id, name }));
      }
      if (available.length === 1 && !requiresModel.length && !reason)
        reason = "请配置 Responses 协议模型并安装 Codex CLI";
    }
    const hasCodexThread = (forHarness === "codex" || (harness !== "codex" && requiresModel.includes("codex"))) && this.ctx.agents.get(id)?.session?.snapshotEvents?.().some((e: any) => e.type === "plugin:amr-codex/thread");
    return { ...(hasCodexThread ? { hasCodexThread } : {}), harness, source, running, available, ...(requiresModel.length ? { requiresModel } : {}), ...(Object.keys(modelChoices).length ? { modelChoices } : {}), ...(reason ? { reason } : {}) };
  }
  async submitCommand(agent: any, command: CodexSessionCommand, commandId: string, signal: AbortSignal) {
    const choice = await this.selection(agent.id);
    signal.throwIfAborted();
    if (this.closed || !this.project(agent.id) || !this.ports.has(agent) || this.ctx.agents.get(agent.id) !== agent ||
        choice.harness !== "codex" || this.hints.has(agent.id) && choice.source !== "conversation")
      throw Error("此命令用于手动 Codex 项目对话");
    if (this.selections.has(agent.id) || dshSessionBusy(agent) || agent.inbox.hasPending)
      throw Error("请在当前回合与队列完成后使用此命令");
    if (codexCommandRequiresHistory(command) && (!agent.session.snapshotEvents().some((e: any) => e.type === "plugin:amr-codex/checkpoint") ||
        switchHistory(agent.session, "codex", true)))
      throw Error("请先在当前 Codex 线程完成一轮对话");
    agent.followup(commandMessage(command, commandId));
  }
  async selectConversation(id: string, harness: Harness, model?: { provider: string; model: string }): Promise<ConversationHarness> {
    if (!/^[\w-]{1,256}$/.test(id) || !harnessIds.includes(harness)) throw Error("执行对话或 CLI 无效");
    if (!this.project(id)) throw Error("仅支持本地业务项目的工作对话");
    await this.openConversation(id);
    if (this.selections.has(id)) throw Error("CLI 正在保存，请稍后重试");
    let release!: () => void;
    this.selections.set(id, new Promise<void>(resolve => { release = resolve; }));
    try {
      const project = this.project(id);
      if (!project) throw Error("仅支持本地业务项目的工作对话");
      const selection = await this.selection(id);
      if (this.hints.has(id) && selection.source !== "conversation") throw Error("自动任务使用派发时的 CLI，不能在此切换");
      const agent = this.ctx.agents.get(id);
      const running = () => dshSessionBusy(agent) || this.active.has(id);
      if (running()) throw Error("对话正在运行，请结束当前回合后切换 CLI");
      if (agent?.inbox?.nextTurn?.some((m: any) => queuedCodexCommand(agent.session, m)))
        throw Error("请先完成或移除待执行的 Codex 命令");
      if (harness === "dsh" && this.ports.has(agent) && agent.inbox?.nextStep?.some((m: any) => this.steerHeld(agent.session, m)))
        throw Error("队列中有未发送或回执待核对的 Codex 输入。请先编辑或移除对应输入，再切换到 DSH。");
      if (model) {
        if (!externalHarness(harness)) throw Error("仅外部 CLI 支持在切换时选择兼容模型");
        const catalog = await cliModelCatalog(this.ctx, this.sdk?.builtinModels);
        if (!catalog.some(m => m.provider === model.provider && m.id === model.model && m.harnesses?.includes(harness)))
          throw Error("所选模型已不可用，请重新选择兼容模型");
      }
      if (externalHarness(harness)) {
        if (!this.sdk?.emitAgentEvent || !this.sdk?.appendRecord) throw Error("当前 DSH SDK 不支持 " + harnessNames[harness]);
        if (model || !this.ctx.sessionController?.modelCatalog) this.checkModelProtocol(harness, model ?? this.model(id, project));
        await this.requireCli();
      }
      if (running()) throw Error("对话正在运行，请结束当前回合后切换 CLI");
      const previousModel = this.model(id, project);
      const temporaryPort = externalHarness(harness) && agent && !this.ports.has(agent);
      if (temporaryPort) this.installPort(agent);
      try {
        if (model) agent.model.select(model);
        await this.saveSelection(id, { harness, source: "conversation", sessionCreatedAt: agent?.session?.header.createdAt }, selection.harness !== harness);
      } catch (error) {
        if (model) agent.model.select(previousModel);
        if (temporaryPort && !externalHarness(this.hints.get(id)?.harness)) await this.removePort(agent);
        throw error;
      }
    } finally { this.selections.delete(id); release(); }
    return (await this.conversation(id))!;
  }
  private project(id: string) {
    const workspace = this.ctx.workspaceRegistry?.list().find((w: any) => w.sessionIds?.includes(id));
    return workspace && this.resolveProject?.(String(workspace.id));
  }
  private model(id: string, project: NonNullable<ReturnType<Resolver>>) {
    return this.ctx.agents.get(id)?.model.current?.() ?? project.assistant;
  }
  private defaultModel(agent: any, project = this.project(agent.id)) {
    if ((this.hints.has(agent.id) && this.hints.get(agent.id)?.source !== "conversation") || /^session-codex-/.test(agent.id)) return;
    if (this.hasModelHistory.has(agent.session)) return;
    const events = agent.session?.snapshotEvents();
    this.inheritHarness(agent.session, project, events);
    // A native choice (even before the first send) and prior requests belong to
    // this conversation. Project settings only seed an untouched new session.
    if (!events) return;
    if (events.some((event: any) => event.type === "model/selection" || event.type === "request/header")) {
      if (this.inherited.has(agent.session)) this.hasModelHistory.add(agent.session);
      return;
    }
    if (project) agent.model.select({
      provider: project.assistant.provider, model: project.assistant.model,
      ...(project.assistant.reasoningEffort ? { reasoningEffort: project.assistant.reasoningEffort } : {}),
    });
  }
  private inheritHarness(session: any, project: ReturnType<Resolver>, events?: readonly any[]): Harness {
    if (!session) return project?.harness ?? "dsh";
    const inherited = this.inherited.get(session);
    if (inherited) return inherited;
    // Resolve restored conversations from their durable execution history before
    // a new request/header is appended. Codex writes its start after that header.
    const previous = (events ?? session.snapshotEvents?.())?.findLast((event: any) =>
      event.type === "request/header" || event.type === "plugin:amr-codex/start");
    const harness = previous ? previous.type === "plugin:amr-codex/start" ? "codex" : "dsh" : project?.harness ?? "dsh";
    // An unbound, empty session can still be attached to its project at first input.
    if (previous || project) this.inherited.set(session, harness);
    return harness;
  }
  private async syncArchive(id: string, archived: boolean, current: () => boolean) {
    if (archived && this.ctx.agents?.get?.(id)?.status === "running") throw Error("等待 DSH 结束当前回合");
    await this.writes.get(id)?.catch(() => {});
    const live = this.ctx.sessions?.get?.(id);
    const session = live ?? await this.ctx.sessionPersistence?.stat?.(id, { signal: AbortSignal.timeout(15_000) });
    if (!Number.isSafeInteger(session?.header?.createdAt) || (session.header.id ?? session.id) !== id) return;
    const link = await this.thread({ id, header: session.header });
    if (!link || !current() || (archived ? link.archiveState === "archived" : !link.archiveState)) return;
    // Record intent before the RPC so a crash between native and DSH writes is recoverable.
    if (link.archiveState !== "pending") await this.saveThread({ ...link, archiveState: "pending" });
    if (!current()) return;
    await this.runner.setArchived(this.root, `${id}:${link.sessionCreatedAt}`, link.threadId, archived);
    await this.saveThread({ ...link, archiveState: archived ? "archived" : undefined });
  }
  private async thread(session: any): Promise<ThreadLink | undefined> {
    if(this.threads.get(session.id)?.sessionCreatedAt !== session.header.createdAt) this.threads.delete(session.id);
    if (!this.threads.has(session.id)) {
      try {
        const link = JSON.parse(await readFile(join(this.root,"codex-threads",session.id+".json"),"utf8"));
        if (link.sessionId !== session.id || typeof link.threadId !== "string" || !/^[\w-]{1,256}$/.test(link.threadId) || !Number.isSafeInteger(link.nativeCursor) || link.nativeCursor < -1) throw Error("Codex 线程映射无效");
        if (link.archiveState !== undefined && !["pending", "archived"].includes(link.archiveState)) throw Error("Codex 线程归档记录无效");
        if (link.defaultEffort !== undefined && link.defaultEffort !== null && typeof link.defaultEffort !== "string") throw Error("Codex 默认思考等级记录无效");
        if (link.lastTurnId !== undefined && (typeof link.lastTurnId !== "string" || !/^[\w-]{1,256}$/.test(link.lastTurnId))) throw Error("Codex 回合映射无效");
        if (link.sessionCreatedAt === session.header.createdAt) this.threads.set(session.id, link);
      } catch(error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
    return this.threads.get(session.id);
  }
  private saveThread(link: ThreadLink) {
    this.threads.set(link.sessionId, link);
    const next = (this.writes.get(link.sessionId) ?? Promise.resolve()).catch(() => {}).then(async () => {
      const folder=join(this.root,"codex-threads");
      await mkdir(folder,{recursive:true,mode:0o700});
      const file=join(folder,link.sessionId+".json"), temporary=file+"."+randomUUID()+".tmp";
      await writeFile(temporary,JSON.stringify(link),{mode:0o600});await rename(temporary,file);
    });
    this.writes.set(link.sessionId,next);
    void next.catch(() => {
      if (this.threads.get(link.sessionId) === link) this.threads.delete(link.sessionId);
      if (this.writes.get(link.sessionId) === next) this.writes.delete(link.sessionId);
    });
    return next;
  }
  private async selection(id: string): Promise<Selection> {
    const session = this.ctx.agents?.get(id)?.session ?? this.ctx.sessions?.get?.(id);
    const current = this.hints.get(id);
    const matches = (hint: Selection) => hint.sessionCreatedAt === undefined || !session || hint.sessionCreatedAt === session.header.createdAt;
    if (current && !matches(current)) this.hints.delete(id);
    if (!this.hints.has(id) && (!session || !this.noSavedSelection.has(session))) {
      try {
        const hint = JSON.parse(await readFile(join(this.root, "harness-sessions", id + ".json"), "utf8"));
        if (!harnessIds.includes(hint.harness)) throw Error("执行底座记录无效");
        if ((hint.source !== undefined && hint.source !== "conversation") || (hint.source === "conversation" && hint.policy)) throw Error("执行底座来源无效");
        if (hint.sessionCreatedAt !== undefined && (!Number.isSafeInteger(hint.sessionCreatedAt) || hint.sessionCreatedAt < 0)) throw Error("执行对话创建时间无效");
        if (hint.policy && (!["read-only", "workspace-write"].includes(hint.policy.sandbox) || hint.policy.approvalPolicy !== "never")) throw Error("执行权限记录无效");
        if (matches(hint)) this.hints.set(id, hint);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        if (session) this.noSavedSelection.add(session);
      }
    }
    return this.hints.get(id) ?? { harness: this.executing.get(id) ?? this.inheritHarness(
      session, this.project(id),
    ) };
  }
  private sessionKey(agent: any) { return `${agent.id}:${agent.session.header.createdAt}`; }
  private input(agent: any, route: any, messages: any[], signal: AbortSignal) {
    if (!this.sdk && messages.some(m => m.content?.some((b: any) => b.type === "file" || b.type === "image"))) throw Error("当前 DSH SDK 缺少 Codex 附件投影接口");
    return codexInput(this.ctx, messages, route, signal, { agent, parse: this.sdk?.parseSessionReferenceText });
  }
  private async turnInput(agent: any, harness: "codex", resume: boolean, route: any, messages: any[], signal: AbortSignal) {
    const input = await this.input(agent, route, messages, signal);
    const history = this.hints.get(agent.id)?.source === "conversation" ? switchHistory(agent.session, harness, resume) : undefined;
    if (history) {
      input.prompt = history + "\n\n" + input.prompt;
      input.orderedInputs.unshift({ type: "text", text: history, text_elements: [] });
      for (const file of input.attachments) file.index++;
    }
    return { ...input, resumeAfterSwitch: history !== undefined };
  }
  private heldMessages(session: any) {
    let held = this.heldSteers.get(session);
    if (!held) {
      held = new Map<string, string>();
      for (const event of session.snapshotEvents()) {
        if (event.type === "plugin:amr-codex/input-error" && event.data.owner === session.id)
          held.set(event.data.messageId, event.data.digest);
      }
      this.heldSteers.set(session, held);
    }
    return held;
  }
  private steerHeld(session: any, message: any) {
    const digest = this.heldMessages(session).get(message.id);
    return digest !== undefined && digest === messageDigest(message);
  }
  private holdSteer(run: Pick<Active, "agent" | "position">, message: any, explanation: string) {
    const session = run.agent.session;
    const digest = messageDigest(message);
    this.heldMessages(session).set(message.id, digest);
    try {
      this.sdk!.appendRecord(session, "plugin:amr-codex/input-error", {
        ...run.position, owner: session.id, messageId: message.id, digest, message: explanation,
      });
    } catch { /* A failed display record must not interrupt the running turn or its remaining inputs. */ }
  }
  private steer(run: Active) {
    if (run.command) return;
    const control = run.control;
    if (!control) return;
    run.steering = run.steering.then(() => this.drainSteers(run, () => run.done || run.ended,
      input => control.steer(input.prompt, input.images, input.orderedInputs), error => {
        run.steerError = error;
        run.push({ error });
        control();
      }));
    void run.steering.catch(() => {});
  }
  private async drainSteers(run: Pick<Active, "agent" | "position" | "route" | "signal" | "supportsImages">,
    ended: () => boolean, send: (input: Awaited<ReturnType<typeof codexInput>>) => Promise<unknown>, fail: (error: Error) => void) {
    const { agent, signal } = run;
    for (const message of [...agent.inbox.nextStep].filter(codexUserMessage)) {
      if (ended() || signal.aborted) return;
      if (this.steerHeld(agent.session, message)) continue;
      const currentIndex = () => agent.inbox.nextStep.findIndex((m: any) =>
        m.id === message.id && JSON.stringify(m) === JSON.stringify(message));
      let input;
      try {
        input = await this.input(agent, run.route, [message], signal);
        if (input.images.length && !run.supportsImages) throw Error("DSH 项目模型未声明读图能力");
      } catch (error) {
        if (signal.aborted || currentIndex() < 0) continue;
        const detail = codexDiagnostic(error instanceof Error ? error.message : error, [], 512);
        this.holdSteer(run, message, "追加输入未发送，已保留在队列。请修正后重发。" + detail);
        continue;
      }
      if (ended() || signal.aborted || currentIndex() < 0) continue;
      try {
        await send(input);
        const index = currentIndex();
        if (index < 0) throw Error("追加输入在准入期间发生变化");
        agent.session.append([
          ["user/message", message, { surfaceOp: "append" }],
          ["agent/inbox/spliced", { target: "next-step", start: index, removedCount: 1, inserted: [] }],
        ]);
        this.sdk?.emitAgentEvent?.(this.ctx, agent, "agent/inbox/claimed", { message, turn: run.position.turn });
        await this.ctx.sessions.flush(agent.session);
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code === "CODEX_TURN_ENDED" || code === "TURN_ENDED") return;
        if (code === "INPUT_UNSENT") {
          if (!signal.aborted && currentIndex() >= 0)
            this.holdSteer(run, message, "追加输入未发送，附件准备失败。请修正后重发。");
          continue;
        }
        this.holdSteer(run, message, "追加输入已发出，回执待核对。请先检查原生对话记录，再决定是否重发。");
        if (!signal.aborted) {
          this.uncertainSessions.add(agent.id);
          fail(Error("追加输入未完成准入持久化，请核对对话记录"));
        }
        throw error;
      }
    }
  }
  async *execute(request: any, harness: Harness = "codex"): AsyncGenerator<any> {
    await this.selections.get(request.sessionId);
    if (this.project(request.sessionId) && !this.hints.has(request.sessionId)) {
      await this.saveSelection(request.sessionId, { harness, source: "conversation", sessionCreatedAt: this.ctx.agents.get(request.sessionId)?.session?.header.createdAt });
    }
    this.executing.set(request.sessionId, harness);
    if (!this.sdk?.appendRecord) throw Error("当前 DSH SDK 缺少 Codex 原生聊天记录接口");
    const agent = this.ctx.agents.get(request.sessionId);
    if (!agent) throw Error("Codex CLI 对话已关闭");
    const permissionAbort = new AbortController();
    const signal = AbortSignal.any([request.signal ?? new AbortController().signal, permissionAbort.signal]);
    signal.throwIfAborted();
    this.uncertainSessions.delete(agent.id);
    const model = await resolveCodexModel(this.ctx, { ...request, name: "Codex CLI", path: this.root });
    const log = agent.session.snapshotEvents();
    const position = log.findLast((e: any) => e.type === "step/start")?.data;
    if (!position) throw Error("Codex 原生对话缺少步骤边界");
    await this.writes.get(agent.id);
    await this.archives.wait(agent.id);
    if (this.ctx.workspaceRegistry?.archivedSessionIds?.includes(agent.id)) throw Error("DSH 对话已归档，请先恢复对话");
    const ownThread = await this.thread(agent.session);
    if (ownThread?.archiveState) {
      await this.archives.restoreForTurn(agent.id);
      if ((await this.thread(agent.session))?.archiveState) throw Error("Codex 原线程尚未恢复，请检查 CLI 后重试");
    }
    // A DSH fork copies an exact event prefix. Only a completed native checkpoint
    // may be forked; never import future native turns outside that visible prefix.
    const inherited = log.findLast((e: any) => e.type === "plugin:amr-codex/checkpoint" && e.data.sessionId !== agent.id && typeof e.data.lastTurnId === "string")?.data;
    const thread = ownThread ?? inherited;
    const cursor = log.findLast((e: any) => e.type === "turn/start")?.seq ?? -1;
    const messages = request.messages ?? log.filter((e: any) => e.type === "user/message" && e.seq > cursor).map((e: any) => e.data);
    const route={provider:request.provider,model:request.model};
    const input = await this.turnInput(agent, "codex", !!thread, route, messages, signal);
    if (input.images.length && !model.inputModalities?.includes("image")) throw Error("DSH 项目模型未声明读图能力");
    const events: any[] = [];
    let wake: (() => void) | undefined, finished = false;
    const push = (value: any) => { events.push(value); wake?.(); wake = undefined; };
    const mirror = new CodexMirror(agent.session, position, randomUUID(), this.sdk.appendRecord, Object.values(model.headers));
    let resolveReady!: (run: CodexRun) => void, rejectReady!: (error: unknown) => void;
    const ready = new Promise<CodexRun>((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
    const run: Active = { agent, position, mirror, signal, permissionAbort, push, route, supportsImages:model.inputModalities?.includes("image") ?? false, ended:false, done: false, ready, steering: Promise.resolve(), command: request.command };
    void run.ready.catch(() => {});
    this.active.set(agent.id, run);
    let control: CodexRun | undefined;
    try {
      const selection = await this.selection(agent.id);
      const memory = !selection.policy && this.project(agent.id) ? await this.memoryServices?.(agent, signal) : undefined;
      const started = this.runner.start({
        memory, command: request.command,
        id: agent.id + "-" + randomUUID(), sessionId: this.sessionKey(agent), dshSessionId: agent.id, root: this.root,
        cwd: await this.ctx.workingDirectory.ensure(agent, signal), model, ...input, signal,
        policy: selection.policy ?? codexSessionPolicy(agent),
        ...(thread ? { thread: { id: thread.threadId, fork: thread.sessionId !== agent.id, lastTurnId:thread.lastTurnId, defaultEffort:thread.defaultEffort } } : {}),
        threadReady: async (threadId,defaultEffort) => {
          const link={sessionId:agent.id,sessionCreatedAt:agent.session.header.createdAt,threadId,defaultEffort,nativeCursor:log.at(-1)?.seq ?? -1,...(thread?.lastTurnId?{lastTurnId:thread.lastTurnId}:{})};
          await this.saveThread(link);
          mirror.threadId = threadId;
          try { this.sdk!.appendRecord(agent.session,"plugin:amr-codex/thread",{...position,...link,manual:selection.source === "conversation"}); } catch {}
          await this.ctx.sessions.flush(agent.session);
        },
        request: async (method, params, interactionSignal) => {
          try { return await codexInteraction(agent, method, params, interactionSignal); }
          catch (error) {
            if (!interactionSignal.aborted && !run.ended && !run.done && params?.threadId === mirror.threadId &&
                ["ASK_ABORTED", "ASK_CANCELLED"].includes((error as {code?:string}).code ?? "")) agent.cancel({kind:"user"});
            throw error;
          }
        },
        notification: event => {
          const metrics = mirror.accept(event);
          if (!run.done && metrics?.usage) push({ type: "usage", usage: metrics.usage });
        },
        message() {},
        finished: async (outcome, nativeTurn) => {
          if (finished) return;
          run.ended = true;
          if (nativeTurn) run.nativeTurnId = nativeTurn.id;
          if (nativeTurn?.status === "interrupted" && !run.steerError && !signal.aborted) agent.cancel({kind:"user"});
          await run.steering.catch(()=>{});
          run.done = finished = true;
          if(run.steerError)outcome={state:"unknown",error:run.steerError.message};
          if(run.permissionChanged)outcome={...outcome,state:outcome.state==="unknown"?"unknown":"failed",error:"对话权限已变更，Codex 旧回合已请求中断；请核对原生执行回执后继续，新回合将使用当前权限"};
          mirror.end(outcome.state !== "done");
          if (outcome.state === "unknown") this.uncertainSessions.add(agent.id);
          if (outcome.state === "done") {
            push({ type: "block-end", index: 0, block: { type: "text", text: outcome.result ?? "" } });
            push({ type: "finish", reason: { kind: "stop" } });
          } else push({ error: Error(outcome.error ?? "Codex CLI 未正常完成") });
        },
      });
      void started.then(resolveReady, rejectReady);
      control = await run.ready;
      run.control=control;
      this.steer(run);
      while (true) {
        while (events.length) { const event = events.shift(); if (event.error) throw event.error; yield event; }
        if (finished) break;
        await new Promise<void>(resolve => { wake = resolve; });
      }
    } finally {
      control?.();
      if (control) await control.settled;
      mirror.flush();
      if (!finished) { run.done = true; mirror.end(true); this.active.delete(agent.id); }
    }
  }
}
