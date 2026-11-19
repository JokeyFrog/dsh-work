import { ControllerInbox, type ControllerChannel } from "./controller-inbox.js";
import { controllerConcurrency, DEFAULT_CONTROLLER_CONCURRENCY } from "./controller-concurrency.js";
import { checkOwnerAttention } from "./controller-attention.js";
import { controllerAssistant } from "./controller-models.js";
import { evidenceRetry, messageRetryVersion, resumeRecoverableRetry } from "./controller-retries.js";
import { fulfilledMergeInput } from "./hikbot-merge.js";
import { redactLogin } from "./controller-credentials.js";
import { applyLinkedRequest } from "./pull-request-tracking.js";
import { incompleteDelivery, canResumeInvestigation, awaitsAssessmentDecision, settledInvestigation } from "./todo-tracking.js";
import { InvalidReplyProposal, ReplyVerificationFailure, ReplyVerificationTimeout, prepareAutomaticReply, currentPreparedReply, recordPreparedReply } from "./automatic-reply.js";
import { reviewedNotice, applyReviewedNotice } from "./deployment-notice.js";
import { activityForTodo, observesProjectActivity, recordInvestigationEvidence, EVIDENCE_READ_VERSION } from "./project-activity.js";
import { readProjectActivity } from "./project-evidence.js";
import { readClosureReview } from "./controller-closure-review.js";
import { queueSourceClarification } from "./source-clarification.js";
import { validateTodoTransitions, applyTodoTransition } from "./controller-closure.js";
import { repairProgressionReport, applyFollowup } from "./controller-followup.js";
import { lifecycleState, lifecycleVersion, reconcileLifecycle, nextLifecycleEvent, finishLifecycle, reviewDelay, type LifecycleEvent } from "./controller-lifecycle.js";
import { controllerItemSource, matchingTodo, retrieveControllerRound, retrievalCancellationPending } from "./controller-retrieval.js";
import { advanceTodo, availableProjects, refreshProjectProfiles, highMatch, todoInputKey } from "./controller-progression.js";
import { attentionNotice, newTodoNotice } from "./controller-output.js";
import { ControllerSessions } from "./controller-sessions.js";
import { assembleContext, contextState, digest, migrateMemories, updateMemories } from "./controller-context.js";
import { ControllerArchive } from "./controller-archive.js";
import { styleSamples, styleSampleKey, updateCommunicationStyle } from "./communication-style.js";
import { plainTurnText, messageTurn, messageCutoff, groupMessageCutoff, conversationHistory, isBotMessage, controllerMessagePolicy } from "./message-context.js";
import { randomUUID, createHash } from "node:crypto";
import { mkdir, copyFile, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Workbench } from "./workbench.js";
import type { ControllerConfiguration, Message, Todo, WorkProject } from "./types.js";
import { chatDisplayName } from "./chat-display.js";
import { pendingMessages } from "./work-progress.js";
import { imageRetryReady, readControllerImages } from "./controller-images.js";
import {
  controllerResultSchema,
  type DispatchRule,
  type ControllerResult,
} from "./controller-schema.js";

import { assessCatalogBatch, type CatalogBatch } from "./controller-project-catalog.js";
import { WorkPool } from "./work-pool.js";
import { UnansweredReplies } from "./unanswered-replies.js";


export interface ControllerActivity {
  kind: "messages" | "review" | "conversation" | "style";
  todoId?: string;
  startedAt: number;
  title: string;
  model: string;
  messages: { id: string; chatId: string; chatName: string; senderName: string; text: string }[];
  output: string;
}
export class Controller {
  private activities = new Map<string, { owner: string; projectId: string; signal: AbortSignal; value: ControllerActivity }>();
  get currentActivities(): ControllerActivity[] {
    return [...this.activities.values()].filter(a => !a.signal.aborted &&
      this.w.s.account?.username === a.owner && this.project?.id === a.projectId).map(a => a.value);
  }
  get activity() {
    const activities = this.currentActivities;
    return activities.find(a => a.kind === "conversation" || a.kind === "style") ?? activities[0];
  }
  private beginActivity(p: WorkProject, signal: AbortSignal, messages: Message[], title: string, kind: ControllerActivity["kind"], todoId?: string, activityId = todoId ?? "foreground") {
    const value: ControllerActivity = {
      startedAt: Date.now(), kind, todoId, title,
      model: kind === "messages" || kind === "review" ? controllerAssistant(p, kind).model : p.assistant.model, output: "",
      messages: messages.slice(0, 8).map(m => {
        const chat = this.w.s.chats.find(c => c.id === m.chatId);
        return { id: m.id, chatId: m.chatId, senderName: m.senderName,
          chatName: chat ? chatDisplayName(chat, this.w.s.inbox, this.w.s.messages) : "主控对话",
          text: (m.text || (m.attachment ? `[${m.attachment.kind === "image" ? "图片" : "文件"}] ${m.attachment.name}` : "空消息")).slice(0, 280) };
      }),
    };
    this.activities.set(activityId, { owner: this.w.s.account!.username, projectId: p.id, signal, value });
  }
  reportOutputFor(todoId = "foreground") {
    const active = this.activities.get(todoId);
    return (text: string) => {
      if (active && this.activities.get(todoId) === active && !active.signal.aborted) active.value.output = text.slice(-1000);
    };
  }
  private tail: Promise<unknown> = Promise.resolve();
  private queued = 0;
  private enqueue<T>(action: () => Promise<T>) {
    this.queued++;
    const next = this.tail.catch(() => {}).then(async () => {
      await this.applyPendingConfiguration();
      return action();
    }).finally(() => { this.queued--; });
    this.tail = next;
    return next;
  }
  private conversationTail: Promise<unknown> = Promise.resolve();
  private conversationQueued = 0;
  private conversationActive = false;
  private enqueueConversation<T>(action: () => Promise<T>) {
    this.conversationQueued++;
    const next = this.conversationTail.catch(() => {}).then(async () => {
      await this.enqueue(async () => {});
      this.conversationActive = true;
      try { return await action(); }
      finally { this.conversationActive = false; }
    }).finally(() => { this.conversationQueued--; });
    this.conversationTail = next;
    return next;
  }
  private readonly inputs: ControllerInbox;
  readonly replyChats = new Map<string, number>();
  readonly unanswered: UnansweredReplies;
  constructor(private w: Workbench) { this.inputs = new ControllerInbox(w); this.unanswered = new UnansweredReplies(w); }
  private async withReplyChats<T>(chatIds: string[], action: () => Promise<T>) {
    for(const id of chatIds){this.replyChats.set(id,(this.replyChats.get(id)??0)+1);this.unanswered.yieldChat(id);}
    try { return await action(); }
    finally { for(const id of chatIds){const count=this.replyChats.get(id)!-1;if(count)this.replyChats.set(id,count);else this.replyChats.delete(id);} }
  }
  get project() {
    return this.w.s.projects.find((p) => p.controller);
  }
  get sessions() { const p = this.project; if (!p) throw new Error("请先配置主控"); return new ControllerSessions(this.w, p); }
  private maintenance?: Promise<void>;
  private reviewGroupActive = false;
  private messageBatch?: Promise<string | undefined>;
  private reviewBatch?: Promise<string | undefined>;
  private publication: Promise<unknown> = Promise.resolve();
  private messagePool = new WorkPool<Message[]>();
  private reviewPool = new WorkPool<LifecycleEvent>();
  private maintain(signal: AbortSignal, mode: false | "batch" = false) {
    if (this.maintenance) return this.maintenance;
    const p = this.project;
    if (!p) return;
    if (!mode && (contextState(p).maintenanceRetryAt ?? 0) > Date.now()) return;
    this.maintenance = this.sessions.maintain(signal, mode).catch(async e => {
      if (!signal.aborted) {
        contextState(p).maintenanceError = e instanceof Error ? e.message : "会话交接待重试";
        contextState(p).maintenanceRetryAt = Date.now() + 30000;
        await this.w.store.save();
      }
      throw e;
    }).finally(() => {
      this.maintenance = undefined;
    });
    // Background checks report their error in state; batch admission also awaits it.
    void this.maintenance.catch(() => {});
    return this.maintenance;
  }
  private applyConfiguration(p: WorkProject, input: ControllerConfiguration) {
    p.assistant = { ...p.assistant, provider: input.provider, model: input.model, reasoningEffort: input.reasoningEffort };
    Object.assign(p.controller!, {
      enabled: input.enabled,
      autoReplyEnabled: input.autoReplyEnabled === true,
      workModels: structuredClone(input.workModels ?? p.controller!.workModels),
      autoProgress: input.autoProgress ?? p.controller!.autoProgress ?? "investigate",
      intervalSeconds: input.intervalSeconds, maxWorkers: input.maxWorkers,
      messageConcurrency: controllerConcurrency(input.messageConcurrency ?? p.controller!.messageConcurrency),
      reviewConcurrency: controllerConcurrency(input.reviewConcurrency ?? p.controller!.reviewConcurrency),
      replyConcurrency: controllerConcurrency(input.replyConcurrency ?? p.controller!.replyConcurrency),
      preferences: input.preferences, rules: input.rules, phase: "idle", error: undefined,
    });
    delete p.controller!.pendingConfiguration;
    if (!p.controller!.autoReplyEnabled) this.w.holdAutomaticReplies();
  }
  private async applyPendingConfiguration() {
    const project = this.project, owner = this.w.s.account?.username, signal = this.w.controllerSignal;
    if (!project?.controller?.pendingConfiguration || this.messageBatch || this.reviewGroupActive || this.conversationActive) return;
    // Finish work already using the old settings before replacing them.
    await Promise.all([this.maintenance, this.advancing, this.catalogWork, this.unanswered.completion]);
    await this.w.serial(async () => {
      if (signal.aborted || this.project !== project || this.w.s.account?.username !== owner) return;
      const p = this.project, input = p?.controller?.pendingConfiguration;
      if (!p || !input) return;
      this.applyConfiguration(p, input);
      await this.w.store.save();
    });
  }
  async configure(input: ControllerConfiguration) {
    return this.w.serial(async () => {
      const w = this.w;
      w.requireLogin();
      await w.validateModel(input.provider, input.model, input.reasoningEffort);
      for (const model of Object.values(input.workModels ?? {}))
        await w.validateModel(model.provider, model.model, model.reasoningEffort);
      let p = this.project;
      if (new Set(input.rules.map((r) => r.id)).size !== input.rules.length)
        throw new Error("派发规则编号重复");
      for (const rule of input.rules) {
        const target = w.s.projects.find(
          (x) => x.id === rule.targetProjectId && !x.controller,
        );
        if (!target) throw new Error("派发规则需选择业务项目");
        if (
          !rule.allowTools &&
          (target.target.kind === "cloud" ||
            rule.actions.some((a) => !["answer", "summarize"].includes(a)))
        )
          throw new Error("云端或非文本任务需要明确允许目标执行能力");
      }
      // Sending policy takes effect on save, even while other configuration is queued.
      // Omitted fields from older clients keep the explicit current choice; a new controller defaults off.
      input = {...input, autoReplyEnabled: input.autoReplyEnabled ?? p?.controller?.autoReplyEnabled ?? false};
      if (p?.controller) {
        p.controller.autoReplyEnabled = input.autoReplyEnabled === true;
        if (!p.controller.autoReplyEnabled) w.holdAutomaticReplies();
      }
      if (p && (p.controller?.phase === "running" || this.queued || this.conversationQueued || this.messageBatch || this.reviewBatch || this.maintenance || this.advancing || this.catalogWork || this.unanswered.completion)) {
        p.controller!.pendingConfiguration = structuredClone({ ...input,
          workModels: input.workModels ?? p.controller!.pendingConfiguration?.workModels ?? p.controller!.workModels,
          autoProgress: input.autoProgress ?? p.controller!.pendingConfiguration?.autoProgress ?? p.controller!.autoProgress ?? "investigate" });
        await w.store.save();
        return p;
      }
      if (!p) {
        const id = randomUUID(),
          account = createHash("sha256")
            .update(w.s.account!.username)
            .digest("hex")
            .slice(0, 16);
        const path = join(w.store.root, "projects", account, id);
        await mkdir(path, { recursive: true, mode: 0o700 });
        await copyFile(
          join(w.packageRoot, "agent/controller-chat.md"),
          join(path, "AGENTS.md"),
        );
        const workspaceId = await w.host.openWorkspace(path, "主控 Agent");
        p = {
          id,
          name: "主控 Agent",
          target: { kind: "local", workspaceId, path, name: "主控 Agent" },
          assistant: {
            name: "主控 Agent",
            path,
            workspaceId,
            provider: input.provider,
            model: input.model,
          },
          createdAt: Date.now(),
          policies: [],
          botMessages: [],
          memory: "",
          controller: {
            enabled: false,
            autoReplyEnabled: false,
            since: Date.now(),
            intervalSeconds: 60,
            maxWorkers: 3,
            messageConcurrency: DEFAULT_CONTROLLER_CONCURRENCY,
            reviewConcurrency: DEFAULT_CONTROLLER_CONCURRENCY,
            replyConcurrency: DEFAULT_CONTROLLER_CONCURRENCY,
            phase: "idle",
            rules: [],
            preferences: "",
            memories: [],
          },
        };
        w.s.projects.unshift(p);
      }
      this.applyConfiguration(p, input);
      if (!p.controller!.historyImportedAt) {
        p.controller!.since = messageCutoff();
        p.controller!.historyImportedAt = Date.now();
        // Previously read history may have been pruned by the old first-run cutoff.
        for (const chat of w.s.chats.filter(x => ["direct", "group"].includes(x.kind))) delete w.s.cursors[chat.id];
      }
      migrateMemories(p.controller!.memories);
      await w.store.save();
      if (w.host.ensureControllerSession) {
        await writeFile(join(p.assistant.path, "AGENTS.md"), await readFile(join(w.packageRoot, "agent/controller-chat.md"), "utf8"), {mode: 0o600});
        p.chatSessionId = await w.host.ensureControllerSession(p.assistant, p.chatSessionId, async id => { p!.chatSessionId = id; await w.store.save(); });
        this.sessions.bind(p.chatSessionId);
        await w.store.save();
      }
      return p;
    });
  }
  async initialize() {
    const p = this.project, owner = this.w.s.account?.username;
    if (!owner || !p?.controller) return;
    const signal = this.w.controllerSignal;
    await this.enqueue(async () => {
      signal.throwIfAborted();
      await this.w.serial(async () => {
        if (this.project !== p || this.w.s.account?.username !== owner) return;
        if (!this.w.host.ensureControllerSession) return;
        if (!p.controller!.historyImportedAt) {
          p.controller!.since = messageCutoff();
          p.controller!.historyImportedAt = Date.now();
          for (const chat of this.w.s.chats.filter(x => ["direct", "group"].includes(x.kind))) delete this.w.s.cursors[chat.id];
          await this.w.store.save();
        }
        await writeFile(join(p.assistant.path, "AGENTS.md"), await readFile(join(this.w.packageRoot, "agent/controller-chat.md"), "utf8"), {mode: 0o600});
        p.chatSessionId = await this.w.host.ensureControllerSession!(p.assistant, p.chatSessionId, async id => {p.chatSessionId = id; await this.w.store.save();});
        this.sessions.bind(p.chatSessionId);
        for (const session of contextState(p).sessions) this.sessions.bind(session.id);
        await this.w.store.save();
        if (p.controller!.phase === "error" && p.controller!.error === "上次整理中断，请在主控对话核对后重试") {
          // Extraction has no tools and validates the whole batch before saving.
          p.controller!.phase = "idle";
          p.controller!.error = undefined;
          await this.w.store.save();
        }
      });
      signal.throwIfAborted();
      if (this.project !== p || this.w.s.account?.username !== owner || this.w.s.paused) return;
      if (p.chatSessionId && this.w.host.needsLoginRotation?.(p.chatSessionId))
        await this.sessions.maintain(signal, true);
    });
    const current = () => this.project === p && this.w.s.account?.username === owner && !this.w.s.paused;
    if (!current()) return;
    reconcileLifecycle(this.w.s,p,t=>this.w.isTodoBlocked(t));
    if (this.nextFocusedEvent()) {
      // Startup can overlap the supervisor. Use the review lane and leave the
      // native queue free for publication while the focused model call runs.
      if (this.reviewBatch) await this.reviewBatch.catch(() => {});
      signal.throwIfAborted();
      if (!current()) return;
      const focused=this.nextFocusedEvent();
      if (focused) {
        // Native inputs may still need replay before the first segment handoff.
        await this.runReviews([focused], true, true);
      }
    }
    return this.enqueue(async () => {
      signal.throwIfAborted();
      if (!current()) return;
      // Accepted native user turns have durable source IDs; retry only inputs first seen by this version.
      const entries = await this.sessions.history();
      const state = contextState(p);
      for (const entry of entries.filter(e => e.input && e.time >= (state.captureSince ?? Infinity))) {
        const sourceId = "native:" + entry.id;
        if (!this.inputs.has(sourceId) && ![...this.activities.values()].some(a => a.value.messages.some(m => m.id === sourceId)) &&
            !state.completedInputs?.includes(sourceId) && !this.w.s.triaged.includes(sourceId)) await this.turn(signal, entry.text, undefined, sourceId);
      }
      if (!p.controller!.greeted && p.chatSessionId && this.w.host.controllerNotice) {
        // Persist intent before prompting: an uncertain greeting is never sent twice.
        p.controller!.greeted = true;
        await this.w.store.save();
        await this.w.host.controllerNotice(p.assistant, p.chatSessionId,
          "你好，我是你的主控 Agent。将分批整理近 15 天可读取的 HikLink 私聊和群聊历史，归并待办、给出建议；历史任务先待确认。你可以通过这个主控入口补充背景和工作习惯，历史会话和交接总结会保留。", signal);
      }
      this.maintain(signal);
    });
  }
  async prioritizeMessages(ids: string[]) {
    const w=this.w, p=this.project;
    await w.serial(async () => {
      w.requireLogin();
      if (!p?.controller?.enabled || w.s.paused || this.project!==p) throw new Error("主控未启用或工作台已暂停");
      const pending=new Set(pendingMessages(w.s,{controllerId:p.id,since:p.controller.since}).map(m=>m.id));
      if (!ids.length || ids.length>8 || new Set(ids).size!==ids.length || ids.some(id=>!pending.has(id)))
        throw new Error("只能优先整理当前账号尚未处理且符合准入的消息");
      const state=contextState(p);
      state.messagePriority=[...new Set([...ids,...(state.messagePriority ?? [])])].filter(id=>pending.has(id)).slice(0,8);
      for (const id of ids) {
        const retry = state.messageRetries?.[id];
        if (retry) { retry.nextAttemptAt = 0; retry.blocked = false; retry.sameVersionAttempts = 0; }
      }
      w.event("triage","已优先整理指定消息",`${ids.length} 条消息，沿用原取证与答复校验`,p.id);
      await w.store.save();
    });
    void this.drain().catch(()=>{});
  }
  async prioritizeTodos(ids:string[]) {
    const w=this.w,p=this.project;
    await w.serial(async()=>{
      w.requireLogin();
      if(!p?.controller?.enabled || w.s.paused || this.project!==p)throw new Error("主控未启用或工作台已暂停");
      if(!ids.length || ids.length>8 || new Set(ids).size!==ids.length || ids.some(id=>!w.s.todos.some(t=>t.id===id && t.controllerId===p.id && t.autoAdvance!==false && !["closed","dismissed"].includes(t.state) && !w.isTodoBlocked(t))))throw new Error("只能优先复核当前主控可访问的活动事项");
      const state=reconcileLifecycle(w.s,p,t=>w.isTodoBlocked(t));
      if(ids.some(id=>!state.pending[id]))throw new Error("事项当前没有待复核变化");
      contextState(p).todoPriority=[...new Set([...ids,...(contextState(p).todoPriority ?? [])])].slice(0,8);
      for (const id of ids) {
        const event = state.pending[id]!;
        event.nextAttemptAt = 0;
        event.blocked = false;
        event.sameVersionAttempts = 0;
      }
      w.event("triage","已优先复核指定事项",`${ids.length} 项，沿用原取证与答复校验`,p.id);
      await w.store.save();
    });
    void this.drain().catch(()=>{});
  }
  private nextFocusedEvent(eligible?: (event: LifecycleEvent) => boolean) {
    const p=this.project;
    if(!p?.controller)return;
    return contextState(p).todoPriority?.flatMap(id=>{
      const t=this.w.s.todos.find(t=>t.id===id && t.controllerId===p.id && t.autoAdvance!==false && !["closed","dismissed"].includes(t.state) && !this.w.isTodoBlocked(t));
      const event=lifecycleState(p).pending[id];
      return t && event && !event.blocked && event.nextAttemptAt<=Date.now() && (!eligible || eligible(event)) ? [event] : [];
    })[0];
  }
  private nextMessages(excludedChats = new Set<string>(), selectionCount?: number, excludedInputs = new Set<string>()) {
    const p = this.project;
    if (!p?.controller?.enabled) return [];
    const state = contextState(p);
    const activeInputs = new Set([...this.activities.values()].filter(a => !a.value.todoId)
      .flatMap(a => a.value.messages.map(m => m.id)));
    const rows = pendingMessages(this.w.s, { controllerId: p.id, since: p.controller.since })
      .filter(m => {
        if (this.inputs.has(m.id) || excludedInputs.has(m.id) || excludedChats.has(m.chatId) || activeInputs.has(m.id) || !imageRetryReady(m)) return false;
        const retry = state.messageRetries?.[m.id];
        if (retry) resumeRecoverableRetry(retry);
        const changed = retry?.version && retry.version !== messageRetryVersion(this.w.s, m);
        return changed || !retry?.blocked && Date.now() >= (retry?.nextAttemptAt ?? 0);
      })
      .sort((a, b) => b.time - a.time || b.seq - a.seq || a.id.localeCompare(b.id));
    // Three recent inputs, then the oldest eligible input: priority without starvation.
    const eligible = new Set(rows.map(m => m.id));
    // A slow failed newest input may be retry-ready before the next slot. Give
    // unattempted inputs the recent slots so that retry cannot starve the runner-up.
    const fresh = rows.filter(m => !state.messageRetries?.[m.id]);
    const recent = [...fresh, ...rows.filter(m => state.messageRetries?.[m.id])];
    const freshIds = new Set(fresh.map(m => m.id));
    const focused=(state.messagePriority ?? []).flatMap(id=>rows.filter(m=>m.id===id));
    const ordered = (selectionCount ?? state.selectionCount ?? 0) % 4 === 3 ? rows.toReversed() : recent;
    // Rotate chats across batches as well as within one concurrent batch.
    const chatOrder=new Map((state.messageChatOrder ?? []).map((id,index)=>[id,index]));
    ordered.sort((a,b)=>(chatOrder.get(a.chatId)??-1)-(chatOrder.get(b.chatId)??-1));
    const prioritized=[...focused,...ordered.filter(m=>!focused.includes(m))];
    for (const seed of prioritized) {
      // Retry plain text individually so one unresolved decision cannot keep
      // otherwise independent messages in the same failed batch.
      if (plainTurnText(seed) && state.messageRetries?.[seed.id]) return [seed];
      const messages = messageTurn(this.w.s, seed, plainTurnText(seed) ? freshIds : eligible, this.sessions.count);
      if (messages.length) return messages;
    }
    return [];
  }
  private catalogWork?: Promise<void>;
  private catalogAssessment?: Promise<void>;
  private catalogDirty = false;
  private catalogPool = new WorkPool<CatalogBatch>();
  private assessCatalog() {
    this.catalogDirty = true; this.catalogPool.wake();
    if (this.catalogAssessment) return this.catalogAssessment;
    const p = this.project, signal = this.w.controllerSignal;
    const current = () => !!p?.controller?.enabled && !p.controller.pendingConfiguration &&
      this.project === p && !signal.aborted && !this.w.s.paused;
    const task = Promise.resolve().then(async () => {
      while (this.catalogDirty && current()) {
        this.catalogDirty = false;
        await assessCatalogBatch(this.w, p!, signal, this.catalogPool);
      }
    }).finally(() => { if (this.catalogAssessment === task) this.catalogAssessment = undefined; });
    this.catalogAssessment = task;
    return task;
  }
  refreshCatalog() {
    if (this.catalogWork) { void this.assessCatalog().catch(() => {}); return this.catalogWork; }
    const w = this.w, p = this.project, signal = w.controllerSignal;
    if (!p?.controller?.enabled || p.controller.pendingConfiguration || !w.s.account || w.s.paused || signal.aborted) return Promise.resolve();
    this.catalogWork = (async () => {
      await refreshProjectProfiles(w, true, () => { void this.assessCatalog().catch(() => {}); });
      if (!signal.aborted && this.project === p && p.controller?.enabled && !w.s.paused)
        await this.assessCatalog();
    })().catch(e => {
      if (!signal.aborted) w.event("triage", "项目职责与待办匹配待重试", e instanceof Error ? e.message : "项目更新失败", p.id);
    }).finally(() => { this.catalogWork = undefined; });
    return this.catalogWork;
  }
  private supervising?: Promise<void>;
  private advancing?: Promise<void>;
  private advancementPool = new WorkPool<Todo>();
  get backgroundActivity() {
    if (!this.w.s.account || this.w.controllerSignal.aborted) return;
    return {
      reviewIds: this.currentActivities.flatMap(a => a.todoId ? [a.todoId] : []),
      supervising: !!this.supervising,
      catalog: !!this.catalogWork,
      advancing: !!this.advancing,
      maintenance: !!this.maintenance,
      cancellationPending: !!this.w.host.modelCancellationPending || this.unanswered.cancellationPending || retrievalCancellationPending(this.w),
    };
  }
  private draining?: Promise<void>;
  private messageDrain?: Promise<void>;
  private reviewDrain?: Promise<void>;
  supervise() {
    if (this.supervising) return this.supervising;
    const p = this.project, owner = this.w.s.account?.username;
    if (!owner || !p?.controller?.enabled || this.w.s.paused || this.w.controllerSignal.aborted) return Promise.resolve();
    this.supervising = (async () => {
      await this.w.serial(async () => {
        for (const input of this.w.s.messages) {
          if (this.w.s.triaged.includes(input.id) || !fulfilledMergeInput(this.w, p, input)) continue;
          this.w.s.triaged.push(input.id);
          delete contextState(p).messageRetries?.[input.id];
          this.w.event("triage", "历史合入指令已按实际结果收敛", input.id, p.id);
        }
        await this.w.store.save();
      });
      await this.w.observeRuns();
      await this.w.completeDeliveries();
      if (this.project !== p || this.w.s.account?.username !== owner || this.w.controllerSignal.aborted) return;
      void this.refreshCatalog();
      if (this.project !== p || this.w.s.account?.username !== owner || this.w.controllerSignal.aborted) return;
      const signal = this.w.controllerSignal;
      const projects = this.w.s.projects.filter(project => project.target.kind === "local" &&
        Date.now() - (project.activity?.checkedAt ?? 0) >= 60000 &&
        this.w.s.todos.some(t => t.projectId === project.id && t.controllerId === p.id && t.autoAdvance !== false &&
          observesProjectActivity(this.w.s, t) && !this.w.isTodoBlocked(t)));
      await Promise.all(projects.map(async project => {
        if (project.target.kind !== "local") return;
        const path = project.target.path;
        const watched = this.w.s.todos.filter(t => t.projectId === project.id && t.controllerId === p.id && t.autoAdvance !== false &&
          !["dismissed","closed"].includes(t.state) && !this.w.isTodoBlocked(t) &&
          (t.pullRequest || t.implementation || incompleteDelivery(t,this.w.s.runs) || t.state === "tracking" || settledInvestigation(t) || awaitsAssessmentDecision(t,this.w.s.runs)));
        const activity = await readProjectActivity(path, project.activity, signal, watched);
        if (!signal.aborted && this.project === p && this.w.s.account?.username === owner && !this.w.s.paused &&
          p.controller?.enabled && this.w.s.projects.includes(project) && project.target.path === path) {
          project.activity = activity;
          for (const t of watched) {
            if (!this.w.s.todos.includes(t) || t.projectId !== project.id || t.autoAdvance === false || this.w.isTodoBlocked(t)) continue;
            recordInvestigationEvidence(t,activity);
            const request = !activity.unavailable.includes("pullRequests") && activity.requests?.[t.id];
            if (request && !["closed","dismissed","running"].includes(t.state) && !this.w.s.runs.some(r => r.todoIds.includes(t.id) && (["queued","running","unknown"].includes(r.state) ||
                  r.id === t.runId && r.delivery && ["validating","publishing"].includes(r.delivery.state)))) {
              applyLinkedRequest(t, request);
              this.w.queueMergeReview(t, project);
            }
          }
        }
      }));
      void this.w.merges.tick().catch(() => {});
      await this.advance();
      await this.w.serial(async () => {
        if (this.project !== p || this.w.s.account?.username !== owner || this.w.s.paused || !p.controller?.enabled) return;
        reconcileLifecycle(this.w.s, p, t => this.w.isTodoBlocked(t));
        await this.w.store.save();
      });
    })().finally(() => { this.supervising = undefined; });
    return this.supervising;
  }
  drain() {
    this.messagePool.wake(); this.reviewPool.wake();
    if (this.draining && this.messageDrain && this.reviewDrain) return this.draining;
    const messages = this.messageDrain ??= this.drainTurns(false).finally(() => { this.messageDrain = undefined; });
    const reviews = this.reviewDrain ??= this.drainTurns(true).finally(() => { this.reviewDrain = undefined; });
    const draining = Promise.all([messages, reviews]).then(() => undefined);
    this.draining = draining;
    void draining.finally(() => { if (this.draining === draining) this.draining = undefined; }).catch(() => {});
    return draining;
  }
  private async drainTurns(review: boolean) {
    const p = this.project;
    if (this.w.s.paused || !p?.controller?.enabled) return;
    if (p.controller.pendingConfiguration) {
      if (this.messageBatch || this.reviewBatch) return;
      await this.enqueue(async () => {});
    }
    try { await (review ? this.runReviews([], true) : this.runMessages([], true)); }
    catch (error) { if (this.w.controllerSignal.aborted) throw error; }
  }
  private backgroundTurn(review: boolean, action: () => Promise<string | undefined>) {
    if (review ? this.reviewBatch : this.messageBatch) return Promise.resolve(undefined);
    const p = this.project;
    if (p && contextState(p).maintenanceError && (contextState(p).maintenanceRetryAt ?? 0) > Date.now()) return Promise.resolve(undefined);
    const task = Promise.resolve().then(action).finally(() => {
      if (review) this.reviewBatch = undefined;
      else this.messageBatch = undefined;
    });
    if (review) this.reviewBatch = task;
    else this.messageBatch = task;
    return task;
  }
  private publish(signal: AbortSignal, commit: () => Promise<void>, recoveringNativeInputs = false) {
    // Only publication shares the native segment. Model retrieval runs independently.
    const p = this.project, owner = this.w.s.account?.username;
    const next = this.publication.catch(() => {}).then(async () => {
      signal.throwIfAborted();
      if (this.project !== p || this.w.s.account?.username !== owner || this.w.s.paused) throw Error("主控提交已取消");
      if (this.maintenance) await this.maintenance;
      if (p && (contextState(p).maintenanceRetryAt ?? 0) > Date.now()) throw Error("主控会话交接等待重试");
      if (!recoveringNativeInputs || p && contextState(p).completedRound) await this.maintain(signal, "batch");
      await this.enqueue(commit);
    });
    this.publication = next;
    return next;
  }
  private runReviews(events: LifecycleEvent[], refill = false, recoveringNativeInputs = false) {
    const p = this.project!, signal = this.w.controllerSignal, owner = this.w.s.account?.username;
    return this.backgroundTurn(true, async () => {
      await this.applyPendingConfiguration();
      signal.throwIfAborted();
      const c = p.controller!;
      const state = lifecycleState(p), attempted = new Set<string>(), activeChats = new Set<string | undefined>();
      let firstAnswer: string | undefined;
      const current = () => !signal.aborted && this.project === p && this.w.s.account?.username === owner &&
        p.controller === c && c.enabled && !c.pendingConfiguration && !this.w.s.paused &&
        !(contextState(p).maintenanceError && (contextState(p).maintenanceRetryAt ?? 0) > Date.now());
      const take = () => {
        if (refill) reconcileLifecycle(this.w.s, p, t => this.w.isTodoBlocked(t));
        const chatFor = (event: LifecycleEvent) => this.w.s.todos.find(t => t.id === event.todoId)?.chatId;
        const eligible = (event: LifecycleEvent) => !attempted.has(event.id) && !activeChats.has(chatFor(event));
        const event = refill ? this.nextFocusedEvent(eligible) ?? nextLifecycleEvent(p, Date.now(), eligible)
          : events.find(eligible);
        if (!event) return;
        attempted.add(event.id); activeChats.add(chatFor(event));
        state.priorityTurns = event.closurePriority || event.investigationPriority ? (state.priorityTurns ?? 0) + 1 : 0;
        return event;
      };
      this.reviewGroupActive = true;
      try {
        await this.reviewPool.run(controllerConcurrency(c.reviewConcurrency), take, async (event, release) => {
          const chat = this.w.s.todos.find(t => t.id === event.todoId)?.chatId;
          let leased = true;
          const done = () => { if (leased) { activeChats.delete(chat); leased = false; } release(); };
          try {
            const answer = await this.withReplyChats(chat ? [chat] : [], () => this.eventTurn(event, signal, commit => this.publish(signal, commit, recoveringNativeInputs), done));
            firstAnswer ??= answer;
          } catch (error) {
            if (refill) attempted.delete(event.id);
            throw error;
          } finally { done(); }
        }, current, () => Math.min(...Object.values(state.pending)
          .filter(e => !e.blocked && e.nextAttemptAt > Date.now()).map(e => e.nextAttemptAt)), () => { void this.drain().catch(() => {}); });
        signal.throwIfAborted();
        return firstAnswer;
      } finally { this.reviewGroupActive = false; }
    });
  }
  run(text?: string, channel?: ControllerChannel, sourceId?: string, event?: LifecycleEvent): Promise<string | undefined> {
    if (event) return this.runReviews([event]);
    if (!text && (this.queued || this.conversationQueued || this.messageBatch)) return Promise.resolve(undefined);
    const owner = this.w.s.account?.username, signal = this.w.controllerSignal;
    const p = this.project, incoming = text ? undefined : this.nextMessages();
    if (text) return this.inputs.submit(text, channel, sourceId, source => {
      const accepted = () => this.conversationTurn(source, this.inputs.channel(source, false), signal, owner, p);
      if ((this.reviewBatch || this.messageBatch) && p?.controller?.pendingConfiguration)
        return Promise.allSettled([this.reviewBatch, this.messageBatch]).then(accepted);
      return accepted();
    });
    return this.runMessages([incoming ?? []]);
  }
  private conversationTurn(source: Message, channel: ControllerChannel | undefined, signal: AbortSignal,
    owner = this.w.s.account?.username, p = this.project, committed = () => {}) {
    return this.enqueueConversation(() => {
      signal.throwIfAborted();
      if (this.w.s.account?.username !== owner || this.project !== p) throw new Error("账号或主控已变化，请重新发送");
      return this.withReplyChats([source.chatId], () => this.turn(signal, source.text, channel, source.id, undefined, commit => this.enqueue(commit), committed));
    });
  }
  private runMessages(inputs: Message[][], refill = false) {
    const p = this.project, owner = this.w.s.account?.username, signal = this.w.controllerSignal;
    return this.backgroundTurn(false, async () => {
      const c = p?.controller, initial = [...inputs], chats = new Set<string>(), attempted = new Map<string,string>();
      let selections = p ? contextState(p).selectionCount ?? 0 : 0;
      let firstAnswer: string | undefined;
      const current = () => !signal.aborted && this.project === p && this.w.s.account?.username === owner &&
        !!c?.enabled && !c.pendingConfiguration && !this.w.s.paused &&
        !(p && contextState(p).maintenanceError && (contextState(p).maintenanceRetryAt ?? 0) > Date.now());
      const take = () => {
        const excluded = new Set([...attempted].flatMap(([id,version]) => {
          const source = this.w.s.messages.find(m => m.id === id);
          return source && messageRetryVersion(this.w.s,source) === version ? [id] : [];
        }));
        const incoming = initial.shift() ?? (refill ? this.nextMessages(chats, selections, excluded) : undefined);
        if (!incoming || refill && !incoming.length) return;
        selections++;
        for (const m of incoming) { attempted.set(m.id,messageRetryVersion(this.w.s,m)); chats.add(m.chatId); }
        return incoming;
      };
      await this.messagePool.run(controllerConcurrency(c?.messageConcurrency), take, async (incoming, release) => {
        const anchor = incoming[0];
        let leased = true;
        const done = () => { if (leased) { for (const m of incoming) chats.delete(m.chatId); leased = false; } release(); };
        try {
          signal.throwIfAborted();
          if (this.w.s.account?.username !== owner || this.project !== p) throw new Error("账号已变化，请重新发送");
          const answer = anchor && this.inputs.isDirect(anchor)
            ? await this.inputs.submit(anchor.text, this.inputs.channel(anchor), anchor.id,
              source => this.conversationTurn(source, this.inputs.channel(source), signal, owner, p, done))
            : await this.withReplyChats([...new Set(incoming.map(m => m.chatId))], () => this.turn(signal, undefined, undefined, undefined, incoming, commit => this.publish(signal, commit), done));
          firstAnswer ??= answer;
        } catch (error) {
          if (p && anchor && this.w.s.account?.username === owner && !signal.aborted) {
            const retries = contextState(p).messageRetries ??= {};
            for (const message of incoming) {
              const previous = retries[message.id];
              const retry = evidenceRetry(error, previous, messageRetryVersion(this.w.s, message), 300000);
              retries[message.id] = retry;
              // Failed inputs become eligible through their persisted backoff,
              // even while another chat keeps this drain alive.
              attempted.delete(message.id);
              if (retry.blocked && !previous?.blocked) this.w.event("triage", "消息处理等待新证据", `${message.id} · ${retry.error}`, p.id);
              if (retry.failureKind === 'format' && retry.sameVersionAttempts! >= 3)
                this.w.event('triage', '消息处理等待自动恢复', `${message.id} · 输出格式校验失败，${new Date(retry.nextAttemptAt).toLocaleString()} 自动重试；${retry.error}`, p.id);
            }
            await this.w.store.save();
          }
          throw error;
        } finally { done(); }
      }, current, () => Math.min(...Object.values(p ? contextState(p).messageRetries ?? {} : {})
        .filter(r => !r.blocked && r.nextAttemptAt > Date.now()).map(r => r.nextAttemptAt)), () => { void this.drain().catch(() => {}); });
      signal.throwIfAborted();
      return firstAnswer;
    });
  }
  private async eventTurn(event: LifecycleEvent, signal: AbortSignal, publish: (commit: () => Promise<void>) => Promise<void> = commit => commit(), committed = () => {}) {
    const w = this.w, p = this.project!, c = p.controller!, owner = w.s.account?.username;
    const todo = w.s.todos.find(t => t.id === event.todoId);
    const current = () => {
      signal.throwIfAborted();
      if (this.project !== p || p.controller !== c || !c.enabled || w.s.paused || w.s.account?.username !== owner ||
          !todo || !w.s.todos.includes(todo) || todo.autoAdvance === false || ["closed", "dismissed"].includes(todo.state) || w.isTodoBlocked(todo) ||
          lifecycleState(p).pending[todo.id]?.id !== event.id || lifecycleVersion(w.s, todo).version !== event.version)
        throw new Error("事项事件已过期，保留当前状态并重新检查");
    };
    current();
    if (this.activities.has(event.todoId)) return;
    c.phase = "running"; c.lastStartedAt = Date.now(); c.error = undefined;
    this.beginActivity(p, signal, w.s.messages.filter(m => todo!.messageIds.includes(m.id)), `复核事项：${todo!.title}`, "review", todo!.id);
    const activity = this.activities.get(event.todoId);
    const finishActivity = () => { if (this.activities.get(event.todoId) === activity) this.activities.delete(event.todoId); };
    try {
      await w.store.save();
      current();
      const repaired = await repairProgressionReport(w, todo!, signal);
      // Continue this slot with the new version after a report repair, without waiting behind the inbox again.
      if (repaired && lifecycleVersion(w.s,todo!).version !== event.version) {
        const state = reconcileLifecycle(w.s,p,t => w.isTodoBlocked(t));
        const updated = state.pending[todo!.id];
        if (!updated) { c.phase="idle"; return; }
        event = updated;
      }
      current();
      const round = await readClosureReview(w, p, todo!, event, signal) ?? await retrieveControllerRound(w, p, [], signal, event);
      if (round.result.deferred) throw new Error(round.result.answer || "事项证据不足，稍后复核");
      const review = round.result.lifecycleReview!;
      const notice = reviewedNotice(todo!, review, round.history, owner!, w.s.replies);
      if (review.deploymentNotice && round.result.todoTransitions?.length) throw Error("登记上线通知后需单独复核关闭");
      let automatic:Awaited<ReturnType<typeof prepareAutomaticReply>>|undefined;
      if(round.result.automaticReply){
        try{
          automatic=await prepareAutomaticReply(w,round.result.automaticReply,round.history,round.history,signal,"existingTodos" in round.input ? {...round.input,followupTodoId:todo!.id,deploymentNotice:notice} : undefined);
        }catch(error){
          // Reject an invalid optional message without cancelling the adjudicated
          // case. Changed evidence, cancellation and publication races still abort.
          signal.throwIfAborted();
          if (!(error instanceof InvalidReplyProposal || error instanceof ReplyVerificationFailure)) throw error;
          automatic={suppressed:false,reason:error.message};
        }
      }
      // The review archive records why a proposed message was not prepared.
      const replyRejection=automatic && !automatic.reply && !automatic.suppressed ? automatic.reason : undefined;
      await publish(async () => {
        await w.serial(async () => {
          current(); round.assertCurrent();
          if(automatic?.reply && !currentPreparedReply(w,automatic.reply))throw new Error("进展答复证据已变化");
          const matches = review.projectMatches;
          const transitions = validateTodoTransitions(w, round.result, round.history, new Set(round.versions.keys()), Date.now(), undefined,
            "mergeDiffs" in round.input ? round.input.mergeDiffs : []);
          if (matches && (new Set(matches.map(m => m.projectId)).size !== matches.length || matches.some(m =>
            m.messageIds.some(id => !todo!.messageIds.includes(id) || !round.history.some(message => message.id === id)))))
            throw new Error("事项项目推荐缺少已读取的原始来源");
          // Rejected follow-up evidence cannot replace the last accepted review or routing.
          const nextTodo = structuredClone(todo!);
          applyFollowup(w, nextTodo, review.followup, round.history, review.nextStep, review.summary,
            "memoryEvidence" in round.input ? round.input.memoryEvidence : []);
          const checkedAt = Date.now(), nextCheckAt = checkedAt + reviewDelay(nextTodo);
          nextTodo.review = {projectActivityVersion:activityForTodo(w.s,nextTodo)?.version,evidenceReadVersion:EVIDENCE_READ_VERSION, summary:review.summary,
            nextStep:review.nextStep, needsAttention:review.needsAttention, checkedAt, nextCheckAt, eventId:event.id,
            ...(replyRejection ? {replyRejection} : {})};
          const archive = new ControllerArchive(p.assistant.path);
          const saved = await archive.put("rounds", event.id, {
            sourceId: event.id, sourceIds: [], chatId: todo!.chatId, time: Date.now(), summary: round.summary,
            todoIds: [todo!.id], input: round.input, result: round.result, replyRejection,
          });
          current(); round.assertCurrent();
          if (automatic?.reply && !currentPreparedReply(w,automatic.reply)) throw Error("归档期间答复证据已变化");
          Object.assign(todo!,nextTodo);
          const sourceRun = w.s.runs.find(run => run.id === todo!.runId && run.state === "done" && run.progression);
          if (sourceRun) queueSourceClarification(w, todo!, sourceRun);
          for (const m of round.history) {
            if (nextTodo.messageIds.includes(m.id) && !w.s.messages.some(old => old.id === m.id)) w.s.messages.push(m);
          }
          // The accepted review recommends routing without widening scope.
          if (todo!.state === "pending" && matches && !todo!.confirmedProject) {
            todo!.projectMatches = matches;
            todo!.recommendedProjectId = [...matches].sort((a,b) => b.score-a.score)[0]?.projectId;
          }
          if (notice) {
            applyReviewedNotice(todo!,{...notice});
            if (automatic?.reply && round.result.automaticReply?.deploymentEvidenceId) todo!.deploymentNotice!.replyId = automatic.reply.id;
            for (const id of [review.deploymentNotice?.messageId,review.deploymentAlreadyNotified?.messageId,review.deploymentNoticeWithdrawn?.messageId]) {
              if (id && !w.s.messages.some(m => m.id === id)) w.s.messages.push(round.history.find(m => m.id === id)!);
            }
          }
          for (const { todo, decision, actor } of transitions) {
            for (const id of decision.messageIds) if (!w.s.messages.some(m => m.id === id)) w.s.messages.push(round.history.find(m => m.id === id)!);
            applyTodoTransition(todo, decision, actor);
          }
          if(automatic?.reply)recordPreparedReply(w,automatic.reply);
          todo!.routingCheckedAt = Date.now();
          finishLifecycle(w.s, p, todo!, event, nextCheckAt);
          if ("clearRetrieval" in round) round.clearRetrieval();
          if(contextState(p).todoPriority)contextState(p).todoPriority=contextState(p).todoPriority!.filter(id=>id!==todo!.id);
          if (p.chatSessionId && w.host.controllerRecord) contextState(p).completedRound = {
            sourceId: event.id, sessionId: p.chatSessionId, summary: round.summary, archive: saved.path,
            record: `**事项复核**\n\n${todo!.title}\n\n${review.summary}\n\n下一步：${review.nextStep}${replyRejection ? `\n\n附带进展答复未采用，未生成草稿或发送：${replyRejection}` : ""}`,
          };
          if (review.needsAttention && !todo!.feedbackOnly) {
            let attention = round.result.ownerAttention;
            if (attention) {
              todo!.review!.ownerAttention = attention;
              w.queueControllerNotice(`attention:${todo!.id}:${event.version}`, attentionNotice(attention));
            }
          }
          w.event("triage", review.needsAttention ? "事项需要关注" : "主控已复核事项", review.summary, p.id);
          if(replyRejection)w.event("triage","进展答复未采用",`${todo!.title} · ${replyRejection}`,p.id);
          await w.store.save();
        });
        this.maintain(signal, "batch");
      });
      finishActivity(); committed();
      await w.flushAutomaticReplies();
      c.phase = "idle";
      return round.result.answer;
    } catch (e) {
      c.phase = "error"; c.error = e instanceof Error ? e.message : "事项复核失败";
      if (!signal.aborted && this.project === p && w.s.account?.username === owner && lifecycleState(p).pending[event.todoId]?.id === event.id) {
        const previous = { ...event, version: event.retryVersion, error: event.error ?? "" };
        const retry = evidenceRetry(e, previous, event.version, 3600000);
        Object.assign(event, retry, { version: event.version, retryVersion: retry.version });
        if (retry.blocked && !previous.blocked) {
          w.event("triage", "事项复核等待新证据", `${todo!.title} · ${retry.error}`, p.id);
          w.recordControllerProgress("review-wait:" + event.id, `**事项复核等待新证据**\n\n${todo!.title}\n${retry.error}`);
        }
        if (retry.failureKind === 'format' && retry.sameVersionAttempts! >= 3) {
          const detail = `${todo!.title} · 输出格式校验失败，${new Date(retry.nextAttemptAt).toLocaleString()} 自动重试；${retry.error}`;
          w.event('triage', '事项复核等待自动恢复', detail, p.id);
          w.recordControllerProgress(`review-cooldown:${event.id}:${retry.attempts}`, detail);
        }
      }
      throw e;
    } finally {
      finishActivity();
      if (this.activity) c.phase = "running";
      c.lastFinishedAt = Date.now();
      await w.store.save();
    }
  }
  private async turn(
    signal: AbortSignal,
    text?: string,
    channel?: ControllerChannel,
    sourceId?: string,
    incoming?: Message[],
    publish: (commit: () => Promise<void>) => Promise<void> = commit => commit(),
    committed = () => {},
  ) {
    const w = this.w,
      p = this.project,
      c = p?.controller,
      anchor = incoming?.[0];
    w.requireLogin();
    if (!p || !c) throw new Error("请先配置主控 Agent");
    const sameChannel = () =>
      !channel ||
      (p.id === channel.projectId && p.bot?.appId === channel.appId && (!channel.generation || p.bot.generation === channel.generation));
    if (!sameChannel()) throw new Error("主控通道已变化，请重新发送");
    if (w.s.paused) throw new Error("工作台已暂停");
    if (!text && !c.enabled) return;
    const owner = w.s.account!.username;
    if (anchor && incoming!.some(source => !pendingMessages(w.s, { controllerId: p.id, since: c.since }).some(m => m.id === source.id))) return;
    if (
      !text && !anchor &&
      (!c.enabled ||
        Date.now() - (c.lastFinishedAt ?? c.lastRun ?? 0) < c.intervalSeconds * 1000)
    )
      return;
    if (sourceId && (w.s.triaged.includes(sourceId) || contextState(p).completedInputs?.includes(sourceId))) return;
    if (text) text = redactLogin(text);
    const source: Message | undefined = text
      ? w.s.messages.find(m => m.id === sourceId) ?? {
          id: sourceId ?? randomUUID(),
          chatId: `bot:${p.id}`,
          seq: Date.now(),
          senderId: owner,
          senderName: owner,
          text,
          time: channel?.receivedAt ?? Date.now(),
          hikbotGeneration: channel?.generation,
          ...channel?.evidence,
          own: false,
        }
      : undefined;
    if (source?.quote?.text) source.quote.text = redactLogin(source.quote.text);
    const hikbot = channel?.generation && source ? { generation: channel.generation, receivedAt: source.time, messageId: source.id } : undefined;
    await refreshProjectProfiles(w, !anchor);
    let newMessages = source ? [source] : incoming ?? [];
    if (anchor) {
      const state=contextState(p),knownChats=new Set(w.s.messages.map(m=>m.chatId));
      state.selectionCount = (state.selectionCount ?? 0) + 1;
      state.messageChatOrder=[...(state.messageChatOrder ?? []).filter(id=>id!==anchor.chatId && knownChats.has(id)),anchor.chatId];
    }
    let conversation = newMessages.length ? [] : await this.sessions.history();
    let samples = anchor ? [] : styleSamples(w.s, p, conversation, newMessages);
    if (!newMessages.length && !samples.length) {
      this.maintain(signal);
      await this.advance();
      return;
    }
    if (!w.host.control) throw new Error("当前宿主不支持主控会话");
    c.phase = "running";
    const activityId = anchor ? "message:" + anchor.id : "foreground";
    this.beginActivity(p, signal, newMessages, newMessages.length ? (anchor ? "正在整理对话" : "正在处理主控对话") : "正在整理表达习惯", anchor ? "messages" : text ? "conversation" : "style", undefined, activityId);
    c.lastStartedAt = Date.now();
    c.error = undefined;
    c.noticeError = undefined;
    if (source) {
      if (!w.s.messages.some(m => m.id === source.id)) w.s.messages.push(source);
    }
    try {
      await w.store.save();
      if (channel && source && p.chatSessionId) {
        if (source.attachment) await readControllerImages(w, p.assistant, owner, [source], [], signal);
        if (!sameChannel()) throw new Error("主控通道已变化，请重新发送");
        if (w.host.controllerChat || w.host.controllerNotice) {
          const input = source.controllerInput ??= {};
          const reply = input.nativeReply ??= { sessionId: p.chatSessionId, state: "pending" };
          // Establish the generation baseline before producing an answer. The
          // transcript and outbox remain durable even if extraction later fails.
          await w.syncControllerConversation();
          if (!sameChannel()) throw new Error("主控通道已变化，请重新发送");
          if (reply.state !== "completed") {
            await w.store.save();
            if (w.host.controllerChat) await w.host.controllerChat(p.assistant, reply.sessionId, source.text, signal, channel.generation, hikbot);
            else await w.host.controllerNotice!(p.assistant, reply.sessionId, `HikBot · ${owner}：\n${source.text}`, signal);
            reply.state = "completed";
            await w.store.save();
          }
          await w.syncControllerConversation();
        }
      }
      const archive = new ControllerArchive(p.assistant.path);
      const projects = await availableProjects(w);
      let history: Message[] = [];
      let result: import("./controller-schema.js").ControllerResult;
      let round: Awaited<ReturnType<typeof retrieveControllerRound>> | undefined;
      const nativeVersions = new Map<string, string>();
      const nativeChats = new Map<string, string>();
      if (anchor) {
        round = await retrieveControllerRound(w, p, newMessages, signal);
        result = round.result;
        history = round.history;
        if (result.deferred) throw new Error(result.answer || "本条消息证据不足，稍后重试");
        await archive.put("messages", anchor.id, [...newMessages, ...history]);
      } else {
        // Expand only around admitted group mentions. Background replies remain
        // evidence, never independent inbox/processing entries.
        const expanded: Message[] = [];
        const covered = new Map<string, number[]>();
        for (const anchor of newMessages) {
          if (!w.s.chats.some(chat => chat.id === anchor.chatId && chat.kind === "group")) continue;
          if (covered.get(anchor.chatId)?.some(seq => seq === anchor.seq)) continue;
          expanded.push(...await w.history(anchor.chatId, anchor.seq));
          covered.set(anchor.chatId, [...(covered.get(anchor.chatId) ?? []), anchor.seq]);
        }
        const historyForBatch = () => conversationHistory(
          [...new Map([...expanded, ...w.s.messages].map(m => [m.id, m])).values()]
            .filter(m => !isBotMessage(w.s, m) && (!w.s.chats.some(chat => chat.id === m.chatId && chat.kind === "group") ||
              (m.time >= groupMessageCutoff() && newMessages.some(n => n.chatId === m.chatId && m.seq >= Math.max(1, n.seq - 69) && m.seq <= n.seq + 30)))), newMessages,
        );
        history = historyForBatch();
        const retrieved = await archive.searchMessages(newMessages.map(m=>m.text).join("\n"), new Set([...newMessages,...history].map(m=>m.id)));
        history.push(...retrieved.filter(m=>!isBotMessage(w.s, m) && !w.s.blockedChatIds?.includes(m.chatId) &&
          w.s.chats.some(c => c.id === m.chatId && c.kind === "direct")));
        history.sort((a,b)=>a.time-b.time);
        await w.processMessages(newMessages, () => readControllerImages(w, p.assistant, owner, newMessages, history, signal));
        const incompleteChats = new Set([...newMessages, ...history].filter(m => m.attachment?.kind === "image" && m.attachment.reading?.state !== "read").map(m => m.chatId));
        if (newMessages.length) conversation = await this.sessions.history();
        samples = styleSamples(w.s, p, conversation, [...history, ...newMessages])
          .filter(m => !incompleteChats.has(m.chatId));
        const instructions = await readFile(join(w.packageRoot, "agent/controller.md"), "utf8");
        const sessions = this.sessions;
        const ceiling = await sessions.budget() - sessions.count(instructions) - 512;

        let input;
        while (true) {
          try {
            const plan = sessions.allocation(newMessages.map(m => m.text).join("\n"), { newMessages, history }, ceiling, newMessages);
            input = assembleContext(w.s, p, newMessages, history, conversation, { ...plan, count: sessions.count }, undefined, projects, samples, hikbot); break;
          }
          catch (e) { if (source || newMessages.length <= 1) throw e; newMessages.pop(); history = historyForBatch(); }
        }
        history = input.history;
        samples = input.styleSamples;
        for (const t of w.s.todos.filter(t => input.existingTodos.some(row => "id" in row && row.id === t.id))) {
          nativeVersions.set(t.id, digest(w.s.todos.find(todo => todo.id === t.id)));
          nativeChats.set(t.chatId, digest(w.s.messages.filter(m => m.chatId === t.chatId)));
        }
        if (!newMessages.length && !input.styleSamples.some(m => m.styleFresh)) {
          c.phase = "idle";
          this.maintain(signal);
          await this.advance();
          return;
        }
        await new ControllerArchive(p.assistant.path).put("messages", [...newMessages, ...samples].map(m => m.id).join(":"), [...history, ...newMessages, ...samples]);
        result = controllerResultSchema.parse(
          await w.processMessages(newMessages, () => w.host.control!(
            p.assistant,
            JSON.stringify({...input,mode:"interaction"}),
            signal,
            undefined,
            this.reportOutputFor(),
          )),
        );
        const missing = (result.todoTransitions ?? []).flatMap(decision => {
          const todo = w.s.todos.find(t => t.id === decision.todoId && t.controllerId === p.id && !w.isTodoBlocked(t));
          return todo && !nativeVersions.has(todo.id) ? [todo] : [];
        });
        if (source && missing.length) {
          for (const todo of missing) {
            input.existingTodos.push(structuredClone(todo));
            nativeVersions.set(todo.id, digest(todo));
            nativeChats.set(todo.chatId, digest(w.s.messages.filter(m => m.chatId === todo.chatId)));
            const known = new Set(history.map(m => m.id));
            const chat = w.s.messages.filter(m => m.chatId === todo.chatId);
            const latest = Math.max(0, ...chat.map(m => m.seq));
            history.push(...chat.filter(m => todo.messageIds.includes(m.id) || m.seq >= latest - 14)
              .filter(m => !known.has(m.id)));
          }
          if (sessions.count(input) > ceiling) throw Error("本人指令关联事项超过上下文预算");
          result = controllerResultSchema.parse(await w.host.control!(p.assistant,
            JSON.stringify({ ...input, mode: "interaction", validationFeedback: ["已读取指令关联事项，请核对本人原话与原事项后重新判断。"] }), signal));
        }
        // Native/chat turns already have a visible answer. Extraction should only
        // add another notice when it changed work state or found missing evidence.
        if (result.contextRequests?.length || result.deferred) throw new Error("当前交互回合不支持后台取证请求");
      }
      if (!round && result.ownerAttention) await checkOwnerAttention(w, p, result, {
        existingTodos: w.s.todos.filter(t => nativeVersions.has(t.id)), messages: [...newMessages, ...history], proposedItems: result.items,
      }, signal);
      let automatic: Awaited<ReturnType<typeof prepareAutomaticReply>> | undefined;
      const proposal = result.automaticReply;
      if (proposal) {
        try {
          automatic = await prepareAutomaticReply(w,proposal,newMessages,[...newMessages,...history],signal,round?.input);
        } catch (error) {
          // The reply is optional only if every one of its inputs is accounted
          // for by an item, which still goes through all normal commit checks.
          if (!(error instanceof ReplyVerificationTimeout) || !proposal.messageIds.every(id =>
            result.items.some(item => item.messageIds.includes(id)))) throw error;
          automatic = {suppressed:true, reason:error.message};
          // The model wrote its narrative before verification. Derive the
          // receipt and native handoff from the accepted work instead.
          const subject = result.items.slice(0,3).map(item=>item.title).join("、");
          result.answer = `已整理 ${result.items.length} 项：${subject}。${error.message}。`;
          result.handoff = result.answer;
          if (round) round.summary = result.handoff;
          delete result.automaticReply;
        }
        if (!automatic.reply && !automatic.suppressed && !result.items.length) {
          const source=newMessages.find(m=>proposal.messageIds.includes(m.id))!;
          result.items.push({topic:"answer:"+source.id,title:"核对消息并答复",detail:source.text || source.attachment?.reading?.detail || "核对来源截图后答复",action:"answer",messageIds:proposal.messageIds,
            steps:["补充证据后再答复"],suggestion:automatic.reason,needsClarification:false});
        }
      }
      const unread = [...newMessages, ...history].filter(m => m.attachment?.kind === "image" && m.attachment.reading?.state !== "read");
      const incompleteChats = new Set(unread.map(m => m.chatId));
      let recordUpdate = false;
      signal.throwIfAborted();
      await publish(() => w.serial(async () => {
        if (
          w.s.account?.username !== owner ||
          w.s.paused ||
          p.controller !== c ||
          !sameChannel()
        )
          throw new Error("主控状态已变化，结果未写入");
        if (newMessages.some(m => w.s.blockedChatIds?.includes(m.chatId) || m.time < (w.s.chatResumedAt?.[m.chatId] ?? 0)))
          throw new Error("消息来源群的屏蔽设置已变化，本轮结果未写入");
        if (samples.some(m => w.s.blockedChatIds?.includes(m.chatId) || m.time < (w.s.chatResumedAt?.[m.chatId] ?? 0)))
          throw new Error("表达样本来源群的屏蔽设置已变化，本轮结果未写入");
        round?.assertCurrent();
        if (automatic?.reply && !currentPreparedReply(w,automatic.reply)) throw new Error("自动答复的会话证据已变化");
        if (result.todoTransitions?.length) {
          for (const d of result.todoTransitions) {
            const t = w.s.todos.find(t => t.id === d.todoId);
            if(!round && !nativeVersions.has(d.todoId))throw Error("事项状态尚未完整读取，不能关闭或重开");
            if (!round && (!t || nativeVersions.get(d.todoId) !== digest(t) || nativeChats.get(t.chatId) !== digest(w.s.messages.filter(m => m.chatId === t.chatId))))
              throw new Error("关闭或重开期间事项或会话已变化，请重新核对");
          }
        }
        const transitions = validateTodoTransitions(w, result, [...history, ...newMessages], new Set((round?.versions ?? nativeVersions).keys()), Date.now(), source ?? newMessages.find(m => m.chatId === `bot:${p.id}` && m.senderId === owner));
        const evidence = new Map(
          [...history, ...newMessages].map((m) => [m.id, m]),
        );
        const mixedText = newMessages.length > 1 && newMessages.every(plainTurnText);
        const plannedTitles = new Map<string,string>();
        const validated = result.items.map((d) => {
          const sources = d.messageIds.map((id) => evidence.get(id));
          if (
            sources.some((m) => !m) ||
            new Set(d.messageIds).size !== d.messageIds.length ||
            !sources.some((m) => newMessages.some((n) => n.id === m!.id)) ||
            new Set(sources.map((m) => m!.chatId)).size !== 1
          )
            throw new Error("主控待办来源无效");
          if (d.recommendedProjectId && !w.s.projects.some(project => project.id === d.recommendedProjectId && !project.controller))
            throw new Error("主控推荐项目无效");
          if (new Set(d.projectMatches?.map(m => m.projectId)).size !== (d.projectMatches?.length ?? 0) ||
            d.projectMatches?.some(m => !projects.some(p => p.id === m.projectId) || m.messageIds.some(id => !d.messageIds.includes(id))))
            throw new Error("项目匹配证据或候选无效");
          const first = controllerItemSource(w.s,p.id,newMessages,d,evidence)!;
          if (incompleteChats.has(first.chatId)) {
            d.needsClarification = true;
            d.suggestion = ("同会话仍有未读取的图片，请补充清晰图片或确认其内容。\n" + d.suggestion).slice(0, 2000);
          }
          const old = matchingTodo(w.s.todos, d, first);
          if (old && (round?.versions ?? nativeVersions).get(old.id) !== digest(old))
            throw new Error("取证后待办状态已变化，重新读取后再处理");
          const crossCoordination=!!old && first.chatId!==old.chatId && [old.chatId,first.chatId].every(id=>w.s.chats.some(chat=>chat.id===id && chat.kind==="direct"));
          const knownCoordination=!!old?.coordinationMerges?.length && d.messageIds.every(id=>old.messageIds.includes(id));
          if(crossCoordination && !knownCoordination && (!round || !("todoIdentityReviews" in round.input) ||
            !round.input.todoIdentityReviews.some(review=>review.todoId===old!.id && review.sameTodo && review.key===digest([digest(old),d]))))
            throw Error("跨会话协调缺少当前原事项的独立关联依据");
          if (old?.feedbackOnly && sources.some(m => m!.chatId !== old.chatId || ![old.senderId,owner].includes(m!.senderId)))
            throw new Error("反馈必须来自原事项会话和参与者");
          if (old && w.isTodoBlocked(old)) throw new Error("待办来源群已屏蔽");
          if (d.todoId && !old) throw new Error("主控更新引用无效");
          const incoming = sources.filter(m => newMessages.some(n => n.id === m!.id));
          if (!incoming.some(m => {
            const policy = controllerMessagePolicy(w.s, m!, p.id);
            return policy.canCreate || Boolean(old && policy.updateTodoIds.includes(old.id));
          })) throw new Error("群待办必须引用本轮有效的 @ 本人或 @ 所有人入口");
          if (d.deploymentNotice && !d.messageIds.includes(d.deploymentNotice.messageId)) throw Error("上线通知请求必须属于本事项来源");
          const notice = reviewedNotice(old ?? first, d, [...newMessages,...history], owner, w.s.replies);
          if (old && transitions.some(transition => transition.todo === old))
            throw Error("同一事项不能同时更新和变更关闭状态");
          const titleKey = JSON.stringify([first.chatId,first.senderId,d.title]);
          const id = old?.id ?? (mixedText ? undefined : plannedTitles.get(titleKey)) ?? digest([first.chatId,first.senderId,d.topic]).slice(0,24);
          if (!old && !mixedText) plannedTitles.set(titleKey,id);
          return {d, first, old, notice, id, crossCoordination};
        });
        if (mixedText && new Set(validated.map(item => item.id)).size !== validated.length)
          throw Error("同一文字批次的多项结论指向同一待办，请重新核对各事项来源");
        if (result.memories.some(memory => !memory.messageIds.some(id => newMessages.some(m => m.id === id)))) throw new Error("记忆变更必须引用本轮用户消息");
        const memories = updateCommunicationStyle(
          updateMemories(c.memories, result.memories.filter(memory => memory.messageIds.every(id => !incompleteChats.has(evidence.get(id)?.chatId ?? ""))), evidence, owner, w.s.projects),
          result.communicationStyles ?? [], samples, contextState(p).styleProcessed ?? []);
        // Archive the accepted model decision before publishing its business effects.
        let roundPath: string | undefined;
        if (anchor && round) {
          const saved = await archive.put("rounds", anchor.id, {
            sourceId:anchor.id, sourceIds:newMessages.map(m => m.id), chatId:anchor.chatId,
            time:Date.now(), summary:round.summary, input:round.input, result,
            todoIds:[...new Set([...transitions.map(t => t.todo.id), ...validated.map(item => item.id)])],
          });
          roundPath = saved.path;
          round.assertCurrent();
          if (validated.some(item => matchingTodo(w.s.todos,item.d,item.first) !== item.old))
            throw Error("归档期间事项归属已变化，重新核对");
          if (automatic?.reply && !currentPreparedReply(w,automatic.reply)) throw Error("归档期间答复证据已变化");
        }
        // Persist referenced expanded evidence for provenance and rule checks,
        // without turning it into a new processing trigger.
        const referenced = new Set([...result.items.flatMap(d => d.messageIds), ...transitions.flatMap(({decision}) => decision.messageIds), ...memories.flatMap(m => m.messageIds), ...(result.automaticReply?.claims.flatMap(c=>c.sourceIds)??[])]);
        for (const m of history) if (referenced.has(m.id) && !w.s.messages.some(saved => saved.id === m.id)) w.s.messages.push(m);
        const changes: string[] = [];
        const createdTitles: string[] = [];
        for (const { todo, decision, actor } of transitions) {
          applyTodoTransition(todo, decision, actor);
          changes.push(`- ${decision.kind === "close" ? "关闭" : "重开"}事项：${todo.title} · ${decision.reason}`);
        }
        for (const { d, first, old, notice, id, crossCoordination } of validated) {
          if(old && crossCoordination){
            const fresh=d.messageIds.filter(id=>!old.messageIds.includes(id));
            if(fresh.length){
              delete old.coordinationReceipt;
              old.requestMessageIds??=[...old.messageIds];
              old.messageIds=[...new Set([...old.messageIds,...d.messageIds])];
              (old.coordinationUpdates??=[]).push({chatId:first.chatId,messageIds:[...d.messageIds],summary:d.detail});
              changes.push(`- 归入原事项的跨会话协调：${old.title}`);
            }
            continue;
          }
          if (old?.feedbackOnly) {
            const latestKnown = Math.max(0,...w.s.messages.filter(m=>old.messageIds.includes(m.id)).map(m=>m.time));
            const latestIncoming = Math.max(...d.messageIds.map(id=>evidence.get(id)!.time));
            old.messageIds = [...new Set([...old.messageIds,...d.messageIds])];
            if (latestIncoming >= latestKnown && !["closed","dismissed"].includes(old.state)) {
              // Refresh communication and tracking content while retaining execution scope.
              Object.assign(old,{title:d.title,detail:d.detail,steps:d.steps,suggestion:d.suggestion,
                acceptance:d.acceptance ?? old.acceptance,questions:d.questions ?? old.questions,needsClarification:d.needsClarification});
              if (notice) applyReviewedNotice(old,notice);
              if (old.progression) old.progression.nextStep=d.suggestion;
              changes.push(`- 更新反馈跟踪：${old.title}`);
            }
            continue;
          }
          if (old) {
            if (notice && digest(notice)!==digest(old.deploymentNotice) && old.controllerId === p.id && !["dismissed","closed"].includes(old.state)) {
              applyReviewedNotice(old,notice);
              changes.push(`- 已跟踪上线通知：${old.title}`);
            }
            if (["pending","running"].includes(old.state) || canResumeInvestigation(old,w.s.runs)) {
              const before = JSON.stringify(old);
              const latestKnown = Math.max(0, ...w.s.messages.filter(m => old.messageIds.includes(m.id)).map(m => m.time));
              const latestIncoming = Math.max(...d.messageIds.map(id => evidence.get(id)!.time));
              if (latestIncoming < latestKnown) {
                // Backfill preserves provenance without regressing a newer decision.
                old.messageIds = [...new Set([...old.messageIds, ...d.messageIds])];
                if (before !== JSON.stringify(old)) changes.push(`补充历史来源 ${old.id.slice(0, 8)} · ${old.title}`);
                continue;
              }
              if(d.messageIds.some(id=>!old.messageIds.includes(id)))delete old.coordinationReceipt;
              const running=old.state==="running";
              if (old.state === "failed") {
                if (!d.messageIds.some(id => !old.messageIds.includes(id))) continue;
                old.state = "pending";
                old.progression!.inputKey = "";
                delete old.progression!.waitKey;
                delete old.progression!.errorKind;
              }
              if (old.progression && d.needsClarification && !running) old.progression.phase = "waiting";
              if(old.progression)old.progression.evidencePending=true;
              Object.assign(old, {
                title: d.title,
                detail: d.detail,
                action: d.action,
                steps: d.steps,
                suggestion: d.suggestion,
                recommendedProjectId: d.recommendedProjectId ?? old.recommendedProjectId,
                projectMatches: d.projectMatches ?? old.projectMatches, questions: d.questions, acceptance: d.acceptance, contextComplexity: d.contextComplexity,
                sourceQuestions: old.sourceQuestions?.filter(q=>d.questions?.includes(q)), questionItems: old.questionItems?.filter(q=>d.questions?.includes(q.text)),
                routingCheckedAt: Date.now(),
                needsClarification: d.needsClarification,
                messageIds: [...new Set([...old.messageIds, ...d.messageIds])],
                controllerId: p.id,
                topic: old.topic ?? d.topic,
              });
              if (before !== JSON.stringify(old)) changes.push(`- 更新待办：${old.title}`);
            }
            continue;
          }
          if (
            w.s.todos.some(
              (t) =>
                t.id === id ||
                (!mixedText && t.chatId === first.chatId &&
                  t.senderId === first.senderId &&
                  t.title === d.title),
            )
          )
            continue;
          createdTitles.push(d.title);
          changes.push(`- 新增待办：${d.title}`);
          w.s.todos.push({
            ...d,
            routingCheckedAt: Date.now(),
            requestMessageIds: [...d.messageIds], requestAction: d.action,
            id,
            chatId: first.chatId,
            senderId: first.senderId,
            senderName: first.senderName,
            target: structuredClone(p.target),
            projectId: p.id,
            controllerId: p.id,
            state: "pending",
            createdAt: Date.now(),
          });
        }
        if (automatic?.reply) {
          recordPreparedReply(w,automatic.reply);
          if (automatic.reply.recommendation) result.answer += "\n\n已生成待发送回复，请在来源会话确认后发送。";
        }
        if (changes.length) {
          const notice = "**待办变化**\n\n" + changes.join("\n");
          result.answer += "\n\n" + notice;
        }

        if (anchor && round && roundPath) {
          if (p.chatSessionId && w.host.controllerRecord) contextState(p).completedRound = {
            sourceId: anchor.id, sessionId: p.chatSessionId, summary: round.summary,
            record: `**消息处理**\n\n${result.answer}\n\n交接：${round.summary}`, archive: roundPath,
          };
          if (contextState(p).messageRetries) for (const m of newMessages) delete contextState(p).messageRetries![m.id];
          round.clearRetrieval();
        }
        recordUpdate = !anchor && (changes.length > 0 || unread.length > 0 || JSON.stringify(memories) !== JSON.stringify(c.memories));
        c.memories = memories;
        contextState(p).styleProcessed = [...new Set([...(contextState(p).styleProcessed ?? []), ...samples.map(styleSampleKey)])];
        w.s.triaged = [
          ...new Set([...w.s.triaged.filter(id => !unread.some(m => m.id === id)), ...newMessages.filter(m => !unread.includes(m)).map((m) => m.id)]),
        ];
        const context = contextState(p);
        context.completedInputs = [...new Set([...(context.completedInputs ?? []), ...newMessages.filter(m=>m.id.startsWith("native:") && w.s.triaged.includes(m.id)).map(m=>m.id)])];
        if (source?.controllerInput && !unread.includes(source)) {
          source.controllerInput.answer = result.answer;
          source.controllerInput.completedAt = Date.now();
          if (channel && (channel.receiptId || channel.replyViaOutbox) &&
              !(source.controllerInput.nativeReply?.state === "completed" && w.host.controllerChat && w.host.controllerRecords))
            w.queueControllerNotice("direct-answer:" + source.id, result.answer);
          const receipt = p.botMessages.find(r => r.id === source.controllerInput!.receiptId);
          if (receipt) { receipt.state = "processed"; receipt.answer = result.answer; receipt.replyQueued = true; }
        }
        if(contextState(p).messagePriority)contextState(p).messagePriority=contextState(p).messagePriority!.filter(id=>!w.s.triaged.includes(id));
        c.lastRun = Date.now();
        p.memory = JSON.stringify(
          { preferences: c.preferences, memories: c.memories },
          null,
          2,
        );
        await writeFile(join(p.assistant.path, "MEMORY.md"), p.memory, {
          mode: 0o600,
        });
        if (unread.length) result.answer += `\n图片读取未完成（${unread.length} 张）：` + unread.slice(0, 8).map(m => `${m.id}（${m.attachment!.reading?.detail ?? "尚未读取"}）`).join("；") + (unread.length > 8 ? "；其余见原消息图片标记。" : "");
        // A direct reply on a host without transcript sync already includes the changes.
        if (newMessages.length && (!channel || (w.host.controllerChat && w.host.controllerRecords))) {
          const sections = [
            result.ownerAttention && (changes.length > 0 || newMessages.some(m => !m.own && m.senderId !== owner)) && !newMessages.every(m => w.s.todos.some(t => t.feedbackOnly && t.messageIds.includes(m.id))) && attentionNotice(result.ownerAttention),
            createdTitles.length ? newTodoNotice(createdTitles) : undefined,
          ].filter(Boolean);
          if (sections.length) w.queueControllerNotice("intake:" + digest(newMessages.map(m => m.id)), sections.join("\n\n---\n\n"));
        }
        w.event("triage", unread.length ? "主控整理存在未读取图片" : "主控已整理消息", result.answer.slice(0, 300), p.id);
        await w.store.save();
        if (anchor) this.maintain(signal, "batch");
      }));
      this.activities.delete(activityId); committed();
      if (recordUpdate && result.answer && p.chatSessionId && w.host.controllerRecord) {
        try {
          await w.host.controllerRecord(p.chatSessionId, result.answer, "update:" + digest([...newMessages, ...samples].map(m => m.id)));
        } catch (e) {
          c.noticeError = e instanceof Error ? e.message : "工作记录保存失败";
          w.event("triage", "主控工作记录未保存", c.noticeError, p.id);
        }
      }
      signal.throwIfAborted();
      await this.advance();
      await w.flushAutomaticReplies();
      await w.syncControllerConversation();
      await w.flushControllerNotices();
      if (!anchor) this.maintain(signal);
      c.phase = "idle";
      return result.answer;
    } catch (e) {
      c.phase = "error";
      c.error = e instanceof Error ? e.message : "主控整理失败";
      throw e;
    } finally {
      this.activities.delete(activityId);
      if (this.activity) c.phase = "running";
      // Both success and failure start a new interval; no catch-up burst after a slow request.
      c.lastFinishedAt = Date.now();
      await w.store.save();
    }
  }
  advance() {
    this.w.controllerSignal.throwIfAborted();
    // Handoff must not keep the UI busy behind a slow extraction request.
    // Dispatch rechecks current identity, pause and capacity under w.serial.
    if (this.advancing) { this.advancementPool.wake(); return this.advancing; }
    this.advancing = this.dispatchPending().finally(() => { this.advancing = undefined; });
    return this.advancing;
  }
  private async dispatchPending() {
    const p = this.project, state = this.w.s, signal = this.w.controllerSignal;
    if (!p?.controller?.enabled || p.controller.autoProgress === "off" || state.paused) return;
    const c = p.controller, attempted = new Set<string>();
    const current = () => !signal.aborted && this.w.s === state && this.project === p && c.enabled &&
      c.autoProgress !== "off" && !state.paused && !c.pendingConfiguration;
    const take = () => {
      const active = state.runs.filter(r => ["running", "queued", "unknown"].includes(r.state));
      if (this.w.workerWaits.occupied(p.id) >= c.maxWorkers) return;
      const todo = state.todos.find(t => {
        if (t.autoAdvance === false || t.controllerId !== p.id || !(t.state === "pending" || incompleteDelivery(t, state.runs)) ||
          this.w.isTodoBlocked(t) || attempted.has(digest([t.id,todoInputKey(t)]))) return false;
        const target = t.confirmedProject?.id ?? highMatch(t)?.projectId ?? c.rules.find(r => matchesRule(r,t,state.messages))?.targetProjectId;
        if (target && active.some(r => r.projectId === target)) return false;
        return !(t.autoAdvance !== true && !t.confirmedProject && c.historyImportedAt && t.messageIds.some(id => {
          const source = state.messages.find(m => m.id === id);
          return !source || source.time < c.historyImportedAt!;
        }));
      });
      if (todo) attempted.add(digest([todo.id,todoInputKey(todo)]));
      return todo;
    };
    await this.advancementPool.run(c.maxWorkers, take, async todo => {
      try {
        if (await advanceTodo(this.w, todo)) return;
        if (todo.progression || todo.autoAdvance !== true || !current()) return;
        const rule = c.rules.find(r => matchesRule(r, todo, state.messages));
        if (!rule || todo.projectId !== p.id && rule.targetProjectId !== todo.projectId) return;
        if (!state.runs.some(r => r.projectId === rule.targetProjectId && ["running","queued","unknown"].includes(r.state)))
          await this.w.dispatchController(todo.id, rule.targetProjectId, rule.id);
      } catch (error) {
        if (current()) this.w.event("execute", "自动推进待处理", error instanceof Error ? error.message : "推进失败", p.id);
      }
    }, current);
    if (this.w.s === state && !signal.aborted) await this.w.store.save();
  }

}
export function matchesRule(r: DispatchRule, t: Todo, messages: Message[]) {
  const sources = (t.requestMessageIds ?? t.messageIds).map((id) => messages.find((m) => m.id === id));
  const sameScope = !t.requestMessageIds || (t.requestAction === t.action &&
    t.requestMessageIds.every(id => t.messageIds.includes(id)) &&
    t.messageIds.every(id => messages.some(m => m.id === id && m.chatId === t.chatId)));
  return (
    r.enabled && sameScope &&
    t.needsClarification === false &&
    r.expiresAt > Date.now() &&
    r.chatIds.includes(t.chatId) &&
    r.actions.includes(t.action) &&
    sources.length > 0 &&
    sources.every(
      (m) =>
        m &&
        !m.own &&
        m.chatId === t.chatId &&
        m.senderId === t.senderId &&
        r.senderIds.includes(m.senderId) &&
        m.text.includes(r.keyword),
    )
  );
}
