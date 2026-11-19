import { codexMedia } from "./codex-media.js";
import type { CodexNotification } from "./codex-harness.js";
import { CodexRunMetrics } from "./codex-metrics.js";

/** Persist presentation events without steering or executing any Codex work. */
export class CodexMirror {
  private pending = new Map<string, CodexNotification[]>();
  private timer?: ReturnType<typeof setTimeout>;
  private ids = new Set<string>();
  private lastAnswer?: string;
  private failed = false;
  private diagnostics = new Set<string>();
  private media = new Set<Promise<void>>();
  async whenIdle() { await Promise.allSettled([...this.media]); this.flush(); }
  threadId?: string;
  private metrics = new CodexRunMetrics(() => this.threadId);
  constructor(private session: any, private position: { turn: number; step: number }, readonly runId: string,
    private appendRecord: (session: any, type: string, data: unknown) => unknown) {
    this.publish("plugin:amr-codex/start", { ...position, runId });
  }
  get healthy() { return !this.failed; }
  private publish(type: string, data: unknown) {
    try { this.appendRecord(this.session,type,data); }
    catch { this.failed = true; } // Presentation cannot terminate native Codex work.
  }
  accept(event: CodexNotification) {
    const p = event.params ?? {};
    const metrics = this.metrics.accept(event);
    if (metrics) this.publish("plugin:amr-codex/metrics", { ...this.position, runId: this.runId, metrics });
    if (event.method === "amr/runtime") this.publish("plugin:amr-codex/runtime", { ...this.position, runId: this.runId, ...p });
    if (event.method.startsWith("amr/") || event.method === "thread/tokenUsage/updated") {
      if (["amr/runtime", "amr/responseMetric", "thread/tokenUsage/updated"].includes(event.method)) return metrics;
    }
    const eventThread = p.threadId ?? p.thread?.id;
    if (event.method === "item/completed" && ["imageView", "imageGeneration"].includes(p.item?.type)) {
      const task = codexMedia(p.item).then(image => {
        if (image) this.accept({ method: "amr/media", params: { itemId: p.item.id, threadId: eventThread, image } });
      }).catch(() => {}).finally(() => this.media.delete(task));
      this.media.add(task);
    }
    if (this.threadId && eventThread && eventThread !== this.threadId) {
      this.publish("plugin:amr-codex/subagent",{...this.position,runId:this.runId,event});
      return metrics;
    }
    const turnId = p.turnId ?? p.turn?.id ?? "current";
    if (event.method === "amr/retry503" || event.method === "error" || event.method === "turn/completed" && (p.turn?.error || this.diagnostics.has(turnId))) {
      this.diagnostics.add(turnId);
      this.publish("plugin:amr-codex/diagnostic", { ...this.position, runId: this.runId, turnId, event });
    }
    const id = event.method === "turn/plan/updated" ? "turn-plan:" + p.turnId : p.item?.id ?? p.itemId;
    if (typeof id !== "string") return metrics;
    if (event.method === "turn/plan/updated") event = { ...event, params: { ...p, itemId: id } };
    if (event.method === "item/completed" && p.item?.type === "agentMessage" && p.item.phase !== "commentary") this.lastAnswer = id;
    this.ids.add(id);
    const list = this.pending.get(id) ?? [];
    list.push(event);
    this.pending.set(id, list);
    if (event.method === "item/started" || event.method === "item/completed") this.flush();
    else this.timer ??= setTimeout(() => this.flush(), 40);
    return metrics;
  }
  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    for (const [itemId, events] of this.pending) this.publish("plugin:amr-codex/item", { ...this.position, runId: this.runId, itemId, events });
    this.pending.clear();
  }
  settle(event: any) {
    if (!this.lastAnswer) {
      const text = (event.data.message.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n");
      if (!text) return;
      this.lastAnswer = "native-final-" + event.seq;
      this.accept({ method: "item/completed", params: { item: { id: this.lastAnswer, type: "agentMessage", text, phase: "final_answer" } } });
    }
    this.accept({ method: "amr/settled", params: { itemId: this.lastAnswer, seq: event.seq, messageId: event.data.message.id, time: event.time } });
    this.flush();
  }
  end(interrupted = false) {
    if (interrupted) for (const itemId of this.ids) this.accept({ method: "amr/interrupted", params: { itemId } });
    else for (const itemId of this.ids) if (itemId.startsWith("turn-plan:")) this.accept({ method: "amr/plan-completed", params: { itemId } });
    this.flush();
  }
}
