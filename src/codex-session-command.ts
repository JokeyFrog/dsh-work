import type { ReviewTarget } from "./codex-protocol.generated.js";

export type CodexSessionCommand = { name: "compact" } | { name: "review"; target: ReviewTarget };

const reviewHint = "branch <分支>、commit <提交 SHA> 或 custom <审查要求>；留空审查未提交变更";
const commands = [
  { name: "review", description: "用 Codex 审查代码", input: { hint: reviewHint } },
  { name: "compact", description: "用 Codex 压缩当前线程的上下文" },
] as const;

function parseCommand(name: string, raw: string): CodexSessionCommand {
  const args = raw.trim();
  if (name === "compact") {
    if (args) throw Error("压缩命令无需参数");
    return { name };
  }
  if (!args) return { name: "review", target: { type: "uncommittedChanges" } };
  const [, kind, value] = /^(\S+)\s+([\s\S]+)$/.exec(args) ?? [];
  if (kind === "branch" && value && !value.startsWith("-") && !/[\s\x00-\x1f\x7f]/u.test(value))
    return { name: "review", target: { type: "baseBranch", branch: value } };
  if (kind === "commit" && value && /^[a-f\d]{4,64}$/i.test(value))
    return { name: "review", target: { type: "commit", sha: value, title: null } };
  if (kind === "custom" && value) return { name: "review", target: { type: "custom", instructions: value } };
  throw Error("用法为 /review " + reviewHint);
}

export function registerCodexCommands(registry: any, submit: (agent: any, command: CodexSessionCommand, commandId: string, signal: AbortSignal) => Promise<void>) {
  const disposers: (() => void)[] = [];
  const dispose = () => disposers.splice(0).reverse().forEach(remove => remove());
  try {
    for (const definition of commands) {
      disposers.push(registry.register({
        ...definition,
        async handler({ agent, rawInput, commandId, signal }: any) {
          let command: CodexSessionCommand;
          try { command = parseCommand(definition.name, rawInput); }
          catch (error) { return { kind: "error", text: (error as Error).message }; }
          await submit(agent, command, commandId, signal);
          return { kind: "success", text: "已提交，结果将显示在本轮对话中。" };
        },
      }));
    }
  } catch (error) { dispose(); throw error; }
  return dispose;
}

// Only the durable DSH command receipt can select an app-server operation on replay.
export function queuedCodexCommand(session: any, message: any): CodexSessionCommand | undefined {
  if (!message || message.source?.rpcId !== "codex-command:" + message.id) return;
  const record = session.snapshotEvents().findLast((e: any) => e.type === "command/run" && e.data.commandId === message.id);
  if (commands.some(command => command.name === record?.data.name))
    return parseCommand(record.data.name, record.data.args ?? "");
}

export function commandMessage(command: CodexSessionCommand, commandId: string) {
  return { id: commandId, role: "user", source: { kind: "user", rpcId: "codex-command:" + commandId },
    content: [{ type: "text", text: "/" + command.name }] };
}
