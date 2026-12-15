import { codexToolOutcome, resultLabel } from "./codex-tool-result.js";
import { gunzipSync } from "fflate";
import { installCodexRecovery } from "./codex-recovery-client.js";
import { codexAsyncQuestions } from "./codex-async-questions.js";
import { childIsActive, childStatusNames, childEventStatus } from "./codex-child-status.js";
import { codexAdvisory, codexProjectionKey } from "./codex-projection-key.js";
import { CodexToolArgs, codexImages, reduceCodexItem, type CodexItemState } from "./codex-chat-state.js";
import { codexHeaderAction, cliTodoDock } from "./codex-header-client.js";
import { codexQuestionComposer } from "./codex-question.js";
import { codexMetricsComponent } from "./codex-metrics-client.js";
import { codexErrorMessage, codexRetryCount, formatCodexWaitSeconds } from "./codex-error-message.js";
import { cliStatusStyle } from "./cli-chat-style.js";
import { codexTerminalInputText } from "./codex-terminal-input.js";

// The parent run and each child transcript already own separate groups of display keys.
function mcpFailureKey(event: { method: string; params?: any } | undefined) {
  if (event?.method === "amr/warning" && event.params?.label === "MCP 服务") {
    return "turn-warning:mcp:" + event.params.text;
  }
}

/** Native Chat nodes over Codex events. This layer never starts, edits or schedules CLI work. */
export function installCodexChat(ctx: any, React: any, primitives: any, decorate: (slot: string, wrap: any, all?: boolean) => void, api?: (route: string, data: object) => Promise<any>) {
  decorate("conversation.input.dock", (Native: any, id: string) => id === "todo" ? cliTodoDock(React, Native) : Native, true);
  decorate("conversation.session.header.actions", (Native: any, id: string) => codexHeaderAction(React, Native, id, api), true);
  decorate("conversation.composer", (Native: any) => codexQuestionComposer(React, primitives, Native), true);
  for (const slot of ["conversation.composer", "conversation.composer.dock"]) decorate(slot, (Native: any) => codexMetricsComponent(React, Native), true);
  if (api && ctx.slots?.inject && primitives?.InlineEditor && primitives?.Modal) installCodexRecovery(ctx, React, primitives, api);
  const AsyncQuestions = codexAsyncQuestions(React, ctx, primitives);
  const registry = ctx.uiConversation.events;
  registry.register({
    kind: "amr-codex-step", target: "chat",
    match: { "plugin:amr-codex/start": (e: any) => ({ id: `${e.data.turn}:${e.data.step}`, role: "start", exclusive: true }) },
    start: () => ({}), update: () => ({}),
    buildLocationData: (c: any, scope: string) => scope === "step" ? {
      kind: "step", turn: c.matches[0].event.data.turn, step: c.matches[0].event.data.step, key: "amr-codex-step", value: true,
    } : null,
    buildViewNode: () => null,
  });
  registry.register({
    kind: "amr-codex-metadata", target: "chat",
    match: Object.fromEntries(["plugin:amr-codex/selection", "plugin:amr-codex/thread", "plugin:amr-codex/checkpoint", "plugin:amr-codex/metrics", "plugin:amr-codex/runtime", "plugin:amr-codex/goal-snapshot", "plugin:amr-codex/disconnected"].map(type => [type, (e: any) => ({ id: String(e.seq), role: "start", exclusive: true })])),
    start: () => ({}), update: () => ({}),
    buildViewNode: () => null,
  });
  registry.register({
    kind: "amr-codex-request-error", target: "chat",
    match: { "plugin:amr-codex/request-error": (event: any) => ({ id: String(event.data.turn), role: "start", exclusive: true }) },
    start: (_c: any, match: any) => match.event.data,
    update: (_c: any, match: any) => match.event.data,
    buildLocationData: ({ state }: any, scope: string) => scope === "turn" ? {
      kind: "turn", turn: state.turn, key: "amr-codex-request-error", value: state.request,
    } : null,
    buildViewNode: () => null,
  });
  registry.register({
    kind: "amr-codex-input-error", target: "chat",
    match: { "plugin:amr-codex/input-error": (event: any) => ({ id: String(event.seq), role: "start", exclusive: true }) },
    start: (_c: any, match: any) => match.event.data.message,
    update: (c: any) => c.state,
    buildViewNode: (c: any) => ({ ...node(c, "amr-codex-input-error", c.state), groupTree: "turn" }),
  });
  registry.register({
    kind: "amr-codex-subagent", target: "chat",
    match: { "plugin:amr-codex/subagent": (e: any) => ({ id: e.data.runId + ":" + (e.data.event.params?.threadId ?? e.data.event.params?.thread?.id), role: "start", exclusive: true }) },
    start: (_c: any, match: any) => childState(undefined, match.event.data.event),
    update: (c: any, match: any) => childState(c.state, match.event.data.event),
    buildViewNode: (c: any) => node(c, "amr-codex-subagent", c.state),
  });
  registry.register({
    kind: "amr-codex-diagnostic", target: "chat",
    match: { "plugin:amr-codex/diagnostic": (e: any) => ({ id: e.data.runId, role: "start", exclusive: true }) },
    start: (_c: any, match: any) => match.event.data.event.params,
    update: (c: any, match: any) => ({ error: c.state.error, ...match.event.data.event.params }),
    buildViewNode: (c: any) => {
      const row = node(c, "amr-codex-diagnostic", c.state);
      const end = row.location.turn?.end?.data.reason.kind;
      // After a stop or failure DSH owns the turn summary and terminal error row, also on replay.
      if (end && end !== "completed") return { ...row, visibility: "hidden" };
      const params = c.state;
      if (end === "completed") return { ...row, data: { turn: { status: "completed" } } };
      if (params.willRetry || typeof params.waiting === "boolean" || ["completed","interrupted"].includes(params.turn?.status)) return row;
      return { ...row, kind: "turn-error", groupTree: "turn", data: {
        kind: "turn-error", seq: row.anchorSeq, time: c.matches[0].event.time,
        turn: row.location.turn?.turn, step: row.location.step?.step,
        message: codexErrorMessage(params.turn?.error ?? params.error),
      } };
    },
  });
  function node(c: any, kind: string, data: any) {
    const first = c.start ?? c.matches[0];
    return { key: c.key, id: c.id, target: "chat", anchorSeq: first.event.seq, location: first.location, visibility: "visible", groupTree: "process", kind, data };
  }
  const reduce = (state: CodexItemState | undefined, match: any) => {
    for (const event of match.event.data.events) state = reduceCodexItem(state, event);
    return state;
  };
  registry.register({
    kind: "amr-codex-item", target: "chat",
    match: { "plugin:amr-codex/item": (e: any) => ({
      id: e.data.runId + ":" + (mcpFailureKey(e.data.events[0]) ?? e.data.itemId), role: "start", exclusive: true,
    }) },
    start: (_c: any, match: any) => reduce(undefined, match),
    update: (c: any, match: any) => reduce(c.state, match),
    buildViewNode: (c: any) => {
      const state: CodexItemState | undefined = c.state;
      if (!state?.item.type || state.item.type === "userMessage" || state.item.type === "functionCallOutput") return null;
      const first = c.start ?? c.matches[0], { turn, step } = first.event.data;
      const location = first.location;
      const base = { key: c.key, id: c.id, target: "chat", anchorSeq: first.event.seq, location, visibility: "visible" };
      const item = state.item, time = state.nativeMessage?.time ?? first.event.time;
      if (["agentMessage", "reasoning", "plan"].includes(item.type)) {
        const blocks = item.type === "reasoning"
          ? [{ kind: "reasoning", text: (item.summary?.length ? item.summary : item.content ?? []).join("\n") }]
          : [{ kind: "text", text: item.text ?? "" }];
        const finalNode = state.status === "running" ? undefined : {
          kind: "assistant", seq: state.nativeMessage?.seq ?? first.event.seq, time, turn, step, blocks,
          ...(state.nativeMessage ? { messageId: state.nativeMessage.messageId } : {}),
          ...(state.status === "interrupted" ? { interrupted: true } : {}),
        };
        const closed=location.kind === "step" && location.turn.status === "closed";
        const groupTree=state.nativeMessage || item.delivery === "async" || item.questions?.length ? "turn" : item.type === "reasoning" ? undefined : closed || item.phase !== "final_answer" ? "process" : "turn";
        return { ...base, anchorSeq: state.nativeMessage?.seq ?? base.anchorSeq, kind: "assistant-step", ...(groupTree ? { groupTree } : {}), data: {
          codex: true, finalAnswer: item.delivery !== "async" && item.phase === "final_answer",
          ...(item.questions?.length ? { questions: item.questions, threadId: state.threadId } : {}), status: state.status, turn, step, blocks, time, ...(finalNode ? { finalNode } : {}),
        } };
      }
      if (["warning", "turnDiff", "activity"].includes(item.type)) {
        if (item.type === "turnDiff" && !item.text && !item.gzip) return null;
        if (item.type === "activity" && item.label === "Hook 提示" && !item.text) return null;
        return { ...base, kind: "amr-codex-activity", groupTree: "turn", data: item };
      }
      if (["collabAgentToolCall", "collabToolCall"].includes(item.type)) return { ...base, kind: "amr-codex-collaboration", groupTree: "process", data: item };
      const tool = codexTool(item);
      if (!tool) return { ...base, kind: "amr-codex-unknown", groupTree: "process", data: item };
      const callId = "codex:" + item.id, argsRaw = JSON.stringify(tool.args), args = new CodexToolArgs(tool.args);
      const call = { callId, name: tool.name, argsRaw, args, turn, step, time, subCalls: [] };
      const outcome = codexToolOutcome(item);
      const root = state.status === "running" ? { ...call, phase: "start" } : {
        kind: "tool-result", callId, seq: first.event.seq, time, name: tool.name, args,
        call: { name: tool.name, argsRaw }, callTime: first.event.time,
        content: [{ type: "text", text: (outcome === "validation" || outcome === "unknown" ? resultLabel[outcome] + "\n" : "") + tool.output }], isError: outcome === "failure" || outcome === "validation",
        subCalls: [], ...(state.status === "interrupted" || outcome === "unknown" ? { interrupted: true } : {}),
      };
      return { ...base, kind: "tool-call", data: { root, codexImages: codexImages(item), codexProgress: state.status === "running" ? item.progress : undefined } };
    },
  });
  const invalidDiff = "无法读取本轮代码变更";
  function LargeDiffBody({ bytes }: { bytes: Uint8Array<ArrayBuffer> }) {
    const [decoded, setDecoded] = React.useState();
    React.useEffect(() => {
      const controller = new AbortController();
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"), { signal: controller.signal });
      const display = (value: unknown) => {
        if (!controller.signal.aborted) setDecoded({ bytes, text: typeof value === "string" ? value : invalidDiff });
      };
      new Response(stream).json().then(display, () => display(invalidDiff));
      return () => controller.abort();
    }, [bytes]);
    return decoded?.bytes === bytes ? decoded.text : "正在读取代码变更…";
  }
  function DiffBody({ gzip }: { gzip: string }) {
    const payload = React.useMemo(() => {
      try {
        const bytes = Uint8Array.from(atob(gzip), c => c.charCodeAt(0));
        // A gzip trailer carries the uncompressed byte count. Keep small patches in the click frame.
        const size = new DataView(bytes.buffer).getUint32(bytes.length - 4, true);
        if (size > 32768 || bytes.length > 32768) return bytes;
        const json = gunzipSync(bytes, { out: new Uint8Array(size) });
        const value: unknown = JSON.parse(new TextDecoder().decode(json));
        return typeof value === "string" ? value : invalidDiff;
      } catch { return invalidDiff; }
    }, [gzip]);
    return typeof payload === "string" ? payload : React.createElement(LargeDiffBody, { bytes: payload });
  }
  function DiffDetails({ item }: any) {
    const [open, setOpen] = React.useState(false);
    return React.createElement("details", { onToggle: (e: any) => setOpen(e.currentTarget.open) },
      React.createElement("summary", { style: { ...cliStatusStyle, cursor: "pointer" },
        onClick: (e: any) => setOpen(!e.currentTarget.parentElement.open) }, "本轮代码变更"),
      open && React.createElement("pre", { style: { maxHeight: "50vh", overflow: "auto", lineHeight: 1.5, whiteSpace: "pre", margin: "6px 0" } },
        item.gzip ? React.createElement(DiffBody, { gzip: item.gzip }) : item.text));
  }
  function WarningRow({ item }: { item: { label: string; text: string; count: number } }) {
    const [open, setOpen] = React.useState(false);
    const title = item.label === "MCP 服务" ? "MCP 启动失败" : item.label;
    const detailText = item.label === "MCP 服务" ? item.text + "\n提示：可在输入框发送 /mcp reload 重新加载并连接 MCP 服务。" : item.text;
    return React.createElement("div", { role: "status" },
      React.createElement(primitives.DisclosureRow, {
        icon: React.createElement(primitives.IconWarningOutlineRegular, { size: 14, "aria-hidden": true }),
        title: item.count > 1 ? title + "（" + item.count + " 次）" : title,
        open, expandable: true, expandOnRowClick: true, onToggle: () => setOpen(!open),
        collapsedContent: React.createElement("span", { style: { ...cliStatusStyle, marginInlineStart: 8,
          minWidth: 0, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" } }, item.text),
      }, React.createElement("div", { style: { ...cliStatusStyle, color: "var(--dsw-alias-label-secondary)",
        paddingInlineStart: "calc(22px + var(--dsh-content-font-delta, 0px))", whiteSpace: "pre-wrap" } }, detailText)));
  }
  function ConversationAdvisory({ item, kind, seq, useProjection }: any) {
    const first = useProjection("amrCodexAdvisories")?.[kind];
    return first != null && first < seq ? null : React.createElement(WarningRow, { item });
  }
  function activity(item: any, key: string = item.id) {
    if (item.type === "warning") return React.createElement(WarningRow, { key, item });
    if (item.type === "turnDiff") return React.createElement(DiffDetails, { key, item });
    const title = [item.label, item.detail].filter(Boolean).join(" · ");
    if (!item.text) return React.createElement("div", { key, style: cliStatusStyle }, title);
    return React.createElement("details", { key },
      React.createElement("summary", { style: { ...cliStatusStyle, cursor: "pointer" } }, title),
      React.createElement("div", { style: { ...cliStatusStyle, maxHeight: "50vh", overflow: "auto",
        whiteSpace: "pre-wrap", margin: "6px 0" } }, item.text));
  }
  // Keep closed history cheap: even building the body formats tools, diffs and image data.
  function ProcessDetails({ active = false, title, body }: {
    active?: boolean; title: string; body: () => unknown;
  }) {
    const [expanded, setExpanded] = React.useState(active);
    return React.createElement("details", {
      open: active,
      onToggle: (e: any) => {
        if (e.currentTarget === e.target) setExpanded(e.currentTarget.open);
      },
    },
      React.createElement("summary", { style: { ...cliStatusStyle, color: "var(--dsw-alias-label-secondary)",
        cursor: "pointer", paddingBlock: 4, width: "fit-content", maxWidth: "100%" } }, title),
      expanded && React.createElement("div", { style: { ...cliStatusStyle, color: "var(--dsw-alias-label-secondary)",
        borderInlineStart: "1px solid var(--dsw-alias-border-l2)", marginInlineStart: 5, paddingInlineStart: 14 } }, body()));
  }
  function childItems(child: any) {
    return React.createElement(React.Fragment, null,
      child.wait && React.createElement(ModelWait, { key: child.wait.waitId, params: child.wait }),
      child.error && React.createElement("div", { style: cliStatusStyle }, codexErrorMessage(child.error)),
      ...Object.entries(child.items).flatMap(([key, state]: any) => {
        const item = state.item;
        if (!item.type || item.type === "userMessage" || item.type === "functionCallOutput" ||
            (item.type === "activity" && item.label === "Hook 提示" && !item.text)) return [];
        if (["warning", "turnDiff", "activity"].includes(item.type)) return item.type === "turnDiff" && !item.text && !item.gzip ? [] : [activity(item, key)];
        if (item.type === "commandExecution") {
          const title = ["命令", item.command, statusLabel(item.status), item.exitCode == null ? "" : "退出码 " + item.exitCode].filter(Boolean).join(" · ");
          return [React.createElement(ProcessDetails, { key, title, body: () => React.createElement("div", {
            tabIndex: 0, role: "region", "aria-label": "命令输出",
            style: { ...cliStatusStyle, color: "var(--dsw-alias-label-secondary)", maxHeight: "50vh", overflow: "auto",
              boxSizing: "border-box", fontFamily: "var(--dsw-font-family-mono, monospace)", whiteSpace: "pre-wrap", padding: "8px 12px",
              borderRadius: "var(--dsw-radius-md, 8px)", background: "var(--dsw-alias-interactive-bg-hover)" },
          }, [item.aggregatedOutput, codexTerminalInputText(item.stdin)].filter(Boolean).join("\n")) })];
        }
        const tool = codexTool(item);
        const output = state.status === "running" ? item.progress ?? tool?.output : tool?.output;
        const outcome = codexToolOutcome(item);
        const label = tool && state.status === "settled" && outcome !== "success" ? tool.name + " · " + resultLabel[outcome] + "\n"
          : item.type === "mcpToolCall" && tool ? tool.name + "\n" : "";
        const text = item.text ?? (item.type === "reasoning" ? (item.summary ?? []).join("\n") : label + (output ?? ""));
        return [React.createElement("div", { key, style: { whiteSpace: "pre-wrap", marginBlock: 6 } }, text),
          ...(item.questions?.length ? [React.createElement(AsyncQuestions, { key: key + ":questions", questions: item.questions, child: true })] : []),
          ...codexImages(item).map((image, i) => React.createElement("img", { key: item.id + ":" + i, src: image.src, alt: image.alt,
            loading: "lazy", width: 640, height: 480, style: { display: "block", maxWidth: "100%", maxHeight: 480, objectFit: "contain" } }))];
      }));
  }
  function ModelWait({ params }: any) {
    const [now, setNow] = React.useState(Date.now);
    const [active, setActive] = React.useState(true), [busy, setBusy] = React.useState(false), [error, setError] = React.useState("");
    React.useEffect(() => {
      if (!params.waitId || !params.waiting || !active) return;
      let mounted = true;
      api?.("codex-runtime/wait-status", { id: params.waitId }).then(value => {
        if (mounted) setActive(value.active);
      }).catch(() => {});
      const timer = setInterval(() => setNow(Date.now()), 1000);
      return () => { mounted = false; clearInterval(timer); };
    }, [params.waitId, params.waiting, active]);
    if (!params.waiting) return React.createElement("div", { role: "status", style: cliStatusStyle }, "模型服务已恢复，正在继续本次任务。");
    if (!active) return React.createElement("div", { role: "status", style: cliStatusStyle }, "本次模型等待已结束。");
    const seconds = (ms: number) => Math.max(0, Math.ceil(ms / 1000));
    const remaining = seconds(params.nextAt - now);
    const timing = params.since ? "已等 " + seconds(now - params.since) + " 秒 · " + (params.phase === "capacity" ? "等待执行名额" :
      remaining ? remaining + " 秒后第 " + params.attempt + " 次重试" : "正在重新连接") : "";
    const stop = async () => {
      setBusy(true); setError("");
      try { await api!("codex-runtime/stop-wait", { id: params.waitId }); setActive(false); }
      catch { setError("未能停止，请重试"); }
      finally { setBusy(false); }
    };
    return React.createElement("div", { style: cliStatusStyle },
      React.createElement("div", { role: "status" }, "模型服务暂时不可用（503），正在等待自动重试。"),
      timing && React.createElement("span", null, timing + " "),
      params.waitId && api && React.createElement(primitives.Button, { type: "button", size: "sm", variant: "outline", disabled: busy, onClick: stop }, "停止本次任务"),
      error && React.createElement("span", { role: "alert" }, error));
  }
  function NativeFinalFallback({ props, owner, selection }: any) {
    const node=owner.node;
    const replaced = props.useChat((snapshot: any) => snapshot.locations.getStep(node.data.turn, node.data.step)
      .some((key: string) => {
        const data = snapshot.nodes.get(key)?.data;
        if (!data?.codex || data.status !== "settled") return false;
        if (data.finalNode?.messageId) return data.finalNode.messageId === node.data.finalNode?.messageId;
        return data.finalAnswer && JSON.stringify(data.blocks) === JSON.stringify(node.data.blocks);
      }));
    return replaced ? null : props.renderSlot("conversation.chat.node",owner,selection);
  }
  decorate("conversation.chat.flow", (NativeFlow: any) => function CodexChatFlow(props: any) {
    return React.createElement(NativeFlow, { ...props, renderSlot: (name: string, owner: any, selection: any) => {
      const node = owner?.node;
      if (name === "conversation.chat.node") {
        if (node?.kind === "turn-process" && owner.turnProcess?.hasContent === false) {
          const reason = node.location.turn?.end?.data.reason;
          if (reason?.kind === "error" && reason.error?.code === "CODEX") return null;
        }
        if (node?.kind === "turn-error" && node.data.code === "CODEX") {
          const message = codexErrorMessage(node.data.message);
          const request = node.location.turn?.data.get("amr-codex-request-error");
          const stage = request?.status === 413 && message.includes("HTTP 413")
            ? (request.stage === "compact" ? "压缩上下文" : "请求模型") : "";
          const data = { ...node.data, message: stage ? stage + " · " + message : message };
          return props.renderSlot(name, { ...owner, node: { ...node, data } }, selection);
        }
        if (node?.kind === "assistant-step" && !node.data.codex && node.location?.kind === "step" && node.location.step.data.get("amr-codex-step")) return React.createElement(NativeFinalFallback,{props,owner,selection});
        if (node?.kind === "assistant-step" && node.data.questions?.length) return React.createElement(React.Fragment, null,
          props.renderSlot(name, owner, selection),
          React.createElement(AsyncQuestions, { key: node.key, questions: node.data.questions, threadId: node.data.threadId,
            sessionId: props.sessionId, useProjection: props.useProjection, useAccess: props.useAccess }));
        const paragraph = (text: string, key?: string) => React.createElement("p", { key, style: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: "8px 0" } }, text);
        if (node?.kind === "amr-codex-activity") {
          const kind = node.data.type === "warning" && codexAdvisory(node.data);
          return kind ? React.createElement(ConversationAdvisory, { item: node.data, kind,
            seq: node.anchorSeq, useProjection: props.useProjection }) : activity(node.data);
        }
        if (node?.kind === "amr-codex-input-error") return React.createElement("div", { role: "alert", style: cliStatusStyle }, node.data);
        if (node?.kind === "amr-codex-diagnostic") {
          const params = node.data;
          if (typeof params.waiting === "boolean") return React.createElement(ModelWait, { key: params.waitId, params });
          if (params.turn?.status) return React.createElement("div", { role: "status", style: cliStatusStyle },
            params.turn.status === "interrupted" ? "Codex 已停止" : "Codex 已恢复");
          const count = codexRetryCount(params.error);
          const detail = codexErrorMessage(params.error);
          const request = node.location?.turn?.data?.get?.("amr-codex-request-error");
          const rateLimitHint = request?.status === 429 || detail.includes("HTTP 429")
            ? " · HTTP 429 限流" + (typeof request?.retryAfterSeconds === "number" && request.retryAfterSeconds > 0
              ? "（等待 " + formatCodexWaitSeconds(request.retryAfterSeconds) + "）" : "")
            : "";
          return React.createElement("details", { style: cliStatusStyle },
            React.createElement("summary", { style: { width: "fit-content", cursor: "pointer", padding: "2px 0" } },
              React.createElement("span", { role: "status" }, "Codex 正在重试" + (count ? "（" + count + "）" : "")),
              rateLimitHint && React.createElement("span", null, rateLimitHint)),
            React.createElement("div", { style: { paddingInlineStart: 14, marginTop: 3,
              lineHeight: "calc(18px + var(--dsh-content-font-delta-secondary, 0px))" } }, detail));
        }
        if (node?.kind === "amr-codex-collaboration") {
          const item = node.data;
          return React.createElement(ProcessDetails, {
            active: item.status === "inProgress",
            title: "协作 · " + (collabLabels[item.tool] ?? item.tool ?? "子代理") + " · " + statusLabel(item.status),
            body: () => React.createElement(React.Fragment, null, item.prompt && paragraph(item.prompt),
              ...Object.entries(item.agentsStates ?? {}).map(([id, value]: any) => paragraph(id + " · " + statusLabel(value.status) + (value.message ? "\n" + value.message : ""), id))),
          });
        }
        if (node?.kind === "amr-codex-subagent") {
          const child = node.data;
          return React.createElement(ProcessDetails, {
            active: childIsActive(child.status),
            title: "子代理 · " + child.name + " · " + statusLabel(child.status),
            body: () => childItems(child),
          });
        }
        if (node?.kind === "amr-codex-unknown") return React.createElement(primitives.JsonBlock, { label: "Codex · " + node.data.type, payload: node.data });
        if (node?.kind === "tool-call" && (node.data.codexProgress || node.data.codexImages?.length)) return React.createElement(React.Fragment, null,
          props.renderSlot(name, owner, selection),
          node.data.codexProgress && React.createElement("div", { role: "status", style: { ...cliStatusStyle, marginBlock: 4, whiteSpace: "pre-wrap" } }, node.data.codexProgress),
          ...node.data.codexImages.map((image: any, index: number) => React.createElement("img", { key: index, src: image.src, alt: image.alt, loading: "lazy", width: 640, height: 480, style: { display: "block", maxWidth: "100%", maxHeight: 480, objectFit: "contain", margin: "8px 0" } })));
      }
      return props.renderSlot(name, owner, selection);
    } });
  });
}

function codexTool(item: any): { name: string; args: Record<string, any>; output: string } | undefined {
  if (item.type === "commandExecution") return { name: "bash", args: { command: item.command ?? "", workdir: item.cwd }, output: [item.aggregatedOutput, item.exitCode === undefined || item.exitCode === null ? "" : "Exit code: " + item.exitCode, codexTerminalInputText(item.stdin)].filter(Boolean).join("\n") };
  if (item.type === "fileChange") return { name: "apply_patch", args: { input: item.changes?.map((c: any) => c.diff ?? "").join("\n") ?? "" }, output: item.output || JSON.stringify(item.changes ?? [], null, 2) };
  if (item.type === "mcpToolCall") {
    const result = item.result?.content ? { ...item.result, content: item.result.content.map((block: any) => block.type === "image" ? { ...block, data: "[图片]" } : block) } : item.result;
    const uiResource = item.mcpAppUi?.resourceUri ?? item.mcpAppResourceUri;
    const serialized = JSON.stringify(item.error ?? result ?? {}, null, 2);
    return { name: `${item.server}/${item.tool}`, args: item.arguments ?? {}, output: uiResource ? `${serialized}\nUI 资源: ${uiResource}` : serialized };
  }
  if (item.type === "dynamicToolCall") {
    const toolName = item.namespace ? `${item.namespace}/${item.tool}` : (item.tool ?? "dynamic_tool");
    const lines = Array.isArray(item.contentItems)
      ? item.contentItems.map((entry: any) => entry?.type === "inputText" ? entry.text : entry?.type === "inputImage" ? "[图片]" : entry?.type === "inputAudio" ? "[音频]" : JSON.stringify(entry))
      : [];
    return { name: toolName, args: item.arguments ?? {}, output: lines.filter(Boolean).join("\n") || statusLabel(item.status) };
  }
  if (item.type === "sleep") {
    const durationMs = typeof item.durationMs === "number" ? item.durationMs : 0;
    const seconds = (durationMs / 1000).toFixed(durationMs % 1000 === 0 ? 0 : 1);
    return { name: "sleep", args: { duration_ms: durationMs }, output: `等待 ${seconds} 秒` };
  }
  if (item.type === "webSearch") return { name: "web_search", args: { query: item.query ?? "" }, output: JSON.stringify(item.action ?? {}, null, 2) };
  if (item.type === "imageView") return { name: "view_image", args: { path: item.path }, output: item.path ?? "" };
  if (item.type === "imageGeneration") return { name: "image_generation", args: { prompt: item.revisedPrompt ?? "" }, output: [statusLabel(item.status), item.savedPath].filter(Boolean).join("\n") };
  return undefined;
}
export { installConversationHarness } from "./conversation-harness-client.js";

const collabLabels: Record<string, string> = { spawnAgent: "启动子代理", sendInput: "发送输入", wait: "等待结果", resumeAgent: "恢复子代理", closeAgent: "关闭子代理" };
function statusLabel(status: string) { return childStatusNames[status] ?? status ?? "进行中"; }
function childState(previous: any, event: any) {
  const p = event.params ?? {}, child = { ...previous, name: p.thread?.agentNickname ?? previous?.name ?? p.threadId ?? p.thread?.id ?? "Codex", status: previous?.status ?? "inProgress", items: { ...previous?.items } };
  if (event.method === "amr/child-name" || event.method === "thread/name/updated") child.name = p.name ?? p.threadName ?? child.name;
  child.status = childEventStatus(child.status, event);
  if (child.status !== "waiting") delete child.wait;
  if (event.method === "amr/retry503") child.wait = p;
  if (event.method === "turn/started") delete child.error;
  if (event.method === "turn/completed") child.error = p.turn?.error;
  if (event.method === "error") child.error = p.error;
  const id = mcpFailureKey(event) ?? codexProjectionKey(event);
  if (typeof id === "string") child.items[id] = reduceCodexItem(child.items[id], event);
  return child;
}
