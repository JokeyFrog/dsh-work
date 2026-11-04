import { isBotMessage, controllerMessagePolicy } from "./message-context.js";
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
      const history = recalled.filter(m => {
        if (isBotMessage(this.w.s, m) || this.w.s.blockedChatIds?.includes(m.chatId)) return false;
        const policy = controllerMessagePolicy(this.w.s, m, this.p.id);
        return policy.canCreate;
      });
      const stateBudget = Math.min(limit - 1024, Math.max(7000, Math.floor(limit * .25)));
      const input = assembleContext(this.w.s, this.p, [], history, entries, stateBudget, query);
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
    const prior = state.checkpoint, covered = new Set(prior?.sourceIds ?? []);
    const pieces = entries.filter(e => !covered.has(e.id)).flatMap(entry =>
      (entry.text.match(/[\s\S]{1,1000}/g) ?? [""]).map(text => ({ ...entry, text })));
    const progress = await this.archive.get<{ offset: number; summary: string; digest: string }>("checkpoints", "progress:" + id);
    if (progress && (progress.digest !== evidence.digest || !Number.isInteger(progress.offset) || progress.offset < 0 || progress.offset > pieces.length || typeof progress.summary !== "string" || tokenEstimate(progress.summary) > 4800)) throw new Error("未完成总结的进度校验失败");
    let offset = progress?.offset ?? 0, summary = progress?.summary ?? prior?.summary ?? "";
    state.summaryProgress = { id, offset, total: pieces.length, updatedAt: Date.now() };
    state.maintenanceError = undefined;
    await this.w.store.save();
    const limit = Math.min(await this.budget() - 2000, 30000);
    while (offset < pieces.length) {
      signal.throwIfAborted();
      const batch: NativeEntry[] = [];
      let end = offset;
      while (end < pieces.length && (!batch.length || tokenEstimate([...batch, pieces[end]]) <= limit - 5000)) batch.push(pieces[end++]!);
      const prefix: NativeEntry[] = summary ? [{ id: "previous-summary", role: "summary", text: summary, time: 0 }] : [];
      summary = await this.w.host.summarizeController!(this.p.assistant, [...prefix, ...batch], signal);
      if (!summary.trim() || tokenEstimate(summary) > 4800) throw new Error("交接总结为空或过长");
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
  async maintain(signal: AbortSignal, force = false) {
    const p = this.p, state = contextState(p), host = this.w.host, owner = this.w.s.account?.username, id = p.chatSessionId;
    const assertCurrent = () => { signal.throwIfAborted(); if (this.w.s.account?.username !== owner || this.w.s.paused || !this.w.s.projects.includes(p) || p.chatSessionId !== id) throw new Error("主控交接已取消"); };
    if (!id || !host.controllerHistory || !host.createControllerSession) return;
    const locked = <T>(action: (lockedSignal: AbortSignal) => Promise<T>) => host.withControllerMaintenance
      ? host.withControllerMaintenance(id, signal, action) : action(signal);
    const history = await locked(async lockedSignal => { lockedSignal.throwIfAborted(); assertCurrent(); return this.history(); });
    const active = history.filter(e => e.id.startsWith(id + ":"));
    const needed = tokenEstimate(active) > await this.budget() || active.filter(e => e.role === "assistant").length >= 40;
    if (!state.rotation && !state.summaryProgress && !force && !needed) {
      if (state.maintenanceError) { state.maintenanceError = undefined; await this.w.store.save(); }
      return;
    }
    // Remote summarization must not hold the Agent maintenance lock or the controller input queue.
    const checkpoint = state.rotation?.checkpoint ?? await this.checkpoint(history, signal);
    assertCurrent();
    state.checkpoint = checkpoint;
    state.summaryProgress = undefined;
    await this.w.store.save();
    await locked(async lockedSignal => {
      const assertLocked = () => { lockedSignal.throwIfAborted(); assertCurrent(); };
      assertLocked();
      // Preserve turns that finished during summarization; they remain independently retrievable.
      await this.history();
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
      if (old) old.archivedAt = Date.now();
      p.chatSessionId = next;
      state.rotation = undefined;
      state.maintenanceError = undefined;
      await this.w.store.save();
    });
  }
}
