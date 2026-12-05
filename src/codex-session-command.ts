import type { ReviewTarget } from "./codex-protocol.generated.js";

export type CodexSessionCommand =
  | { name: "compact" }
  | { name: "review"; target: ReviewTarget }
  | { name: "mcp"; reload: boolean }
  | { name: "skills"; reload: boolean }
  | { name: "diff-remote" };

const reviewHint = "branch <分支>、commit <提交 SHA> 或 custom <审查要求>；留空审查未提交变更";
const commands = [
  { name: "review", description: "用 Codex 审查代码", input: { hint: reviewHint } },
  { name: "compact", description: "用 Codex 压缩当前线程的上下文" },
  { name: "mcp", description: "查看或重载当前 Codex 会话的 MCP 服务状态", input: { hint: "留空查看状态，或输入 reload 重新加载配置" } },
  { name: "skills", description: "查看或重新扫描当前工作区的 Codex 技能", input: { hint: "留空查看技能，或输入 reload 重新扫描磁盘" } },
  { name: "diff-remote", description: "用 Codex 对比当前工作区与远端基准提交的差异" },
] as const;

export function codexCommandRequiresHistory(command: CodexSessionCommand): boolean {
  return command.name === "compact" || command.name === "review";
}

function parseCommand(name: string, raw: string): CodexSessionCommand {
  const args = raw.trim();
  if (name === "compact") {
    if (args) throw Error("压缩命令无需参数");
    return { name };
  }
  if (name === "diff-remote") {
    if (args) throw Error("远端差异对比命令无需参数");
    return { name };
  }
  if (name === "mcp" || name === "skills") {
    if (!args) return { name, reload: false };
    if (args === "reload") return { name, reload: true };
    throw Error(`用法为 /${name} [reload]`);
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
          try { command = parseCommand(definition.name, rawInput ?? ""); }
          catch (error) { return { kind: "error", text: (error as Error).message }; }
          await submit(agent, command, commandId, signal);
          return { kind: "success", text: "已提交，结果将显示在本轮对话中。" };
        },
      }));
    }
  } catch (error) { dispose(); throw error; }
  return dispose;
}

export function queuedCodexCommand(session: any, message: any): CodexSessionCommand | undefined {
  if (!message || message.source?.rpcId !== "codex-command:" + message.id) return;
  const record = session.snapshotEvents().findLast((event: any) => event.type === "command/run" && event.data.commandId === message.id);
  if (commands.some(command => command.name === record?.data.name))
    return parseCommand(record.data.name, record.data.args ?? "");
}

export function commandMessage(command: CodexSessionCommand, commandId: string) {
  const suffix = "reload" in command && command.reload ? " reload" : "";
  return { id: commandId, role: "user", source: { kind: "user", rpcId: "codex-command:" + commandId },
    content: [{ type: "text", text: "/" + command.name + suffix }] };
}
