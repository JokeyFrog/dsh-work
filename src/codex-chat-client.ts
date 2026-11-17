import { CodexToolArgs, codexImages, reduceCodexItem, type CodexItemState } from "./codex-chat-state.js";
import { codexQuestionComposer } from "./codex-question.js";
import { codexMetricsComponent } from "./codex-metrics-client.js";

/** Native Chat nodes over Codex events. This layer never starts, edits or schedules CLI work. */
export function installCodexChat(ctx: any, React: any, primitives: any, decorate: (slot: string, wrap: any, all?: boolean) => void) {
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
    match: Object.fromEntries(["plugin:amr-codex/thread", "plugin:amr-codex/checkpoint", "plugin:amr-codex/subagent", "plugin:amr-codex/metrics", "plugin:amr-codex/runtime"].map(type => [type, (e: any) => ({ id: String(e.seq), role: "start", exclusive: true })])),
    start: () => ({}), update: () => ({}),
    buildViewNode: () => null,
  });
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
  if (["collabToolCall", "imageView", "imageGeneration"].includes(item.type)) return { name: item.type, args: item, output: JSON.stringify(item, null, 2) };
  return undefined;
}
export { installConversationHarness } from "./conversation-harness-client.js";
