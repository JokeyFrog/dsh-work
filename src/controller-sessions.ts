import { randomUUID } from "node:crypto";
import type { Workbench } from "./workbench.js";
import type { WorkProject } from "./types.js";
import { ControllerArchive } from "./controller-archive.js";
import { assembleContext, contextState, digest, inputBudget, tokenEstimate, type NativeEntry, type ContextCheckpoint } from "./controller-context.js";

export class ControllerSessions {
  constructor(private w: Workbench, private p: WorkProject) {}
  get archive() { return new ControllerArchive(this.p.assistant.path); }
  async budget() { return inputBudget(await this.w.host.controllerCapacity?.(this.p.assistant)); }
  bind(id: string) {
    const owner = this.w.s.account?.username;
    const state = contextState(this.p);
    if (!state.sessions.some(s => s.id === id)) state.sessions.push({ id, startedAt: Date.now() });
    this.w.host.bindControllerContext?.(id, async (query) => {
      if (owner !== this.w.s.account?.username || this.w.s.paused) throw new Error("账号或主控状态已变化");
      const limit = await this.w.host.controllerNativeBudget?.(this.p.assistant) ?? await this.budget();
      const entries = await this.history(false);
      query ||= entries.slice(-2).map(e=>e.text).join("\n");
      const recalled = await this.archive.searchMessages(query, new Set());
      const input = assembleContext(this.w.s, this.p, [], recalled.filter(m=>!this.w.s.blockedChatIds?.includes(m.chatId)), entries, Math.min(limit - 1024, 7000), query);
      return { text: JSON.stringify(input), limit };
    });
  }
  async history(persist = true) {
    const rows: NativeEntry[] = [];
    for (const session of contextState(this.p).sessions) {
      const stored = await this.archive.get<NativeEntry[]>("sessions", session.id) ?? [];
      const current = this.w.host.controllerHistory ? await this.w.host.controllerHistory(session.id) : [];
      const merged = [...new Map([...stored, ...current].map(e => [e.id, e])).values()];
      if (persist && current.length) await this.archive.put("sessions", session.id, merged);
      rows.push(...merged);
    }
    return rows;
  }
  async checkpoint(entries: NativeEntry[], signal: AbortSignal): Promise<ContextCheckpoint> {
    if (!this.w.host.summarizeController) throw new Error("当前宿主不支持主控交接总结");
    // Archive first. A summary never replaces its original evidence.
    const id = digest(entries), previous = await this.archive.get<ContextCheckpoint>("checkpoints", id);
    if (previous) { await this.verify(previous); return previous; }
    const evidence = await this.archive.put("sessions", "checkpoint:" + id, entries);
    const prior = contextState(this.p).checkpoint;
    let summary = prior?.summary ?? "", batch: NativeEntry[] = [];
    const covered = new Set(prior?.sourceIds ?? []);
    const limit = Math.min(await this.budget() - 2000, 12000);
    const flush = async () => {
      signal.throwIfAborted();
      const prior: NativeEntry[] = summary ? [{ id: "previous-summary", role: "summary", text: summary, time: 0 }] : [];
      summary = await this.w.host.summarizeController!(this.p.assistant, [...prior, ...batch], signal);
      if (!summary.trim() || tokenEstimate(summary) > 4800) throw new Error("交接总结为空或过长");
      batch = [];
    };
    // Split only the summarizer's view; source IDs and the complete original remain archived.
    for (const entry of entries.filter(e => !covered.has(e.id))) {
      const parts = entry.text.match(/[\s\S]{1,1000}/g) ?? [""];
      for (const text of parts) {
        const row = { ...entry, text };
        if (tokenEstimate([...batch, row]) > limit - 5000 && batch.length) await flush();
        batch.push(row);
      }
    }
    if (batch.length) await flush();
    signal.throwIfAborted();
    const checkpoint = { id, summary, sourceIds: entries.map(e => e.id), archive: evidence.path, digest: evidence.digest, createdAt: Date.now() };
    await this.archive.put("checkpoints", id, checkpoint);
    return checkpoint;
  }
  private async verify(checkpoint: ContextCheckpoint) {
    const evidence = await this.archive.get<NativeEntry[]>("sessions", "checkpoint:" + checkpoint.id);
    if (!evidence || digest(evidence) !== checkpoint.digest || digest(evidence.map(e=>e.id)) !== digest(checkpoint.sourceIds)) throw new Error("交接总结的原始证据缺失或校验失败");
  }
  async maintain(signal: AbortSignal, force = false) {
    const id = this.p.chatSessionId;
    if (id && this.w.host.withControllerMaintenance)
      return this.w.host.withControllerMaintenance(id, signal, locked => this.maintainLocked(locked, force));
    return this.maintainLocked(signal, force);
  }
  private async maintainLocked(signal: AbortSignal, force: boolean) {
    const p = this.p, state = contextState(p), host = this.w.host, owner = this.w.s.account?.username;
    const assertCurrent = () => { signal.throwIfAborted(); if (this.w.s.account?.username !== owner || this.w.s.paused || !this.w.s.projects.includes(p)) throw new Error("主控交接已取消"); };
    if (!p.chatSessionId || !host.controllerHistory || !host.createControllerSession) return;
    const history = await this.history(); assertCurrent();
    const active = history.filter(e => e.id.startsWith(p.chatSessionId + ":"));
    const limit = await this.budget();
    const checkpointNeeded = tokenEstimate(active) > limit || active.filter(e => e.role === "assistant").length >= 40;
    if (!state.rotation && !force && !checkpointNeeded) return;
    if (!state.rotation) {
      const checkpoint = await this.checkpoint(history, signal); assertCurrent();
      state.checkpoint = checkpoint;
      state.rotation = { id: randomUUID(), from: p.chatSessionId, to: "session-" + randomUUID(), checkpoint, stage: "prepared" };
      await this.archive.put("handoffs", state.rotation.id, state.rotation);
      await this.w.store.save();
    }
    const rotation = state.rotation;
    await this.verify(rotation.checkpoint);
    assertCurrent();
    const next = await host.createControllerSession(p.assistant, rotation.to);
    assertCurrent();
    if (next !== rotation.to) throw new Error("交接目标与已登记会话不一致");
    rotation.stage = "created";
    this.bind(next);
    await this.w.store.save();
    // Durable completion is written before publishing the active pointer; replay uses the same target.
    await this.archive.put("handoffs", rotation.id, { ...rotation, stage: "ready", completedAt: Date.now() });
    assertCurrent();
    const old = state.sessions.find(s => s.id === rotation.from);
    if (old) old.archivedAt = Date.now();
    p.chatSessionId = next;
    state.rotation = undefined;
    state.maintenanceError = undefined;
    await this.w.store.save();
  }
}
