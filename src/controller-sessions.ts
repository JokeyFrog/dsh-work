import { redactLogin } from "./controller-credentials.js";
import { isBotMessage, controllerMessagePolicies, canCreateControllerTodo } from "./message-context.js";
import { randomUUID } from "node:crypto";
import type { Workbench } from "./workbench.js";
import type { Assistant, Message, WorkProject } from "./types.js";
import { ControllerArchive } from "./controller-archive.js";
import { assembleContext, contextState, digest, relevance, type NativeEntry, type ContextCheckpoint } from "./controller-context.js";
import { inputBudget, allocateTokens, contextComplexity } from "./context-budget.js";
import { memoryPaused } from "./memory-center.js";

export class ControllerSessions {
  constructor(private w: Workbench, private p: WorkProject) {}
  get archive() { return new ControllerArchive(this.p.assistant.path); }
  async budget(assistant: Assistant = this.p.assistant, signal = this.w.controllerSignal) {
    return await this.w.host.controllerBudget?.(assistant, signal) ?? inputBudget();
  }
  count = (value: unknown) => {
    if (!this.w.host.countTokens) throw new Error("当前宿主未提供 token 计量");
    return this.w.host.countTokens(value);
  };
  allocation(query: string, evidence: unknown, ceiling: number, messages: Message[] = []) {
    const linked = new Set(controllerMessagePolicies(this.w.s, messages, this.p.id).flatMap(m => m.updateTodoIds));
    const tasks = this.w.s.todos.filter(t => linked.has(t.id) || relevance(JSON.stringify(t), query) > 0);
    return allocateTokens(ceiling, contextComplexity(query, tasks), this.count({ evidence, tasks, preferences: this.p.controller!.preferences }));
  }
  bind(id: string) {
    const owner = this.w.s.account?.username;
    const state = contextState(this.p);
    if (!state.sessions.some(s => s.id === id)) state.sessions.push({ id, startedAt: Date.now() });
    this.w.host.bindControllerContext?.(id, async (query, available) => {
      this.w.controllerSignal.throwIfAborted();
      if (owner !== this.w.s.account?.username || memoryPaused(this.w.s)) throw new Error("账号或主控状态已变化");
      const limit = available?.limit ?? await this.budget();
      const entries = await this.history(false);
      query ||= entries.slice(-2).map(e=>e.text).join("\n");
      const recalled = await this.archive.searchMessages(query, new Set());
      const history = recalled.filter(m => {
        if (isBotMessage(this.w.s, m) || this.w.s.blockedChatIds?.includes(m.chatId)) return false;
        return canCreateControllerTodo(this.w.s, m, this.p.id);
      });
      const plan = this.allocation(query, { query, history, recent: entries.slice(-12) }, limit - 1024);
      if (available?.remaining !== undefined) plan.limit = Math.min(plan.limit, available.remaining - 128);
      const input = assembleContext(this.w.s, this.p, [], history, entries, { ...plan, count: this.count }, query, undefined, [], available?.hikbot);
      this.w.controllerSignal.throwIfAborted();
      return { text: JSON.stringify(input), limit };
    });
  }
  async history(persist = true) {
    const sessions=contextState(this.p).sessions;
    const versions=await this.w.host.controllerHistoryVersions?.(sessions.map(s=>s.id));
    const cached=versions?.size ? await this.archive.index.histories(versions) : new Map<string,NativeEntry[]>();
    const changed:{id:string;revision:string;entries:NativeEntry[]}[]=[];
    const rows:NativeEntry[][]=[];
    // Cold rebuilds are bounded; warm preparations use one metadata listing and the derived index.
    for(let offset=0;offset<sessions.length;offset+=4){
      rows.push(...await Promise.all(sessions.slice(offset,offset+4).map(async session=>{
        const saved=cached.get(session.id);
        if(saved)return saved;
        const entries=await this.sessionHistory(session.id,persist), revision=versions?.get(session.id);
        if(revision)changed.push({id:session.id,revision,entries});
        return entries;
      })));
    }
    if(changed.length)await this.archive.index.rememberHistories(changed);
    const result=this.w.host.redactControllerHistory?.(rows.flat()) ?? rows.flat();
    if(persist)await this.archiveInactive(result);
    return result;
  }
  private async archiveInactive(entries:NativeEntry[]) {
    if(!this.w.host.archiveControllerSession)return;
    const state=contextState(this.p), now=Date.now(),owner=this.w.s.account?.username;
    const current=()=>!this.w.controllerSignal.aborted && this.w.controller.project===this.p && this.w.s.account?.username===owner && !this.w.s.paused;
    const pending=new Set(entries.filter(e=>e.input && e.time>=(state.captureSince ?? Infinity) &&
      !state.completedInputs?.includes("native:"+e.id) && !this.w.s.triaged.includes("native:"+e.id)).map(e=>e.id.slice(0,e.id.lastIndexOf(":"))));
    for (const notice of this.w.s.channelNotices ?? [])
      if (notice.native && notice.state === "pending" && notice.sessionId) pending.add(notice.sessionId);
    for (const message of this.w.s.messages) {
      const reply = message.controllerInput?.nativeReply;
      if (reply?.state === "pending") pending.add(reply.sessionId);
    }
    const recent=new Set(state.sessions.slice(-32).map(s=>s.id));
    const candidates=state.sessions.filter(s=>s.archivedAt && s.checkpoint && !s.nativeArchivedAt &&
      s.archivedAt<now-86400000 && (s.nativeArchiveRetryAt ?? 0)<=now && s.id!==this.p.chatSessionId && !recent.has(s.id) && !pending.has(s.id)).slice(0,8);
    let changed=false;
    for(const segment of candidates){
      if(!current())break;
      try{
        await this.verify(segment.checkpoint!);
        if(!current())break;
        // No forced stop: the native gate refuses running, queued and other active sessions.
        if(!await this.w.host.archiveControllerSession(segment.id))break;
        segment.nativeArchivedAt=Date.now();delete segment.nativeArchiveRetryAt;
      }catch{segment.nativeArchiveRetryAt=Date.now()+60000;}
      changed=true;
    }
    if(changed && current())await this.w.store.save();
  }
  private async sessionHistory(id: string, persist = true) {
    const stored = await this.archive.get<NativeEntry[]>("sessions", id) ?? [];
    const current = this.w.host.controllerHistory ? await this.w.host.controllerHistory(id) : [];
    const merged = [...new Map([...stored, ...current].map(e => [e.id, {...e, text: redactLogin(e.text)}])).values()];
    if (persist && current.length) await this.archive.put("sessions", id, merged);
    return merged;
  }
  async checkpoint(entries: NativeEntry[], signal: AbortSignal, independent = false, readySummary?: string): Promise<ContextCheckpoint> {
    if (!readySummary && !this.w.host.summarizeController) throw new Error("当前宿主不支持主控交接总结");
    const state = contextState(this.p);
    // Resume the exact archived snapshot even if new turns arrived while the model was working.
    if (state.summaryProgress) {
      const snapshot = await this.archive.get<NativeEntry[]>("sessions", "checkpoint:" + state.summaryProgress.id);
      if (!snapshot || digest(snapshot) !== state.summaryProgress.id) throw new Error("未完成总结的原始证据校验失败");
      entries = snapshot;
    }
    const id = digest(entries), previous = await this.archive.get<ContextCheckpoint>("checkpoints", id);
    if (previous) { await this.verify(previous); return previous; }
    const evidence = await this.archive.put("sessions", "checkpoint:" + id, entries);
    const prior = independent ? undefined : state.checkpoint, covered = new Set(prior?.sourceIds ?? []);
    const pieces = entries.filter(e => !covered.has(e.id)).flatMap(entry =>
      (entry.text.match(/[\s\S]{1,1000}/g) ?? [""]).map(text => ({ ...entry, text })));
    const progress = await this.archive.get<{ offset: number; summary: string; digest: string }>("checkpoints", "progress:" + id);
    if (progress && (progress.digest !== evidence.digest || !Number.isInteger(progress.offset) || progress.offset < 0 || progress.offset > pieces.length || typeof progress.summary !== "string" || this.count(progress.summary) > 1200)) throw new Error("未完成总结的进度校验失败");
    let offset = progress?.offset ?? (readySummary ? pieces.length : 0), summary = progress?.summary ?? readySummary ?? prior?.summary ?? "";
    state.summaryProgress = { id, offset, total: pieces.length, updatedAt: Date.now() };
    state.maintenanceError = undefined;
    await this.w.store.save();
    const limit = Math.min(12000, allocateTokens(await this.budget() - 1000, "deep").limit);
    while (offset < pieces.length) {
      signal.throwIfAborted();
      const batch: NativeEntry[] = [];
      let end = offset;
      while (end < pieces.length && this.count([...batch, pieces[end]]) <= limit - 1200) batch.push(pieces[end++]!);
      if (!batch.length) throw new Error("单条交接证据超过 token 预算，原始记录保留");
      const prefix: NativeEntry[] = summary ? [{ id: "previous-summary", role: "summary", text: summary, time: 0 }] : [];
      summary = await this.w.host.summarizeController!(this.p.assistant, [...prefix, ...batch], signal);
      if (!summary.trim() || this.count(summary) > 1200) throw new Error("交接总结为空或过长");
      signal.throwIfAborted();
      offset = end;
      await this.archive.put("checkpoints", "progress:" + id, { offset, summary, digest: evidence.digest });
      state.summaryProgress = { id, offset, total: pieces.length, updatedAt: Date.now() };
      await this.w.store.save();
    }
    signal.throwIfAborted();
    const checkpoint = { id, summary, sourceIds: entries.map(e => e.id), archive: evidence.path, digest: evidence.digest, createdAt: Date.now() };
    await this.archive.put("checkpoints", id, checkpoint);
    return checkpoint;
  }
  private async verify(checkpoint: ContextCheckpoint) {
    const evidence = await this.archive.get<NativeEntry[]>("sessions", "checkpoint:" + checkpoint.id);
    if (!evidence || digest(evidence) !== checkpoint.digest || digest(evidence.map(e=>e.id)) !== digest(checkpoint.sourceIds)) throw new Error("交接总结的原始证据缺失或校验失败");
  }
  async maintain(signal: AbortSignal, force: boolean | "batch" = false) {
    const p = this.p, state = contextState(p), host = this.w.host, owner = this.w.s.account?.username, id = p.chatSessionId;
    const assertCurrent = () => { signal.throwIfAborted(); if (this.w.s.account?.username !== owner || this.w.s.paused || !this.w.s.projects.includes(p) || p.chatSessionId !== id) throw new Error("主控交接已取消"); };
    if (!id) return;
    if (!host.controllerHistory || !host.createControllerSession) {
      if (force === "batch") throw new Error("当前宿主不支持主控批次交接，消息保持待处理");
      return;
    }
    const locked = <T>(action: (lockedSignal: AbortSignal) => Promise<T>) => host.withControllerMaintenance
      ? host.withControllerMaintenance(id, signal, action) : action(signal);
    const round = state.completedRound?.sessionId === id ? state.completedRound : undefined;
    const history = await locked(async lockedSignal => {
      lockedSignal.throwIfAborted(); assertCurrent();
      if (round) {
        const evidence = await this.archive.get<{ summary: string; sourceId: string }>("rounds", round.sourceId);
        if (!evidence || evidence.summary !== round.summary || evidence.sourceId !== round.sourceId) throw new Error("消息回合归档校验失败");
        if (!host.controllerRecord) throw new Error("当前宿主不支持保存消息处理记录");
        await host.controllerRecord(id, round.record, "round:" + round.sourceId);
      }
      return this.sessionHistory(id);
    });
    const active = history.filter(e => e.id.startsWith(id + ":"));
    const needed = round || (force === "batch" ? active.length > 0 : force || this.count(active) > await this.budget());
    if (!state.rotation && !state.summaryProgress && !needed) {
      if (state.maintenanceError) { state.maintenanceError = undefined; await this.w.store.save(); }
      return;
    }
    // Remote summarization must not hold the Agent maintenance lock or the controller input queue.
    const readySummary = round && history.length && history.every(e => e.text === round.record) ? round.summary : undefined;
    const checkpoint = state.rotation?.checkpoint ?? await this.checkpoint(history, signal, true, readySummary);
    assertCurrent();
    state.checkpoint = checkpoint;
    state.summaryProgress = undefined;
    await this.w.store.save();
    await locked(async lockedSignal => {
      const assertLocked = () => { lockedSignal.throwIfAborted(); assertCurrent(); };
      assertLocked();
      // Preserve turns that finished during summarization; they remain independently retrievable.
      await this.sessionHistory(id);
      assertLocked();
      if (!state.rotation) {
        state.rotation = { id: randomUUID(), from: id, to: "session-" + randomUUID(), checkpoint, stage: "prepared" };
        await this.archive.put("handoffs", state.rotation.id, state.rotation);
        await this.w.store.save();
      }
      const rotation = state.rotation;
      await this.verify(rotation.checkpoint);
      assertLocked();
      const next = await host.createControllerSession!(p.assistant, rotation.to);
      assertLocked();
      if (next !== rotation.to) throw new Error("交接目标与已登记会话不一致");
      rotation.stage = "created";
      this.bind(next);
      await this.w.store.save();
      // Durable completion is written before publishing the active pointer; replay uses the same target.
      await this.archive.put("handoffs", rotation.id, { ...rotation, stage: "ready", completedAt: Date.now() });
      assertLocked();
      const old = state.sessions.find(s => s.id === rotation.from);
      if (old) { old.archivedAt = Date.now(); old.checkpoint = checkpoint; }
      p.chatSessionId = next;
      state.rotation = undefined;
      state.maintenanceError = undefined;
      state.maintenanceRetryAt = undefined;
      if (round) state.completedRound = undefined;
      await this.w.store.save();
    });
  }
}
