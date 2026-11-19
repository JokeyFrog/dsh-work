import { CodexToolArgs, codexImages, reduceCodexItem, type CodexItemState } from "./codex-chat-state.js";
import { codexQuestionComposer } from "./codex-question.js";
import { codexMetricsComponent } from "./codex-metrics-client.js";

/** Native Chat nodes over Codex events. This layer never starts, edits or schedules CLI work. */
export function installCodexChat(ctx: any, React: any, primitives: any, decorate: (slot: string, wrap: any, all?: boolean) => void, api?: (route: string, data: object) => Promise<any>) {
  decorate("conversation.composer", (Native: any) => codexQuestionComposer(React, primitives, Native), true);
  for (const slot of ["conversation.composer", "conversation.composer.dock"]) decorate(slot, (Native: any) => codexMetricsComponent(React, Native), true);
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
    match: Object.fromEntries(["plugin:amr-codex/selection", "plugin:amr-codex/thread", "plugin:amr-codex/checkpoint", "plugin:amr-codex/metrics", "plugin:amr-codex/runtime"].map(type => [type, (e: any) => ({ id: String(e.seq), role: "start", exclusive: true })])),
    start: () => ({}), update: () => ({}),
    buildViewNode: () => null,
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
    match: { "plugin:amr-codex/diagnostic": (e: any) => ({ id: e.data.runId + ":" + e.data.turnId, role: "start", exclusive: true }) },
    start: (_c: any, match: any) => match.event.data.event.params,
    update: (c: any, match: any) => ({ error: c.state.error, ...match.event.data.event.params }),
    buildViewNode: (c: any) => node(c, "amr-codex-diagnostic", c.state),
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
    match: { "plugin:amr-codex/item": (e: any) => ({ id: e.data.runId + ":" + e.data.itemId, role: "start", exclusive: true }) },
    start: (_c: any, match: any) => reduce(undefined, match),
    update: (c: any, match: any) => reduce(c.state, match),
    buildViewNode: (c: any) => {
      const state: CodexItemState | undefined = c.state;
      if (!state?.item.type || state.item.type === "userMessage") return null;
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
        const groupTree=state.nativeMessage ? "turn" : item.type === "reasoning" ? undefined : closed || item.phase !== "final_answer" ? "process" : "turn";
        return { ...base, kind: "assistant-step", ...(groupTree ? { groupTree } : {}), data: {
          codex: true, status: state.status, turn, step, blocks, time, ...(finalNode ? { finalNode } : {}),
        } };
      }
      if (["collabAgentToolCall", "collabToolCall"].includes(item.type)) return { ...base, kind: "amr-codex-collaboration", groupTree: "process", data: item };
      const tool = codexTool(item);
      if (!tool) return { ...base, kind: "amr-codex-unknown", groupTree: "process", data: item };
      const callId = "codex:" + item.id, argsRaw = JSON.stringify(tool.args), args = new CodexToolArgs(tool.args);
      const call = { callId, name: tool.name, argsRaw, args, turn, step, time, subCalls: [] };
      const root = state.status === "running" ? { ...call, phase: "start" } : {
        kind: "tool-result", callId, seq: first.event.seq, time, name: tool.name, args,
        call: { name: tool.name, argsRaw }, callTime: first.event.time,
        content: [{ type: "text", text: tool.output }], isError: item.status === "failed" || item.status === "declined",
        subCalls: [], ...(state.status === "interrupted" ? { interrupted: true } : {}),
      };
      return { ...base, kind: "tool-call", data: { root, codexImages: codexImages(item), codexProgress: state.status === "running" ? item.progress : undefined } };
    },
  });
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
    if (!params.waiting) return React.createElement("p", { role: "status" }, "模型服务已恢复，正在继续本次任务。");
    if (!active) return React.createElement("p", { role: "status" }, "本次模型等待已结束。");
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
    return React.createElement("div", null,
      React.createElement("p", { role: "status" }, "模型服务暂时不可用（503），正在等待自动重试。"),
      timing && React.createElement("span", null, timing + " "),
      params.waitId && api && React.createElement("button", { type: "button", disabled: busy, onClick: stop }, "停止本次任务"),
      error && React.createElement("span", { role: "alert" }, error));
  }
  function NativeFinalFallback({ props, owner, selection }: any) {
    const node=owner.node;
    const key=props.useChat((snapshot: any) => snapshot.locations.getStep(node.data.turn,node.data.step)
      .filter((key: string) => { const row=snapshot.nodes.get(key); return row?.data.codex && row.data.blocks?.some((b: any) => b.kind === "text"); }).at(-1));
    const replaced=props.useChatNode(key ?? "", (row: any) => row?.data.finalNode?.messageId !== undefined && row.data.finalNode.messageId === node.data.finalNode?.messageId
      || row?.data.status === "settled" && JSON.stringify(row.data.blocks) === JSON.stringify(node.data.blocks));
    return replaced ? null : props.renderSlot("conversation.chat.node",owner,selection);
  }
  decorate("conversation.chat.flow", (NativeFlow: any) => function CodexChatFlow(props: any) {
    return React.createElement(NativeFlow, { ...props, renderSlot: (name: string, owner: any, selection: any) => {
      const node = owner?.node;
      if (name === "conversation.chat.node") {
        if (node?.kind === "assistant-step" && !node.data.codex && node.location?.kind === "step" && node.location.step.data.get("amr-codex-step")) return React.createElement(NativeFinalFallback,{props,owner,selection});
        const paragraph = (text: string, key?: string) => React.createElement("p", { key, style: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: "8px 0" } }, text);
        if (node?.kind === "amr-codex-diagnostic") {
          const params = node.data, error = params.turn?.error ?? params.error, recovered = params.turn?.status === "completed";
          if (typeof params.waiting === "boolean") return React.createElement(ModelWait, { key: params.waitId, params });
          if (params.turn?.status === "interrupted") return React.createElement("p", { role: "status" }, "Codex 已停止");
          return React.createElement("div", { role: params.willRetry || recovered ? "status" : "alert" },
            paragraph(recovered ? "Codex 已恢复" : params.willRetry ? "Codex 正在重试" : "Codex 执行失败"), paragraph(diagnosticText(error)));
        }
        if (node?.kind === "amr-codex-collaboration") {
          const item = node.data;
          return React.createElement("details", { open: item.status === "inProgress" },
            React.createElement("summary", null, "协作 · " + (collabLabels[item.tool] ?? item.tool ?? "子代理") + " · " + statusLabel(item.status)),
            item.prompt && paragraph(item.prompt),
            ...Object.entries(item.agentsStates ?? {}).map(([id, value]: any) => paragraph(id + " · " + statusLabel(value.status) + (value.message ? "\n" + value.message : ""), id)));
        }
        if (node?.kind === "amr-codex-subagent") {
          const child = node.data;
          return React.createElement("details", { open: child.status === "inProgress" },
            React.createElement("summary", null, "子代理 · " + child.name + " · " + (child.wait?.waiting ? "等待模型服务" : statusLabel(child.status))),
            child.wait && React.createElement(ModelWait, { key: child.wait.waitId, params: child.wait }),
            child.error && paragraph(diagnosticText(child.error)),
            ...Object.values(child.items).flatMap((state: any) => {
              const item = state.item;
              return [paragraph(item.text ?? item.aggregatedOutput ?? item.command ?? item.progress ?? (item.type === "reasoning" ? (item.summary ?? []).join("\n") : codexTool(item)?.output ?? ""), item.id),
                ...codexImages(item).map((image, i) => React.createElement("img", { key: item.id + ":" + i, src: image.src, alt: image.alt, loading: "lazy", style: { maxWidth: "100%", maxHeight: 480 } }))];
            }));
        }
        if (node?.kind === "amr-codex-unknown") return React.createElement(primitives.JsonBlock, { label: "Codex · " + node.data.type, payload: node.data });
        if (node?.kind === "tool-call" && (node.data.codexProgress || node.data.codexImages?.length)) return React.createElement(React.Fragment, null,
          props.renderSlot(name, owner, selection),
          node.data.codexProgress && React.createElement("p", { role: "status", style: { margin: "4px 0 12px", whiteSpace: "pre-wrap", overflowWrap: "anywhere" } }, node.data.codexProgress),
          ...node.data.codexImages.map((image: any, index: number) => React.createElement("img", { key: index, src: image.src, alt: image.alt, loading: "lazy", width: 640, height: 480, style: { display: "block", maxWidth: "100%", maxHeight: 480, objectFit: "contain", margin: "8px 0" } })));
      }
      return props.renderSlot(name, owner, selection);
    } });
  });
}

function codexTool(item: any): { name: string; args: Record<string, any>; output: string } | undefined {
  if (item.type === "commandExecution") return { name: "bash", args: { command: item.command ?? "", workdir: item.cwd }, output: [item.aggregatedOutput, item.exitCode === undefined || item.exitCode === null ? "" : "Exit code: " + item.exitCode].filter(Boolean).join("\n") };
  if (item.type === "fileChange") return { name: "apply_patch", args: { input: item.changes?.map((c: any) => c.diff ?? "").join("\n") ?? "" }, output: JSON.stringify(item.changes ?? [], null, 2) };
  if (item.type === "mcpToolCall") {
    const result = item.result?.content ? { ...item.result, content: item.result.content.map((block: any) => block.type === "image" ? { ...block, data: "[图片]" } : block) } : item.result;
    return { name: `${item.server}/${item.tool}`, args: item.arguments ?? {}, output: JSON.stringify(result ?? item.error ?? {}, null, 2) };
  }
  if (item.type === "webSearch") return { name: "web_search", args: { query: item.query ?? "" }, output: JSON.stringify(item.action ?? {}, null, 2) };
  if (item.type === "imageView") return { name: "view_image", args: { path: item.path }, output: item.path ?? "" };
  if (item.type === "imageGeneration") return { name: "image_generation", args: { prompt: item.revisedPrompt ?? "" }, output: [statusLabel(item.status), item.savedPath].filter(Boolean).join("\n") };
  return undefined;
}
export { installConversationHarness } from "./conversation-harness-client.js";

const collabLabels: Record<string, string> = { spawnAgent: "启动子代理", sendInput: "发送输入", wait: "等待结果", resumeAgent: "恢复子代理", closeAgent: "关闭子代理" };
function statusLabel(status: string) { return ({ inProgress: "进行中", running: "进行中", completed: "已完成", failed: "失败", errored: "失败", interrupted: "已中断", shutdown: "已关闭", pendingInit: "准备中" } as Record<string, string>)[status] ?? status ?? "进行中"; }
function diagnosticText(error: any) { return typeof error === "string" ? error : [error?.message, error?.additionalDetails, error?.codexErrorInfo ? JSON.stringify(error.codexErrorInfo) : undefined].filter(Boolean).join("\n"); }
function childState(previous: any, event: any) {
  const p = event.params ?? {}, child = { ...previous, name: p.thread?.agentNickname ?? previous?.name ?? p.threadId ?? p.thread?.id ?? "Codex", status: previous?.status ?? "inProgress", items: { ...previous?.items } };
  if (event.method === "amr/retry503") child.wait = p;
  if (["turn/started", "turn/completed", "error"].includes(event.method)) delete child.wait;
  if (event.method === "turn/started") child.status = "inProgress";
  if (event.method === "turn/completed") { child.status = p.turn?.status; child.error = p.turn?.error; }
  if (event.method === "thread/status/changed") child.status = p.status?.type === "idle" ? "completed" : p.status?.type ?? child.status;
  if (event.method === "error") child.error = p.error;
  const id = p.item?.id ?? p.itemId;
  if (typeof id === "string") child.items[id] = reduceCodexItem(child.items[id], event);
  return child;
}
