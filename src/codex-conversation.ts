import { queuedCodexCommand } from "./codex-session-command.js";
import { bindSessionExecutor } from "./dsh-session-driver.js";
import { randomUUID } from "node:crypto";
import { codexUserMessage, type CodexInputSdk } from "./codex-input.js";

/** Adapt DSH's public conversation I/O. No DSH model step, prompt, tools or compaction runs here. */
export function codexConversation(agent: any, ctx: any, sdk: CodexInputSdk,
  selected: () => boolean, execute: (request: any) => AsyncIterable<any>, changing = () => false, cliName = () => "Codex CLI", validateModel = () => {}, held = (_message: any) => false) {
  const emit = (name: string, data: unknown) => sdk.emitAgentEvent?.(ctx, agent, name, data);
  function ready() {
    for (const target of ["next-step", "next-turn"] as const) {
      const pending = target === "next-step" ? agent.inbox.nextStep : agent.inbox.nextTurn;
      for (let index = pending.length - 1; index >= 0; index--) if (!codexUserMessage(pending[index])) agent.inbox.splice(target, index, 1, []);
    }
    return agent.inbox.nextStep.some((message: any) => !held(message)) || agent.inbox.nextTurn.length > 0;
  }
  return bindSessionExecutor(agent, {
    selected, changing, ready,
    admit(message) {
      if (!codexUserMessage(message)) return false;
      if (agent.status !== "running") validateModel();
      if (!sdk.appendRecord || !sdk.emitAgentEvent) throw Error("当前 DSH SDK 不支持 " + cliName());
      return true;
    },
    async run(turn, signal) {
      const position = { turn, step: 1 };
      let reason: any = { kind: "completed" }, opened = false;
      agent.session.append("turn/start", { turn });
      try {
        // Claim only user I/O already admitted by the DSH inbox. Generated contexts never enter this path.
        const command = queuedCodexCommand(agent.session, agent.inbox.nextTurn[0]);
        const steps = command ? [] : agent.inbox.nextStep.map((message: any, index: number) => ({ message, index }))
          .filter(({ message }: any) => !held(message));
        const messages = [...steps.map(({ message }: any) => message), ...agent.inbox.nextTurn.slice(0, 1)];
        agent.session.append([
          ...(command ? [] : messages.map(message => ["user/message", message, { surfaceOp: "append" }])),
          ...steps.reverse().map(({ index }: any) => ["agent/inbox/spliced", { target: "next-step", start: index, removedCount: 1, inserted: [] }]),
          ...(agent.inbox.nextTurn.length ? [["agent/inbox/spliced", { target: "next-turn", start: 0, removedCount: 1, inserted: [] }]] : []),
        ]);
        for (const message of messages) emit("agent/inbox/claimed", { message, turn });
        signal.throwIfAborted();
        const selection = agent.model.current();
        agent.session.append("step/start", position); opened = true;
        let text = "", usage;
        for await (const chunk of execute({ sessionId: agent.id, ...selection, messages, command, signal })) {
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
        reason = signal.aborted ? { kind: "aborted", reason: { kind: signal.reason.kind, ...(signal.reason.kind === "hook" ? { reason: signal.reason.reason } : {}) } } : {
          kind: "error", error: { code: "CODEX", message: error instanceof Error ? error.message : String(error) },
        };
        if (!signal.aborted) emit("agent/error", { ...position, error });
      } finally {
        if (opened) agent.session.append("step/end", position);
        agent.session.append("turn/end", { turn, reason });
        await ctx.sessions.flush(agent.session);
      }
      return reason.kind === "completed";
    },
  });
}
