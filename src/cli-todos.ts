import { z } from "zod";
import { harnessIds } from "./harness-options.js";

const item = z.object({ id: z.string(), content: z.string(), status: z.enum(["pending", "in_progress", "completed"]) });
const list = z.array(item);
export type CliTodo = z.infer<typeof item>;
function todo(id: unknown, content: unknown, status: unknown): CliTodo | undefined {
  if (typeof id !== "string" || typeof content !== "string" || !content.trim() || !item.shape.status.safeParse(status).success) return;
  return { id, content: content.slice(0, 4096), status: status as CliTodo["status"] };
}

export function codexPlanRows(plan: readonly {step?: unknown; status?: unknown}[]): CliTodo[] {
  return plan.flatMap((row, i) => todo(String(i), row?.step, row?.status === "inProgress" ? "in_progress" : row?.status) ?? []);
}

const goal = z.object({
  objective: z.string(), status: z.enum(["active", "paused", "blocked", "usageLimited", "budgetLimited", "complete"]),
  tokenBudget: z.number().nullable(), tokensUsed: z.number(), timeUsedSeconds: z.number(),
});
const thread = z.object({ id: z.string(), sessionId: z.string(), manual: z.boolean() });
const turn = z.object({ number: z.number(), closed: z.boolean() }).nullable();
const schema = z.object({ harness: z.enum(harnessIds), codex: list, goal: goal.nullable(), thread: thread.nullable(),
  turns: z.object({ codex: turn }) });
const view = z.object({ todos: list, closedPlan: list.nullable(), goal: goal.nullable(), thread: thread.nullable() });
type State = z.infer<typeof schema>;
export const cliTodosProjection = {
  key: "amrCliTodos", stateVersion: 3, stateSchema: schema,
  init: (): State => ({ harness: "dsh", codex: [], goal: null, thread: null, turns: { codex: null } }),
  apply(state: State, event: any): State {
    if (event.type === "plugin:amr-codex/selection") return { ...state, harness: event.data.harness };
    if (event.type === "request/header") return { ...state, harness: "dsh" };
    if (event.type === "plugin:amr-codex/start") {
      const harness = "codex";
      const number = event.data?.turn;
      return { ...state, harness, ...(harness === "codex" ? { codex: [] } : {}),
        turns: { ...state.turns, [harness]: Number.isInteger(number) ? { number, closed: false } : null } };
    }
    if (event.type === "turn/end") {
      for (const harness of ["codex"] as const) {
        const active = state.turns[harness];
        if (active && !active.closed && active.number === event.data.turn) {
          return { ...state, turns: { ...state.turns, [harness]: { ...active, closed: true } } };
        }
      }
      return state;
    }
    if (event.type === "plugin:amr-codex/thread") {
      const { threadId, sessionId, manual } = event.data;
      return { ...state, thread: { id: threadId, sessionId, manual: manual === true },
        goal: state.thread?.id === threadId ? state.goal : null };
    }
    if (event.type === "plugin:amr-codex/goal-snapshot" && state.thread?.id === event.data.threadId) {
      const restored = goal.nullable().safeParse(event.data.goal);
      if (restored.success) return { ...state, goal: restored.data };
    }
    if (event.type === "plugin:amr-codex/item") {
      for (const e of event.data.events) {
        if (state.thread && e.params?.threadId === state.thread.id) {
          if (e.method === "thread/goal/updated") {
            const parsed = goal.safeParse(e.params.goal);
            if (parsed.success) state = { ...state, goal: parsed.data };
          }
          if (e.method === "thread/goal/cleared") state = { ...state, goal: null };
        }
        if (e.method === "turn/plan/updated" && (!state.turns.codex || state.turns.codex.number === event.data.turn) && Array.isArray(e.params?.plan)) state = { ...state, codex: codexPlanRows(e.params.plan) };
      }
    }
    return state;
  },
  wire: { viewSchema: view.nullable(), view(s: State) {
    if (s.harness === "dsh") return null;
    const todos = s[s.harness];
    const closedPlan = s.turns[s.harness]?.closed && todos.some(t => t.status !== "completed") ? todos : null;
    return { todos: closedPlan ? [] : todos, closedPlan, goal: s.harness === "codex" ? s.goal : null,
      thread: s.harness === "codex" ? s.thread : null };
  }, summary: false },
};
