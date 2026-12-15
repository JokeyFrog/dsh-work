import { codexTerminalInput } from "./codex-terminal-input.js";
import { gzipSync } from "node:zlib";
import { randomUUID } from "node:crypto";
import { codexDiagnostic } from "./codex-diagnostics.js";
import { childTranscriptEvent, codexUserConfigNotice, codexProjectionKey, isCodexWarning } from "./codex-projection-key.js";
import { codexMedia } from "./codex-media.js";
import type { CodexNotification } from "./codex-harness.js";
import { CodexRunMetrics } from "./codex-metrics.js";

/** Each persisted snapshot must replay on its own, even at the start of a paged window. */
function compactDiff(event: CodexNotification): CodexNotification {
  if (event.method !== "turn/diff/updated") return event;
  const { diff, threadId, turnId } = event.params ?? {};
  // Bound synchronous work on the CLI notification path. Oversized patches still use lazy display.
  if (typeof diff !== "string" || diff.length < 2048 || diff.length > 1024 * 1024) return event;
  try {
    const json = JSON.stringify(diff);
    const gzip = gzipSync(json, { level: 1 }).toString("base64");
    if (gzip.length + 64 < Buffer.byteLength(json)) return { method: "amr/turn-diff-gzip", params: { threadId, turnId, gzip } };
  } catch { /* Keep the native snapshot if compression is unavailable. */ }
  return event;
}

function mergeable(event: CodexNotification) {
  return typeof event.params?.delta === "string" && event.params.itemId && [
    "item/agentMessage/delta", "item/plan/delta", "item/commandExecution/outputDelta",
    "item/fileChange/outputDelta", "item/reasoning/summaryTextDelta", "item/reasoning/textDelta",
  ].includes(event.method);
}
function combine(previous: CodexNotification | undefined, event: CodexNotification) {
  const a = previous?.params, b = event.params;
  if (!a || !b || previous?.method !== event.method || typeof a.delta !== "string" ||
      a.delta.length + b.delta.length > 65536 ||
      !["threadId", "turnId", "itemId", "summaryIndex", "contentIndex"].every(key => a[key] === b[key])) return false;
  a.delta += b.delta;
  return true;
}

/** Persist presentation events without steering or executing any Codex work. */
export class CodexMirror {
  private pending = new Map<string, CodexNotification[]>();
  private timer?: ReturnType<typeof setTimeout>;
  private childDelta?: CodexNotification;
  private parentDelta?: CodexNotification;
  private flushChild() {
    if (!this.childDelta) return;
    this.publish("plugin:amr-codex/subagent", { ...this.position, runId: this.runId, event: this.childDelta });
    this.childDelta = undefined;
  }
  private acceptChild(event: CodexNotification) {
    const p = event.params ?? {};
    if (mergeable(event)) {
      if (!combine(this.childDelta, event)) {
        this.flushChild();
        this.childDelta = { ...event, params: { ...p } };
      }
      this.timer ??= setTimeout(() => this.flush(), 40);
      return;
    }
    this.flushChild();
    this.publish("plugin:amr-codex/subagent", { ...this.position, runId: this.runId, event: compactDiff(event) });
  }
  private ids = new Set<string>();
  private completedIds = new Set<string>();
  private ended = false;
  private lastAnswer?: { id: string; text: string };
  private failed = false;
  private lastRequestError?: string;
  private hasDiagnostic = false;
  private media = new Set<Promise<void>>();
  async whenIdle() { await Promise.allSettled([...this.media]); this.flush(); }
  threadId?: string;
  private metrics = new CodexRunMetrics(() => this.threadId);
  constructor(private session: any, private position: { turn: number; step: number }, readonly runId: string,
    private appendRecord: (session: any, type: string, data: unknown) => unknown, private secrets: string[] = []) {
    this.publish("plugin:amr-codex/start", { ...position, runId });
  }
  get healthy() { return !this.failed; }
  private publish(type: string, data: unknown) {
    try { this.appendRecord(this.session,type,data); }
    catch { this.failed = true; } // Presentation cannot terminate native Codex work.
  }
  accept(event: CodexNotification) {
    // Sanitize before either the parent log or the child transcript can persist stdin.
    if (event.method === "item/commandExecution/terminalInteraction" && typeof event.params?.stdin === "string")
      event = { ...event, params: { ...event.params, stdin: codexTerminalInput(event.params.stdin, this.secrets) } };
    const previous = this.parentDelta;
    this.parentDelta = undefined;
    if (isCodexWarning(event.method)) {
      const params = event.params ?? {};
      const startup = event.method === "mcpServer/startupStatus/updated";
      if (startup && params.status !== "failed") return;
      const worldWritableText = Array.isArray(params.samplePaths) && params.samplePaths.length
        ? "检测到全局可写目录：" + params.samplePaths.slice(0, 3).join("、") + (Number(params.extraCount) > 0 ? ` 等（另 ${params.extraCount} 项）` : "")
        : params.failedScan ? "Windows 目录权限扫描未完成" : "";
      const text = startup
        ? [params.name, params.error ?? "MCP 服务启动失败"].filter(Boolean).join(" · ")
        : event.method === "configWarning"
          ? [params.path, params.summary, params.details].filter(Boolean).join(" · ")
          : event.method === "windows/worldWritableWarning"
            ? worldWritableText
            : event.method === "autoApprovalReview/strictReviewRequired"
              ? "此操作需要严格权限审查。"
              : params.message;
      if (typeof text !== "string" || !text.trim()) return;
      const label = startup
        ? "MCP 服务"
        : event.method === "configWarning"
          ? "配置告警"
          : event.method === "windows/worldWritableWarning"
            ? "沙箱权限告警"
            : event.method === "guardianWarning"
              ? "安全审查告警"
              : event.method === "warning"
                ? "Codex 提醒"
                : "权限提醒";
      if (event.method === "warning" && codexUserConfigNotice(text)) return;
      event = { method: "amr/warning", params: { warningId: randomUUID(), threadId: params.threadId ?? null,
        text: codexDiagnostic(text, this.secrets, 4096), label } };
    }
    const p = event.params ?? {};
    const metrics = this.metrics.accept(event);
    if (metrics) this.publish("plugin:amr-codex/metrics", { ...this.position, runId: this.runId, metrics });
    if (event.method === "amr/goal-snapshot") {
      this.publish("plugin:amr-codex/goal-snapshot", { ...this.position, ...p });
      return metrics;
    }
    if (event.method === "amr/disconnected") {
      this.publish("plugin:amr-codex/disconnected", { ...this.position, runId: this.runId });
      return metrics;
    }
    if (event.method === "amr/runtime") this.publish("plugin:amr-codex/runtime", { ...this.position, runId: this.runId, ...p });
    if (["amr/runtime", "amr/responseMetric", "thread/tokenUsage/updated"].includes(event.method)) return metrics;
    const eventThread = p.threadId ?? p.thread?.id;
    if (event.method === "item/completed" && ["imageView", "imageGeneration"].includes(p.item?.type)) {
      const task = codexMedia(p.item).then(image => {
        if (image) this.accept({ method: "amr/media", params: { itemId: p.item.id, threadId: eventThread, image } });
      }).catch(() => {}).finally(() => this.media.delete(task));
      this.media.add(task);
    }
    if (this.threadId && eventThread && eventThread !== this.threadId) {
      if (childTranscriptEvent(event.method)) {
        this.acceptChild(event);
      }
      return metrics;
    }
    if (event.method === "amr/requestError") {
      const key=JSON.stringify(p.request);
      if (key===this.lastRequestError) return metrics;
      this.lastRequestError=key;
      this.publish("plugin:amr-codex/request-error",{...this.position,runId:this.runId,request:p.request});
      return metrics;
    }
    const turnId = p.turnId ?? p.turn?.id ?? "current";
    if (event.method === "amr/retry503" || event.method === "error" || event.method === "turn/completed" && (p.turn?.error || this.hasDiagnostic)) {
      this.hasDiagnostic = true;
      this.publish("plugin:amr-codex/diagnostic", { ...this.position, runId: this.runId, turnId, event });
    }
    const id = codexProjectionKey(event);
    if (typeof id !== "string") return metrics;
    if (event.method === "item/completed") {
      this.completedIds.add(id);
      if (p.item?.type === "agentMessage" && p.item.phase !== "commentary" && p.item.delivery !== "async") this.lastAnswer = { id, text: p.item.text };
    }
    this.ids.add(id);
    const list = this.pending.get(id) ?? [];
    const last = list.at(-1);
    if (event.method === "turn/diff/updated" && last?.method === event.method && last.params?.threadId === p.threadId) list.pop();
    if (mergeable(event)) {
      if (previous && last === previous && combine(previous, event)) {
        this.parentDelta = previous;
        return metrics;
      }
      this.parentDelta = { ...event, params: { ...p } };
      list.push(this.parentDelta);
    } else list.push(event);
    this.pending.set(id, list);
    if (event.method === "item/started" || event.method === "item/completed") this.flush();
    else if (event.method === "amr/warning") this.flush();
    else this.timer ??= setTimeout(() => this.flush(), 40);
    return metrics;
  }
  flush() {
    this.parentDelta = undefined;
    this.flushChild();
    clearTimeout(this.timer);
    this.timer = undefined;
    for (const [itemId, events] of this.pending) {
      const batch = itemId.startsWith("turn-diff:") ? events.map(compactDiff) : events;
      this.publish("plugin:amr-codex/item", { ...this.position, runId: this.runId, itemId, events: batch });
    }
    this.pending.clear();
  }
  settle(event: any) {
    const text = (event.data.message.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n");
    if (!text) return;
    let id = this.lastAnswer?.id;
    if (!id || this.lastAnswer?.text !== text) {
      // Review and compact can return a canonical result outside an agentMessage item.
      id = "native-final-" + event.seq;
      this.accept({ method: "item/completed", params: { item: { id, type: "agentMessage", text, phase: "final_answer" } } });
    }
    this.accept({ method: "amr/settled", params: { itemId: id, seq: event.seq, messageId: event.data.message.id, time: event.time } });
    this.flush();
  }
  end(interrupted = false) {
    if (this.ended) { this.flush(); return; }
    this.ended = true;
    if (interrupted) {
      for (const itemId of this.ids) {
        if (!this.completedIds.has(itemId)) this.accept({ method: "amr/interrupted", params: { itemId } });
      }
    } else {
      for (const itemId of this.ids) {
        if (itemId.startsWith("turn-plan:")) this.accept({ method: "amr/plan-completed", params: { itemId } });
      }
    }
    this.flush();
  }
}
