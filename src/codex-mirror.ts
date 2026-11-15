import type { CodexNotification } from "./codex-harness.js";

/** Persist presentation events without steering or executing any Codex work. */
export class CodexMirror {
  private pending = new Map<string, CodexNotification[]>();
  private timer?: ReturnType<typeof setTimeout>;
  private ids = new Set<string>();
  private lastAnswer?: string;
  private failed = false;
  threadId?: string;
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
    if (this.threadId && p.threadId && p.threadId !== this.threadId) {
      this.publish("plugin:amr-codex/subagent",{...this.position,runId:this.runId,event});
      return;
    }
    const id = event.method === "turn/plan/updated" ? "turn-plan:" + p.turnId : p.item?.id ?? p.itemId;
    if (typeof id !== "string") return;
    if (event.method === "turn/plan/updated") event = { ...event, params: { ...p, itemId: id } };
    if (event.method === "item/completed" && p.item?.type === "agentMessage" && p.item.phase !== "commentary") this.lastAnswer = id;
    this.ids.add(id);
    const list = this.pending.get(id) ?? [];
    list.push(event);
    this.pending.set(id, list);
    if (event.method === "item/started" || event.method === "item/completed") this.flush();
    else this.timer ??= setTimeout(() => this.flush(), 40);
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
