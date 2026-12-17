import { resolve } from "node:path";
import { sessionPromptMode } from "./dsh-codex-model.js";
import type { Host, Target } from "./types.js";

type LocalTarget = Extract<Target, { kind: "local" }>;
type Receipt = { state: "pending" | "done" | "failed"; answer: string };

// Read only the turn containing this request; later desktop replies stay local.
function promptReceipt(session: any, requestId: string): Receipt | undefined {
  let turn: number | undefined, inputTurn: number | undefined, found = false, answer = "";
  for (const event of session.snapshotEvents()) {
    if (event.seq < (session.inheritedEventCount ?? 0)) continue;
    if (event.type === "turn/start") turn = event.data.turn;
    if (event.type === "user/message" && event.data.source?.rpcId === requestId) {
      found = true; inputTurn = turn;
    }
    if (!found || turn !== inputTurn) continue;
    if (event.type === "assistant/message")
      answer = (event.data.message?.content ?? []).map((b: any) => b.type === "text" ? b.text : b.type === "image" ? "[图片，请在 DSH 查看附件]" : "").filter(Boolean).join("\n");
    if (event.type === "turn/end")
      return { state: event.data.reason?.kind === "completed" ? "done" : "failed", answer };
  }
  return found ? { state: "pending", answer } : undefined;
}

/** Continue ordinary native conversations without changing their model, tools or CLI. */
export class DshConversations {
  private pending = new Map<string, { requestId: string; check: () => void; stop: () => void }>();
  constructor(private ctx: any, private uncertain: (id: string) => boolean) {}
  onEvent(session: any, event: any) { if (event.type === "turn/end") this.pending.get(session.id)?.check(); }
  dispose() { for (const request of this.pending.values()) request.stop(); }
  private workspace(target: LocalTarget, sessionId?: string) {
    const workspace = this.ctx.workspaceRegistry.list().find((w: any) => String(w.id) === target.workspaceId && resolve(w.path) === resolve(target.path));
    if (!workspace) throw Error("通道所属项目已变化，请在项目设置核对执行目标。");
    if (sessionId && (!workspace.sessionIds.includes(sessionId) || this.ctx.workspaceRegistry.archivedSessionIds.includes(sessionId)))
      throw Error("关联对话已归档、移除或不属于当前项目，请使用 /switch 重新选择。");
    return workspace;
  }
  async list(target: LocalTarget, signal: AbortSignal): ReturnType<NonNullable<Host["projectConversations"]>> {
    signal.throwIfAborted();
    this.workspace(target);
    const { items } = await this.ctx.sessionController.list({}, signal);
    signal.throwIfAborted();
    const workspace = this.workspace(target), ids = new Set(workspace.sessionIds), archived = new Set(this.ctx.workspaceRegistry.archivedSessionIds);
    if (!Array.isArray(items)) throw Error("DSH 未返回有效对话列表。");
    return items.filter((item: any) => typeof item.sessionId === "string" && /^[\w-]{1,256}$/.test(item.sessionId) &&
      ids.has(item.sessionId) && !archived.has(item.sessionId) && typeof item.cwd === "string" && resolve(item.cwd) === resolve(target.path))
      .map((item: any) => ({ id: item.sessionId, title: typeof item.projections?.values?.title === "string" ? item.projections.values.title : "未命名对话", running: Boolean(item.running) }));
  }
  async prompt(target: LocalTarget, sessionId: string, text: string, requestId: string, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted();
    this.workspace(target, sessionId);
    const resolved = await this.ctx.sessionController.agents.resolveAgent(sessionId);
    signal.throwIfAborted();
    this.workspace(target, sessionId);
    if ("error" in resolved) throw resolved.error;
    const { agent } = resolved;
    if (typeof agent.session.header.cwd !== "string" || resolve(agent.session.header.cwd) !== resolve(target.path))
      throw Error("关联对话的实际目录与当前项目不一致，请重新关联。");
    const previous = promptReceipt(agent.session, requestId);
    if (previous?.state === "done") {
      await this.ctx.sessions.flush(agent.session);
      signal.throwIfAborted(); this.workspace(target, sessionId);
      return this.answer(previous, sessionId);
    }
    if (previous?.state === "failed" || previous && agent.status !== "running")
      throw Error("上次通道输入未正常完成，请在原对话核对后重新发送。");
    if (this.pending.has(sessionId) || !previous && (agent.status === "running" || agent.inbox?.nextTurn?.length || agent.inbox?.nextStep?.length))
      throw Error("关联对话正在运行或有排队输入，请等待当前回合结束后再发送。");
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(30 * 60 * 1000)]);
    let finish!: (error?: unknown, answer?: string) => void, settled = false, settling = false;
    const completion = new Promise<string>((accept, reject) => {
      const stop = () => finish(Error("等待对话答复已结束，请在原对话核对进度。"));
      finish = (error, answer) => {
        if (settled) return;
        settled = true;
        bounded.removeEventListener("abort", stop);
        this.pending.delete(sessionId);
        if (error) reject(error); else accept(answer!);
      };
      const check = () => {
        if (settled || settling) return;
        const receipt = promptReceipt(agent.session, requestId);
        if (!receipt || receipt.state === "pending") return;
        settling = true;
        void this.ctx.sessions.flush(agent.session).then(() => {
          try { this.workspace(target, sessionId); bounded.throwIfAborted(); finish(undefined, this.answer(receipt, sessionId)); }
          catch (error) { finish(error); }
        }, (error: unknown) => finish(error));
      };
      this.pending.set(sessionId, { requestId, check, stop });
      bounded.addEventListener("abort", stop, { once: true });
      if (bounded.aborted) stop();
    });
    void completion.catch(() => {});
    try {
      bounded.throwIfAborted();
      const submitted = previous ? Promise.resolve() : this.ctx.sessionController.prompt({ sessionId, requestId, mode: sessionPromptMode(this.ctx), clientTimeZone: "Asia/Shanghai", content: [{ type: "text", text }] }, bounded);
      return await Promise.race([completion, submitted.then(() => {
        this.pending.get(sessionId)?.check();
        return completion;
      })]);
    } catch (error) { finish(error); throw error; }
  }
  private answer(receipt: Receipt, sessionId: string) {
    if (receipt.state !== "done" || this.uncertain(sessionId)) throw Error("对话未取得确定完成回执，请在 DSH 原对话核对进度。");
    return receipt.answer || "本轮已结束，未返回文字答复，请在 DSH 原对话查看。";
  }
}
