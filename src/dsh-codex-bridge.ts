import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Host, Harness, ConversationHarness } from "./types.js";
import { CodexHarness, codexExecutable, type CodexRun } from "./codex-harness.js";
import { codexProfile, resolveCodexModel } from "./dsh-codex-model.js";
import { codexInput, type CodexInputSdk } from "./codex-input.js";
import { codexInteraction } from "./codex-interactions.js";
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
    private isNativeRequest?: (request: unknown) => boolean,
    private sdk?: CodexInputSdk,
    private runner = new CodexHarness(),
  ) {
    ctx.on("agent/created", ({ agent }: any) => { this.defaultModel(agent); });
    ctx.on("agent/inbox/inserted", ({ agent }: any) => {
      const run = this.active.get(agent.id);
      if (run && !run.done) { this.steer(run); return; }
      this.defaultModel(agent);
    });
    ctx.on("llm/stream", (request: any, next: () => AsyncIterable<any>) => this.stream(request, next));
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
    });
  }
  bind(resolve: Resolver) { this.resolveProject = resolve; }
  dispose() { for (const run of this.active.values()) run.mirror.end(true); this.runner.dispose(); this.active.clear(); this.executing.clear(); }
  uncertain(id: string) { return this.uncertainSessions.has(id); }
  async enabled(id: string) { await this.selections.get(id); return (await this.selection(id)).harness === "codex"; }
  async configure(id: string, harness: Harness, policy?: Policy) {
    await this.saveSelection(id, { harness, ...(policy ? { policy } : {}) });
  }
  private async saveSelection(id: string, selection: Selection) {
    if (!/^[\w-]+$/.test(id)) throw Error("执行对话标识无效");
    const folder = join(this.root, "harness-sessions");
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const file = join(folder, id + ".json"), temporary = file + "." + randomUUID() + ".tmp";
    await writeFile(temporary, JSON.stringify(selection), { mode: 0o600 });
    await rename(temporary, file);
    this.hints.set(id, selection);
  }
  async conversation(id: string): Promise<ConversationHarness | undefined> {
    if (!/^[\w-]{1,256}$/.test(id)) throw Error("执行对话标识无效");
    const project = this.project(id);
    if (!project) return;
    await this.selections.get(id);
    const selection = await this.selection(id);
    const source = this.hints.has(id) ? selection.source ?? "task" : "project";
    const running = this.ctx.agents.get(id)?.status === "running" || this.active.has(id);
    const available: Harness[] = ["dsh"];
    let reason: string | undefined;
    if (source === "task") reason = "自动任务使用派发时的 CLI，不能在此切换";
    else if (!this.isNativeRequest || !this.sdk?.appendRecord) reason = "当前 DSH SDK 不支持 Codex CLI，请更新 DSH";
    else if (!codexProfile(this.ctx, this.model(id, project).provider)) reason = "当前对话模型不支持 Codex CLI，请在模型菜单中选择 Responses 协议模型";
    else {
      try { await codexExecutable(); available.push("codex"); }
      catch { reason = "DSH 主机未找到 Codex CLI，请安装后重试"; }
    }
    return { harness: running ? this.executing.get(id) ?? selection.harness : selection.harness, source, running, available, ...(reason ? { reason } : {}) };
  }
  async selectConversation(id: string, harness: Harness): Promise<ConversationHarness> {
    if (!/^[\w-]{1,256}$/.test(id) || !["dsh", "codex"].includes(harness)) throw Error("执行对话或 CLI 无效");
    if (this.selections.has(id)) throw Error("CLI 正在保存，请稍后重试");
    let release!: () => void;
    this.selections.set(id, new Promise<void>(resolve => { release = resolve; }));
    try {
      const project = this.project(id);
      if (!project) throw Error("仅支持本地业务项目的工作对话");
      const selection = await this.selection(id);
      if (this.hints.has(id) && selection.source !== "conversation") throw Error("自动任务使用派发时的 CLI，不能在此切换");
      if (harness === "codex") {
        if (!this.isNativeRequest || !this.sdk?.appendRecord) throw Error("当前 DSH SDK 不支持 Codex CLI");
        if (!codexProfile(this.ctx, this.model(id, project).provider)) throw Error("当前对话模型不支持 Codex CLI，请在模型菜单中选择 Responses 协议模型");
        await codexExecutable();
      }
      if (this.ctx.agents.get(id)?.status === "running" || this.active.has(id)) throw Error("对话正在运行，请结束当前回合后切换 CLI");
      // New input waits in enabled() until this atomic selection write settles.
      // A rejected write leaves the previous CLI and its native thread intact.
      await this.saveSelection(id, { harness, source: "conversation", sessionCreatedAt: this.ctx.agents.get(id)?.session?.header.createdAt });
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
  private defaultModel(agent: any) {
    if ((this.hints.has(agent.id) && this.hints.get(agent.id)?.source !== "conversation") || agent.id.startsWith("session-codex-")) return;
    const events = agent.session?.snapshotEvents();
    // SessionController attaches workspace membership after agent/created.
    const workspace = this.ctx.workspaceRegistry?.list().find((w: any) => w.path && w.path === agent.session?.header?.cwd);
    const project = this.project(agent.id) ?? (workspace && this.resolveProject?.(String(workspace.id)));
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
    if (!this.hints.has(id)) {
      try {
        const hint = JSON.parse(await readFile(join(this.root, "harness-sessions", id + ".json"), "utf8"));
        if (!["dsh", "codex"].includes(hint.harness)) throw Error("执行底座记录无效");
        if ((hint.source !== undefined && hint.source !== "conversation") || (hint.source === "conversation" && hint.policy)) throw Error("执行底座来源无效");
        if (hint.sessionCreatedAt !== undefined && (!Number.isSafeInteger(hint.sessionCreatedAt) || hint.sessionCreatedAt < 0)) throw Error("执行对话创建时间无效");
        if (hint.policy && (!["read-only", "workspace-write"].includes(hint.policy.sandbox) || hint.policy.approvalPolicy !== "never")) throw Error("执行权限记录无效");
        if (matches(hint)) this.hints.set(id, hint);
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
    return this.hints.get(id) ?? { harness: this.executing.get(id) ?? this.inheritHarness(
      session, this.project(id),
    ) };
  }
  private sessionKey(agent: any) { return `${agent.id}:${agent.session.header.createdAt}`; }
  private input(route: any, messages: any[], signal: AbortSignal) {
    if (!this.sdk && messages.some(m => m.content?.some((b: any) => b.type === "file" || b.type === "image"))) throw Error("当前 DSH SDK 缺少 Codex 附件投影接口");
    return codexInput(this.ctx, this.sdk!, messages, route, signal);
  }
  private steer(run: Active) {
    const control=run.control;
    if(!control)return;
    run.steering = run.steering.then(async () => {
      if (run.done || run.ended || run.signal.aborted || !run.agent.inbox?.nextStep.length) return;
      const messages = [...run.agent.inbox.nextStep];
      if (!messages.length) return;
      try {
        const input = await this.input(run.route, messages, run.signal);
        if (input.images.length && !run.supportsImages) throw Error("DSH 项目模型未声明读图能力");
        await control.steer(input.prompt, input.images);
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
  private async *stream(request: any, next: () => AsyncIterable<any>) {
    if (!request.sessionId || request.purpose || !/^[\w-]+$/.test(request.sessionId)) { yield* next(); return; }
    const enabled = await this.enabled(request.sessionId);
    if (this.isNativeRequest?.(request) && this.project(request.sessionId) && !this.hints.has(request.sessionId)) {
      // Persist the admitted CLI before execution, including failed/interrupted
      // turns. Later project edits and restarts must not reassign this session.
      await this.saveSelection(request.sessionId, {
        harness: enabled ? "codex" : "dsh", source: "conversation",
        sessionCreatedAt: this.ctx.agents.get(request.sessionId)?.session?.header.createdAt,
      });
    }
    if (!enabled) {
      if (this.isNativeRequest?.(request)) this.executing.set(request.sessionId, "dsh");
      yield* next(); return;
    }
    if (!this.isNativeRequest) throw Error("当前 DSH SDK 缺少原生调用标记，请更新 DSH 后再启用 Codex CLI");
    if (!this.isNativeRequest(request)) { yield* next(); return; }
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
    const cursor = thread?.nativeCursor ?? -1;
    const newIds = new Set(log.filter((e: any) => e.seq > cursor).flatMap((e: any) => e.type === "user/message" ? [e.data.id] : e.type === "assistant/message" ? [e.data.message.id] : []));
    const messages = request.messages.filter((m: any) => (!thread || !m.id || newIds.has(m.id)) && m.source?.kind !== "runtime-context");
    const route={provider:request.provider,model:request.model};
    const input = await this.input(route, messages, signal);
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
        id: agent.id + "-" + randomUUID(), sessionId: this.sessionKey(agent), root: this.root,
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
          mirror.accept(event);
          if (event.method === "turn/completed" && event.params?.threadId === mirror.threadId) {run.ended=true;run.nativeTurnId = event.params?.turn?.id;}
          if (event.method === "turn/completed" && event.params?.threadId === mirror.threadId && event.params?.turn?.status === "interrupted" && !signal.aborted) agent.cancel({kind:"user"});
          if (!run.done && event.params?.threadId === mirror.threadId && event.method === "thread/tokenUsage/updated") {
            const last = event.params?.tokenUsage?.last;
            if (last) push({ type: "usage", usage: { inputTokens: Math.max(0, last.inputTokens - (last.cachedInputTokens ?? 0)), outputTokens: last.outputTokens, cacheReadTokens: last.cachedInputTokens ?? 0, reasoningTokens: last.reasoningOutputTokens ?? 0, totalTokens: last.totalTokens } });
          }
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
