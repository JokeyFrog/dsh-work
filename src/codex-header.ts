import { childIsActive, childEventStatus } from "./codex-child-status.js";
import { z } from "zod";

const childSchema = z.object({
  id: z.string(), name: z.string(), task: z.string(), status: z.string(),
  activity: z.string(), result: z.string(), createdAt: z.number(),
});
export type HeaderChild = z.infer<typeof childSchema>;
const schema = z.object({ children: z.array(childSchema), terminalRevision: z.number() });
type Header = z.infer<typeof schema>;
const tail = (text: string) => text.length > 4096 ? "…" + text.slice(-4095) : text;

function fold(state: Header, event: any, childId: string | undefined, time: number): Header {
  const p = event.params ?? {}, item = p.item;
  if (
    (["item/started", "item/completed"].includes(event.method) && item?.source === "unifiedExecStartup" && item.processId) ||
    (event.method === "item/commandExecution/terminalInteraction" && p.processId)
  ) {
    state = { ...state, terminalRevision: state.terminalRevision + 1 };
  }
  const update = (id: string, patch: Partial<HeaderChild>) => {
    const index = state.children.findIndex(c => c.id === id);
    const previous = state.children[index] ?? { id, name: "Codex · " + id.slice(-8), status: "pendingInit", task: "", activity: "", result: "", createdAt: time };
    const next = { ...previous, ...patch };
    if (index >= 0 && Object.entries(patch).every(([key, value]) => previous[key as keyof HeaderChild] === value)) return;
    const children = state.children.slice();
    if (index < 0) children.push(next);
    else children[index] = next;
    state = { ...state, children };
  };
  if (item?.type === "subAgentActivity" && typeof item.agentThreadId === "string") {
    const statusMap: Record<string, string> = { started: "running", interacted: "running", interrupted: "interrupted", completed: "completed" };
    const mappedStatus = statusMap[item.kind];
    const existing = state.children.find(child => child.id === item.agentThreadId);
    const label = typeof item.agentPath === "string" && item.agentPath.trim() ? item.agentPath.split("/").filter(Boolean).at(-1) : undefined;
    update(item.agentThreadId, {
      ...(mappedStatus ? { status: mappedStatus } : {}),
      ...(label && (!existing || existing.name.startsWith("Codex · ")) ? { name: label } : {}),
    });
  }
  if (item && ["collabAgentToolCall", "collabToolCall"].includes(item.type)) {
    for (const id of new Set<string>([...(item.receiverThreadIds ?? []), ...Object.keys(item.agentsStates ?? {})])) {
      const agent = item.agentsStates?.[id];
      const previous = state.children.find(child => child.id === id)?.status;
      const keepWaiting = agent?.status === "running" && ["waiting", "waitingOnApproval", "waitingOnUserInput"].includes(previous ?? "");
      update(id, {
        ...(item.tool === "spawnAgent" && item.prompt ? { task: tail(item.prompt) } : {}),
        ...(agent?.status && !keepWaiting ? { status: agent.status } : {}),
        ...(agent?.message ? { result: tail(agent.message) } : {}),
      });
    }
  }
  if (!childId) return state;
  const previous = state.children.find(c => c.id === childId)?.status ?? "pendingInit";
  const status = childEventStatus(previous, event);
  if (status !== previous) update(childId, { status });
  if (event.method === "thread/started") update(childId, {
    ...(p.thread?.agentNickname ? { name: p.thread.agentNickname } : {}),
    ...(p.thread?.preview && !state.children.find(c => c.id === childId)?.task ? { task: tail(p.thread.preview) } : {}),
  });
  if (["amr/child-name", "thread/name/updated"].includes(event.method) && (p.name || p.threadName)) update(childId, { name: p.name ?? p.threadName });
  if (event.method === "turn/started") update(childId, { result: "", activity: "" });
  if (event.method === "turn/completed" && p.turn?.error?.message) update(childId, { result: tail(p.turn.error.message) });
  if (event.method === "error" && !p.willRetry && p.error?.message) update(childId, { result: tail(p.error.message) });
  if (event.method === "item/started") {
    const activity = item?.command ?? (item?.type === "mcpToolCall" ? [item.server, item.tool].join("/") : item?.query);
    if (typeof activity === "string") update(childId, { activity: tail(activity) });
  }
  if (event.method === "item/completed" && item?.type === "agentMessage" && item.text) {
    update(childId, item.phase === "commentary" || item.delivery === "async" ? { activity: tail(item.text) } : { result: tail(item.text) });
  }
  return state;
}

/** Read existing display records, including those created before the header was installed. */
export const codexHeaderProjection = {
  key: "amrCodexHeader", stateVersion: 2, stateSchema: schema,
  init: (): Header => ({ children: [], terminalRevision: 0 }),
  apply(state: Header, record: any): Header {
    if (record.type === "plugin:amr-codex/disconnected") {
      return { terminalRevision: state.terminalRevision + 1, children: state.children.map(child =>
        childIsActive(child.status) ? { ...child, status: "offline" } : child) };
    }
    if (record.type === "plugin:amr-codex/subagent") {
      const e = record.data.event;
      return fold(state, e, e.params?.threadId ?? e.params?.thread?.id, record.time);
    }
    if (record.type === "plugin:amr-codex/item") {
      for (const e of record.data.events) state = fold(state, e, undefined, record.time);
    }
    return state;
  },
  wire: { viewSchema: schema, view: (state: Header) => state, summary: false },
};
