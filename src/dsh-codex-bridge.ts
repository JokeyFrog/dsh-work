import type { CodexRuntime } from "./codex-runtime.js";
import { mkdir, readFile, writeFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Host, Harness, ConversationHarness } from "./types.js";
import { CodexHarness, codexExecutable, type CodexRun } from "./codex-harness.js";
import { codexProfile, resolveCodexModel } from "./dsh-codex-model.js";
import { codexInput, codexUserMessage, type CodexInputSdk } from "./codex-input.js";
import { codexInteraction } from "./codex-interactions.js";
import { codexConversation } from "./codex-conversation.js";
import { CodexMirror } from "./codex-mirror.js";
import { codexSessionPolicy } from "./codex-policy.js";

type Resolver = Parameters<NonNullable<Host["bindProjectHarness"]>>[0];
type Policy = { sandbox: "read-only" | "workspace-write"; approvalPolicy: "never" };
type Selection = { harness: Harness; policy?: Policy; source?: "conversation"; sessionCreatedAt?: number };
type ThreadLink = { sessionId: string; sessionCreatedAt: number; threadId: string; nativeCursor: number; lastTurnId?: string; defaultEffort?: string | null };
type Active = {
  agent: any; position: { turn: number; step: number }; mirror: CodexMirror;
  ready: Promise<CodexRun>; control?: CodexRun; steering: Promise<void>; done: boolean;
  push: (value: any) => void; signal: AbortSignal; route: any; supportsImages: boolean; ended: boolean; steerError?: Error; nativeTurnId?: string;
  permissionAbort: AbortController; permissionChanged?: boolean;
};

/** DSH admits input and paints events; the unmodified Codex app-server owns the harness. */
export class DshCodexBridge {
  private resolveProject?: Resolver;
  private closed = false;
  private ports = new Map<any, () => Promise<void>>();
  readonly ready: Promise<void>;
  private noSavedSelection = new WeakSet<object>();
  private hints = new Map<string, Selection>();
  private uncertainSessions = new Set<string>();
  private active = new Map<string, Active>();
  private threads = new Map<string, ThreadLink>();
  private writes = new Map<string, Promise<void>>();
  private selections = new Map<string, Promise<void>>();
  private executing = new Map<string, Harness>();
  private inherited = new WeakMap<object, Harness>();
  constructor(
    private ctx: any, private root: string,
    private sdk?: CodexInputSdk,
    private runner = new CodexHarness(),
    private runtime?: CodexRuntime,
  ) {
    ctx.on("agent/created", async ({ agent }: any) => { this.defaultModel(agent); await this.attach(agent); });
    ctx.on("domain/changed", (change: any) => {
      if (change.domain !== "workspace" || change.table !== "workspaces" || change.operation !== "put") return;
      const project = this.resolveProject?.(String(change.key));
      if (!project) return;
      for (const id of change.value.sessionIds ?? []) {
        const agent = this.ctx.agents.get(id);
        if (!agent || this.inherited.has(agent.session) || this.hints.has(id)) continue;
        this.defaultModel(agent, project);
        if (this.inheritHarness(agent.session, project) === "codex") this.installPort(agent);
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
      const dispose = this.ports.get(agent); this.ports.delete(agent); if (dispose) void dispose();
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
    if (!agent?.send || this.closed || this.ports.has(agent) || this.ctx.agents.get(agent.id) !== agent) return;
    this.ports.set(agent, codexConversation(agent, this.ctx, this.sdk ?? { appendRecord() {} }, () => {
      this.defaultModel(agent);
      const selected = (this.hints.get(agent.id)?.harness ?? this.inheritHarness(agent.session, this.project(agent.id))) === "codex";
      return selected;
    }, request => this.execute(request), () => this.selections.has(agent.id)));
  }
  bind(resolve: Resolver) { this.resolveProject = resolve; }
  async dispose() {
    this.closed = true;
    const pending = [...this.ports.values()].map(dispose => dispose()); this.ports.clear();
    for (const run of this.active.values()) run.mirror.end(true);
    this.runner.dispose();
    await Promise.allSettled([this.ready, ...pending]);
    this.active.clear(); this.executing.clear();
  }
  uncertain(id: string) { return this.uncertainSessions.has(id); }
  async enabled(id: string) { await this.selections.get(id); return (await this.selection(id)).harness === "codex"; }
  async configure(id: string, harness: Harness, policy?: Policy) {
    if (harness === "codex" && (!this.sdk?.appendRecord || !this.sdk?.emitAgentEvent)) throw Error("当前 DSH SDK 不支持 Codex CLI，请更新 DSH");
    await this.saveSelection(id, { harness, ...(policy ? { policy } : {}) });
  }
  private async saveSelection(id: string, selection: Selection) {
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
        this.sdk?.appendRecord(agent.session, "plugin:amr-codex/selection", { harness: selection.harness });
    } catch (error) {
      const previous = this.hints.get(id);
      if (previous) await persist(previous);
      else await rm(file, {force:true});
      throw error;
    }
    this.hints.set(id, selection);
    if (selection.harness === "codex") this.installPort(agent);
    else if (agent) await this.removePort(agent);
  }
  private async removePort(agent: any) {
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
  async conversation(id: string): Promise<ConversationHarness | undefined> {
    if (!/^[\w-]{1,256}$/.test(id)) throw Error("执行对话标识无效");
    const project = this.project(id);
    if (!project) return;
    await this.selections.get(id);
    const selection = await this.selection(id);
    const source = this.hints.has(id) ? selection.source ?? "task" : "project";
    const running = this.ctx.agents.get(id)?.status === "running" || this.ctx.agents.get(id)?.phase?.kind === "maintenance" || this.active.has(id);
    const available: Harness[] = ["dsh"];
    let reason: string | undefined;
    if (source === "task") reason = "自动任务使用派发时的 CLI，不能在此切换";
    else if (!this.sdk?.emitAgentEvent || !this.sdk?.appendRecord) reason = "当前 DSH SDK 不支持 Codex CLI，请更新 DSH";
    else if (!codexProfile(this.ctx, this.model(id, project).provider)) reason = "当前对话模型不支持 Codex CLI，请在模型菜单中选择 Responses 协议模型";
    else {
      try { await this.requireCli(); available.push("codex"); }
      catch { reason = "请在工作台设置中安装或修复 Codex CLI"; }
    }
    return { harness: running ? this.executing.get(id) ?? selection.harness : selection.harness, source, running, available, ...(reason ? { reason } : {}) };
  }
  async selectConversation(id: string, harness: Harness): Promise<ConversationHarness> {
    if (!/^[\w-]{1,256}$/.test(id) || !["dsh", "codex"].includes(harness)) throw Error("执行对话或 CLI 无效");
    if (!this.project(id)) throw Error("仅支持本地业务项目的工作对话");
    if (!this.ctx.agents.get(id)) {
      if (!this.ctx.sessionController?.agents) throw Error("当前宿主无法打开此历史对话");
      const resolved = await this.ctx.sessionController.agents.resolveAgent(id);
      if ("error" in resolved) throw resolved.error;
    }
    if (this.selections.has(id)) throw Error("CLI 正在保存，请稍后重试");
    let release!: () => void;
    this.selections.set(id, new Promise<void>(resolve => { release = resolve; }));
    try {
      const project = this.project(id);
      if (!project) throw Error("仅支持本地业务项目的工作对话");
      const selection = await this.selection(id);
      if (this.hints.has(id) && selection.source !== "conversation") throw Error("自动任务使用派发时的 CLI，不能在此切换");
      if (harness === "codex") {
        if (!this.sdk?.emitAgentEvent || !this.sdk?.appendRecord) throw Error("当前 DSH SDK 不支持 Codex CLI");
        if (!codexProfile(this.ctx, this.model(id, project).provider)) throw Error("当前对话模型不支持 Codex CLI，请在模型菜单中选择 Responses 协议模型");
        await this.requireCli();
      }
      if (this.ctx.agents.get(id)?.status === "running" || this.ctx.agents.get(id)?.phase?.kind === "maintenance" || this.active.has(id)) throw Error("对话正在运行，请结束当前回合后切换 CLI");
      const agent = this.ctx.agents.get(id);
      const temporaryPort = harness === "codex" && agent && !this.ports.has(agent);
      if (temporaryPort) this.installPort(agent);
      try {
        await this.saveSelection(id, { harness, source: "conversation", sessionCreatedAt: agent?.session?.header.createdAt });
      } catch (error) {
        if (temporaryPort && this.hints.get(id)?.harness !== "codex") await this.removePort(agent);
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
    if ((this.hints.has(agent.id) && this.hints.get(agent.id)?.source !== "conversation") || agent.id.startsWith("session-codex-")) return;
    const events = agent.session?.snapshotEvents();
    this.inheritHarness(agent.session, project);
    // A native choice (even before the first send) and prior requests belong to
    // this conversation. Project settings only seed an untouched new session.
    if (!events || events.some((event: any) => event.type === "model/selection" || event.type === "request/header")) return;
    if (project) agent.model.select({
      provider: project.assistant.provider, model: project.assistant.model,
      ...(project.assistant.reasoningEffort ? { reasoningEffort: project.assistant.reasoningEffort } : {}),
    });
  }
  private inheritHarness(session: any, project: ReturnType<Resolver>): Harness {
    if (!session) return project?.harness ?? "dsh";
    const inherited = this.inherited.get(session);
    if (inherited) return inherited;
    // Resolve restored conversations from their durable execution history before
    // a new request/header is appended. Codex writes its start after that header.
    const previous = session.snapshotEvents?.().findLast((event: any) =>
      event.type === "request/header" || event.type === "plugin:amr-codex/start");
    const harness = previous ? previous.type === "plugin:amr-codex/start" ? "codex" : "dsh" : project?.harness ?? "dsh";
    // An unbound, empty session can still be attached to its project at first input.
    if (previous || project) this.inherited.set(session, harness);
    return harness;
  }
  private async thread(session: any): Promise<ThreadLink | undefined> {
    if(this.threads.get(session.id)?.sessionCreatedAt !== session.header.createdAt) this.threads.delete(session.id);
    if (!this.threads.has(session.id)) {
      try {
        const link = JSON.parse(await readFile(join(this.root,"codex-threads",session.id+".json"),"utf8"));
        if (link.sessionId !== session.id || typeof link.threadId !== "string" || !/^[\w-]{1,256}$/.test(link.threadId) || !Number.isSafeInteger(link.nativeCursor) || link.nativeCursor < -1) throw Error("Codex 线程映射无效");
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
        if (!["dsh", "codex"].includes(hint.harness)) throw Error("执行底座记录无效");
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
  private steer(run: Active) {
    const control=run.control;
    if(!control)return;
    run.steering = run.steering.then(async () => {
      if (run.done || run.ended || run.signal.aborted || !run.agent.inbox?.nextStep.length) return;
      const messages = [...run.agent.inbox.nextStep].filter(codexUserMessage);
      if (!messages.length) return;
      try {
        const input = await this.input(run.agent, run.route, messages, run.signal);
        if (input.images.length && !run.supportsImages) throw Error("DSH 项目模型未声明读图能力");
        await control.steer(input.prompt, input.images, input.orderedInputs);
        if(run.signal.aborted)return;
        // Keep input durable in the inbox until native admission succeeds. Commit the
        // transcript and only those pending identities together; later inputs stay queued.
        const pending=run.agent.inbox.nextStep;
        const removals=messages.map(message=>({message,index:pending.findIndex((m:any)=>m.id===message.id)}));
        if(removals.some(({message,index})=>index<0||JSON.stringify(pending[index])!==JSON.stringify(message))) throw Error("追加输入在准入期间发生变化，请核对原生对话");
        run.agent.session.append([
          ...messages.map(message=>["user/message",message,{surfaceOp:"append"}]),
          ...removals.sort((a,b)=>b.index-a.index).map(({index})=>["agent/inbox/spliced",{target:"next-step",start:index,removedCount:1,inserted:[]}]),
        ]);
        for(const message of messages)this.sdk?.emitAgentEvent?.(this.ctx,run.agent,"agent/inbox/claimed",{message,turn:run.position.turn});
        await this.ctx.sessions.flush(run.agent.session);
      } catch (error) {
        // A definite rejection after native completion stays pending for the next turn.
        if(run.ended&&(error as {code?:unknown}).code!==undefined)return;
        if (!run.signal.aborted) {
          this.uncertainSessions.add(run.agent.id);
          run.steerError=Error("Codex 追加输入未完成准入持久化，请核对对话；输入已保留");
          run.push({error:run.steerError});
          control();
        }
        throw error;
      }
    });
    void run.steering.catch(() => {});
  }
  async *execute(request: any) {
    await this.selections.get(request.sessionId);
    if (this.project(request.sessionId) && !this.hints.has(request.sessionId)) {
      await this.saveSelection(request.sessionId, { harness: "codex", source: "conversation", sessionCreatedAt: this.ctx.agents.get(request.sessionId)?.session?.header.createdAt });
    }
    this.executing.set(request.sessionId, "codex");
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
    const ownThread = await this.thread(agent.session);
    // A DSH fork copies an exact event prefix. Only a completed native checkpoint
    // may be forked; never import future native turns outside that visible prefix.
    const inherited = log.findLast((e: any) => e.type === "plugin:amr-codex/checkpoint" && e.data.sessionId !== agent.id && typeof e.data.lastTurnId === "string")?.data;
    const thread = ownThread ?? inherited;
    // A newly selected Codex starts from this turn's input. Its own thread owns
    // subsequent history; a DSH transcript is not a native Codex conversation.
    const cursor = log.findLast((e: any) => e.type === "turn/start")?.seq ?? -1;
    const messages = request.messages ?? log.filter((e: any) => e.type === "user/message" && e.seq > cursor).map((e: any) => e.data);
    const route={provider:request.provider,model:request.model};
    const input = await this.input(agent, route, messages, signal);
    if (input.images.length && !model.inputModalities?.includes("image")) throw Error("DSH 项目模型未声明读图能力");
    const events: any[] = [];
    let wake: (() => void) | undefined, finished = false;
    const push = (value: any) => { events.push(value); wake?.(); wake = undefined; };
    const mirror = new CodexMirror(agent.session, position, randomUUID(), this.sdk.appendRecord);
    let resolveReady!: (run: CodexRun) => void, rejectReady!: (error: unknown) => void;
    const ready = new Promise<CodexRun>((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
    const run: Active = { agent, position, mirror, signal, permissionAbort, push, route, supportsImages:model.inputModalities?.includes("image") ?? false, ended:false, done: false, ready, steering: Promise.resolve() };
    void run.ready.catch(() => {});
    this.active.set(agent.id, run);
    let control: CodexRun | undefined;
    try {
      const selection = await this.selection(agent.id);
      const started = this.runner.start({
        id: agent.id + "-" + randomUUID(), sessionId: this.sessionKey(agent), dshSessionId: agent.id, root: this.root,
        cwd: await this.ctx.workingDirectory.ensure(agent, signal), model, ...input, signal,
        policy: selection.policy ?? codexSessionPolicy(agent),
        ...(thread ? { thread: { id: thread.threadId, fork: thread.sessionId !== agent.id, lastTurnId:thread.lastTurnId, defaultEffort:thread.defaultEffort } } : {}),
        threadReady: async (threadId,defaultEffort) => {
          const link={sessionId:agent.id,sessionCreatedAt:agent.session.header.createdAt,threadId,defaultEffort,nativeCursor:log.at(-1)?.seq ?? -1,...(thread?.lastTurnId?{lastTurnId:thread.lastTurnId}:{})};
          await this.saveThread(link);
          mirror.threadId = threadId;
          try { this.sdk!.appendRecord(agent.session,"plugin:amr-codex/thread",{...position,...link}); } catch {}
          await this.ctx.sessions.flush(agent.session);
        },
        request: async (method, params, interactionSignal) => {
          try { return await codexInteraction(agent, method, params, interactionSignal); }
          catch (error) {
            if (!interactionSignal.aborted && !run.ended && !run.done && params.threadId === mirror.threadId &&
                ["ASK_ABORTED", "ASK_CANCELLED"].includes((error as {code?:string}).code ?? "")) agent.cancel({kind:"user"});
            throw error;
          }
        },
        notification: event => {
          const metrics = mirror.accept(event);
          if (event.method === "turn/completed" && event.params?.threadId === mirror.threadId) {run.ended=true;run.nativeTurnId = event.params?.turn?.id;}
          if (event.method === "turn/completed" && event.params?.threadId === mirror.threadId && event.params?.turn?.status === "interrupted" && !signal.aborted) agent.cancel({kind:"user"});
          if (!run.done && metrics?.usage) push({ type: "usage", usage: metrics.usage });
        },
        message() {},
        finished: async outcome => {
          if (finished) return;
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
