import { businessError, type ToolOutcome } from "./codex-result.js";

interface Item {
  success?: boolean; status?: string; type: string; exitCode?: number | null; error?: unknown; failure?: unknown;
  result?: { isError?: boolean; structuredContent?: unknown; content?: unknown[] } | null;
}
export function codexToolOutcome(item: Item): ToolOutcome {
  const content = Array.isArray(item.result?.content) && item.result.content.find(part => part && typeof part === "object" && "type" in part && part.type === "text");
  const reason = businessError(item.result?.structuredContent ?? (content && typeof content === "object" && "text" in content ? content.text : undefined));
  if (reason) return reason;
  if (["failed", "declined", "cancelled", "canceled", "interrupted", "blocked"].includes(item.status ?? "") ||
      item.success === false || item.error || item.failure || item.result?.isError) return "failure";
  if (item.type === "commandExecution")
    return item.exitCode == null ? "unknown" : item.exitCode === 0 ? "success" : "failure";
  return "success";
}
export function codexToolSucceeded(item: Item) { return codexToolOutcome(item) === "success"; }
export const resultLabel = { validation:"业务校验失败", failure:"失败", unknown:"待确认", success:"已完成" };
