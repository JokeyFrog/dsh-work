import { appendCodexTerminalInput } from "./codex-terminal-input.js";
import type { TurnPlanStep } from "./codex-protocol.generated.js";
import { codexProjectionKey } from "./codex-projection-key.js";
/** UI-only projection of native app-server items. Original items remain in the session log. */
const subAgentActivityLabels: Record<string, string> = {
  started: "已启动",
  interacted: "交互更新",
  interrupted: "已中断",
  completed: "已完成",
};
export interface CodexItemState {
  item: any;
  status: "running" | "settled" | "interrupted";
  threadId?: string;
  nativeMessage?: { seq: number; messageId: string; time: number };
}
export function reduceCodexItem(previous: CodexItemState | undefined, event: { method: string; params?: any }): CodexItemState {
  const p = event.params ?? {};
  let item = { ...(previous?.item ?? { id: codexProjectionKey(event) }) };
  let status = previous?.status ?? "running";
  if (event.method === "item/started" || event.method === "item/completed") {
    item = { ...item, ...p.item };
    status = event.method === "item/completed" ? "settled" : "running";
    if (status === "settled") delete item.progress;
    if (p.item?.type === "enteredReviewMode") item = { id: item.id, type: "activity", label: "开始代码审查", text: p.item.review };
    if (p.item?.type === "exitedReviewMode") item = { id: item.id, type: "activity", label: "代码审查完成" };
    if (p.item?.type === "contextCompaction") item = { id: item.id, type: "activity", label: status === "settled" ? "上下文压缩完成" : "正在压缩上下文" };
    if (p.item?.type === "subAgentActivity") {
      const kindLabel = subAgentActivityLabels[p.item.kind] ?? p.item.kind ?? "活动";
      const detail = [p.item.agentPath || p.item.agentThreadId, p.item.model, p.item.reasoningEffort].filter(Boolean).join(" · ");
      item = { id: item.id, type: "activity", label: "子代理 · " + kindLabel, text: detail };
    }
    if (p.item?.type === "hookPrompt") {
      const fragments = Array.isArray(p.item.fragments) ? p.item.fragments.map((fragment: any) => fragment?.text ?? "").filter(Boolean).join("\n") : "";
      item = { id: item.id, type: "activity", label: "Hook 提示", text: fragments };
    }
  } else if (event.method === "item/agentMessage/delta") {
    item.type = "agentMessage";
    item.text = (item.text ?? "") + p.delta;
  } else if (event.method === "item/plan/delta") {
    item.type = "plan";
    item.text = (item.text ?? "") + p.delta;
  } else if (event.method === "turn/plan/updated") {
    item.type = "plan";
    const steps: TurnPlanStep[] = Array.isArray(p.plan) ? p.plan.filter((step: TurnPlanStep) => typeof step?.step === "string") : [];
    const explanation = typeof p.explanation === "string" ? p.explanation.trim() : "";
    const headings = explanation && !steps.some(step => step.step.trim() === explanation) ? [explanation] : [];
    item.text = [...headings, ...steps.map(step => `${step.status === "completed" ? "✓" : step.status === "inProgress" ? "→" : "○"} ${step.step}`)].join("\n\n");
  } else if (event.method === "amr/warning") {
    item = { id: item.id, type: "warning", label: p.label, text: p.text, count: (item.count ?? 0) + 1 };
    status = "settled";
  } else if (event.method === "amr/turn-diff-gzip") {
    item = { id: item.id, type: "turnDiff", gzip: p.gzip };
    status = "settled";
  } else if (event.method === "turn/diff/updated") {
    item = { id: item.id, type: "turnDiff", text: p.diff };
    status = "settled";
  } else if (event.method === "thread/goal/updated" || event.method === "thread/goal/cleared") {
    if (event.method === "thread/goal/cleared" && !previous?.item.type) return { item: { id: item.id }, status: "settled" };
    item = { id: item.id, type: "activity", label: "线程目标", text: p.goal?.objective ?? "目标已清除", detail: p.goal?.status };
  } else if (event.method === "hook/started" || event.method === "hook/completed") {
    item = { id: item.id, type: "activity", label: p.run?.eventName ?? "Codex Hook", text: p.run?.statusMessage, detail: p.run?.status };
  } else if (event.method === "item/autoApprovalReview/started" || event.method === "item/autoApprovalReview/completed") {
    item = { id: item.id, type: "activity", label: "权限审查", text: p.review?.rationale, detail: p.review?.status };
  } else if (event.method === "model/rerouted") {
    item = { id: item.id, type: "activity", label: "模型切换", text: [p.fromModel, p.toModel].join(" → ") };
  } else if (event.method === "item/fileChange/patchUpdated") {
    item.type = "fileChange";
    item.changes = p.changes;
  } else if (event.method === "item/fileChange/outputDelta") {
    item.type = "fileChange";
    item.output = (item.output ?? "") + p.delta;
  } else if (event.method === "item/mcpToolCall/progress") {
    if (status === "running") item.progress = p.message;
  } else if (event.method === "amr/plan-completed") {
    status = "settled";
  } else if (event.method === "item/reasoning/summaryPartAdded") {
    item.type = "reasoning";
    const parts = [...(item.summary ?? [])];
    const index = p.summaryIndex ?? 0;
    parts[index] ??= "";
    item.summary = parts;
  } else if (event.method === "item/reasoning/summaryTextDelta" || event.method === "item/reasoning/textDelta") {
    item.type = "reasoning";
    const key = event.method.includes("summary") ? "summary" : "content";
    const parts = [...(item[key] ?? [])];
    const index = p.summaryIndex ?? p.contentIndex ?? 0;
    parts[index] = (parts[index] ?? "") + p.delta;
    item[key] = parts;
  } else if (event.method === "item/commandExecution/outputDelta") {
    item.type = "commandExecution";
    item.aggregatedOutput = (item.aggregatedOutput ?? "") + p.delta;
  } else if (event.method === "item/commandExecution/terminalInteraction") {
    item.type = "commandExecution";
    item.stdin = appendCodexTerminalInput(item.stdin, p.stdin);
  } else if (event.method === "amr/media") {
    item.preview = p.image;
  } else if (event.method === "amr/settled") {
    return { ...previous, item, status: "settled", nativeMessage: p };
  } else if (event.method === "amr/interrupted" && status === "running") status = "interrupted";
  return { item, status, threadId: p.threadId ?? previous?.threadId, ...(previous?.nativeMessage ? { nativeMessage: previous.nativeMessage } : {}) };
}

/** Only embedded raster images are previewed; no SVG, remote fetch or executable URL. */
export function codexImages(item: any): { src: string; alt: string }[] {
  const dynamicBlocks = item.type === "dynamicToolCall" && Array.isArray(item.contentItems)
    ? item.contentItems.flatMap((entry: any) => {
        if (entry?.type !== "inputImage" || typeof entry.imageUrl !== "string") return [];
        const matched = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(entry.imageUrl);
        return matched ? [{ type: "image", mimeType: matched[1], data: matched[2] }] : [];
      })
    : [];
  const blocks = item.type === "mcpToolCall" ? item.result?.content ?? []
    : item.type === "dynamicToolCall" ? dynamicBlocks
    : item.type === "imageGeneration" && item.result ? [{ type: "image", mimeType: "image/png", data: item.result.replace(/^data:image\/png;base64,/, "") }]
    : item.preview ? [{ type: "image", ...item.preview }] : [];
  const dynamicTitle = item.namespace ? `${item.namespace}/${item.tool}` : (item.tool ?? "dynamic_tool");
  return chatImages(blocks, index => item.type === "mcpToolCall" ? `${item.server}/${item.tool} · 图片 ${index + 1}`
    : item.type === "dynamicToolCall" ? `${dynamicTitle} · 图片 ${index + 1}`
    : item.type === "imageView" ? `查看图片 · ${item.path}` : "Codex 生成图片");
}

export function chatImages(blocks: any[], alt: (index: number) => string): { src: string; alt: string }[] {
  return blocks.flatMap((block: any, index: number) =>
    block.type === "image" && /^image\/(png|jpeg|gif|webp)$/.test(block.mimeType) &&
      typeof block.data === "string" && block.data.length > 0 && block.data.length <= 16 * 1024 * 1024 && block.data.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(block.data)
      ? [{ src: `data:${block.mimeType};base64,${block.data}`, alt: alt(index) }] : []);
}

/** The native UI's tool argument reader is presentation-only, never an executor. */
export class CodexToolArgs {
  readonly isSealed = true;
  constructor(private raw: Record<string, any>) {}
  closed() { return true; }
  keys() { return Object.keys(this.raw); }
  refresh() { return false; }
  textPrefix(name: string, limit: number) { return this.text(name)?.slice(0,Math.max(1,Math.floor(limit))); }
  stringExceeds(name: string, limit: number) { return (this.text(name)?.length ?? 0) > Math.max(0,Math.floor(limit)); }
  text(name: string) { const value = this.raw[name]; return typeof value === "string" ? value : undefined; }
  complete(name: string) { return this.has(name); }
  has(name: string) { return Object.hasOwn(this.raw, name); }
  string(name: string) { const value = this.raw[name]; return typeof value === "string" ? value : undefined; }
  number(name: string) { const value = this.raw[name]; return typeof value === "number" ? value : undefined; }
  boolean(name: string) { const value = this.raw[name]; return typeof value === "boolean" ? value : undefined; }
  stringLength(name: string) { return this.string(name)?.length; }
  value(name: string) { return typeof this.raw[name] === "string" ? undefined : this.raw[name]; }
}
