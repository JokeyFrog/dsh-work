import { randomUUID } from "node:crypto";
import { codexUserMessage, type CodexInputSdk } from "./codex-input.js";

/** Adapt DSH's public conversation I/O. No DSH model step, prompt, tools or compaction runs here. */
export function codexConversation(agent: any, ctx: any, sdk: CodexInputSdk,
  selected: () => boolean, execute: (request: any) => AsyncIterable<any>, changing = () => false) {
  const own = new Map<string, PropertyDescriptor | undefined>();
  const original = { send: agent.send, cancel: agent.cancel, whenIdle: agent.whenIdle, runMaintenance: agent.runMaintenance };
  let prototype = agent;
  while (prototype && !Object.getOwnPropertyDescriptor(prototype, "status")) prototype = Object.getPrototypeOf(prototype);
  const status = Object.getOwnPropertyDescriptor(prototype, "status")!;
  const nativeStatus = () => status.get ? status.get.call(agent) : status.value;
  let activity: Promise<void> | undefined, abort: AbortController | undefined, disposed = false, maintenance = false, wakeRequested = false;
  const emit = (name: string, data: unknown) => { try { sdk.emitAgentEvent?.(ctx, agent, name, data); } catch {} };
  function replace(name: string, descriptor: PropertyDescriptor) {
    own.set(name, Object.getOwnPropertyDescriptor(agent, name));
    Object.defineProperty(agent, name, { configurable: true, ...descriptor });
  }
  async function run() {
    while (!disposed && agent.inbox.hasPending && !abort?.signal.aborted) {
      for (const target of ["next-step", "next-turn"] as const) {
        const pending = target === "next-step" ? agent.inbox.nextStep : agent.inbox.nextTurn;
        for (let index = pending.length - 1; index >= 0; index--) if (!codexUserMessage(pending[index])) agent.inbox.splice(target, index, 1, []);
      }
      if (!agent.inbox.hasPending) break;
      const signal = abort!.signal;
      const turn = (agent.session.snapshotEvents().findLast((e: any) => e.type === "turn/start")?.data.turn ?? 0) + 1;
      const position = { turn, step: 1 };
      let reason: any = { kind: "completed" }, opened = false;
      agent.session.append("turn/start", { turn });
      try {
        // Claim only user I/O already admitted by the DSH inbox. Generated contexts never enter this path.
        const messages = [...agent.inbox.nextStep, ...agent.inbox.nextTurn.slice(0, 1)];
        agent.session.append([
          ...messages.map(message => ["user/message", message, { surfaceOp: "append" }]),
          ["agent/inbox/spliced", { target: "next-step", start: 0, removedCount: agent.inbox.nextStep.length, inserted: [] }],
          ...(agent.inbox.nextTurn.length ? [["agent/inbox/spliced", { target: "next-turn", start: 0, removedCount: 1, inserted: [] }]] : []),
        ]);
        for (const message of messages) emit("agent/inbox/claimed", { message, turn });
        signal.throwIfAborted();
        const selection = agent.model.current();
        agent.session.append("step/start", position); opened = true;
        let text = "", usage;
        for await (const chunk of execute({ sessionId: agent.id, ...selection, messages, signal })) {
          signal.throwIfAborted();
          if (chunk.type === "block-end" && chunk.block?.type === "text") text += chunk.block.text;
          if (chunk.type === "usage") usage = chunk.usage;
        }
        signal.throwIfAborted();
        // Native Codex records its stream as plugin items. DSH requires a stream array on the settled reply.
        agent.session.append("assistant/message", { ...position, stream: [], message: {
          id: randomUUID(), role: "assistant", source: { ...selection, kind: "model" }, content: [{ type: "text", text }],
        }, ...(usage ? { usage } : {}) }, { surfaceOp: "append" });
      } catch (error) {
        if (!signal.aborted) wakeRequested = false;
        reason = signal.aborted ? { kind: "aborted", reason: { kind: signal.reason.kind, ...(signal.reason.kind === "hook" ? { reason: signal.reason.reason } : {}) } } : {
          kind: "error", error: { code: "CODEX", message: error instanceof Error ? error.message : String(error) },
        };
        if (!signal.aborted) emit("agent/error", { ...position, error });
      } finally {
        if (opened) agent.session.append("step/end", position);
        agent.session.append("turn/end", { turn, reason });
        // DSH 0.2.2 keeps this cursor on its dormant loop. Synchronize only display
        // numbering so switching back to DSH cannot reuse a turn already rendered.
        agent.phase.lastTurn = turn;
        await ctx.sessions.flush(agent.session);
      }
      // Stop preserves queued input. Only a new wake after cancellation may resume it.
      if (signal.aborted || reason.kind === "error") break;
      abort = new AbortController();
    }
  }
  function wake() {
    if (disposed) return;
    if (activity || maintenance) { wakeRequested = true; return; }
    abort = new AbortController(); wakeRequested = false;
    let resolve!: () => void;
    activity = new Promise<void>(r => { resolve = r; });
    emit("agent/status", { status: "running" });
    const job = () => Promise.resolve().then(run);
    void (ctx.agents.withInitiator ? ctx.agents.withInitiator(agent, job) : job()).catch((error: unknown) => {
      emit("agent/error", { error });
    }).finally(() => {
      const replay = wakeRequested && agent.inbox.hasPending && !disposed;
      abort = undefined; activity = undefined; wakeRequested = false;
      emit("agent/status", { status: "idle" });
      if (replay) wake();
      resolve();
    });
  }
  replace("status", { get: () => activity ? "running" : nativeStatus() });
  replace("send", { value(message: any, target: string, wakeup: boolean) {
    if (changing()) throw Error("CLI 正在保存，请稍后重试");
    if (!activity && (!selected() || nativeStatus() === "running")) return original.send.call(agent, message, target, wakeup);
    if (!codexUserMessage(message)) return;
    if (disposed) throw Error("Codex 对话已关闭");
    if (!sdk.appendRecord || !sdk.emitAgentEvent) throw Error("当前 DSH SDK 不支持 Codex CLI，请更新 DSH");
    if (!["idle", "maintenance"].includes(agent.phase?.kind) || !Number.isSafeInteger(agent.phase.lastTurn))
      throw Error("当前 DSH 对话生命周期不兼容 Codex，请更新插件或 DSH");
    agent.inbox.splice(wakeup && abort?.signal.aborted ? "next-turn" : target, Infinity, 0, [message]);
    if (wakeup) wake();
  } });
  replace("cancel", { value(cause: any, options: any = {}) {
    try { original.cancel.call(agent, cause, options); }
    finally { wakeRequested = false; if (cause.kind === "disposed") disposed = true; abort?.abort(cause); }
  } });
  replace("whenIdle", { async value() {
    do { await activity; await original.whenIdle.call(agent); } while (activity);
  } });
  replace("runMaintenance", { value(job: any) {
    if (changing()) throw Error("CLI 正在保存，请稍后重试");
    if (activity) throw Error("对话正在运行");
    maintenance = true;
    try {
      return original.runMaintenance.call(agent, job).finally(() => {
        maintenance = false;
        if (wakeRequested && agent.inbox.hasPending && selected()) wake();
      });
    } catch (error) { maintenance = false; throw error; }
  } });
  return async () => {
    disposed = true; abort?.abort({ kind: "disposed" }); if (activity) await activity;
    for (const [name, descriptor] of own) {
      if (descriptor) Object.defineProperty(agent, name, descriptor);
      else delete agent[name];
    }
  };
}
