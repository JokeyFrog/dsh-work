import { harnessIds } from "./harness-options.js";
import { z } from "zod";
const count = z.number().finite().nonnegative();
const usageSchema = z.object({ inputTokens: count, outputTokens: count, cacheReadTokens: count, reasoningTokens: count, totalTokens: count });
const statsSchema = z.object({ steps: count, llmMs: count, toolMs: count, ttftMs: count, ttftSteps: count, decodeMs: count, decodeTokens: count });
const contextSchema = z.object({ pressureTokens: count, contextWindow: count.positive() }).nullable();
const timingSchema = z.object({ firstTextMs:count.optional(), firstToolMs:count.optional(), finalAnswerMs:count.optional() });
export const codexMetricsSchema = statsSchema.extend({ timing:timingSchema.optional(), usage: usageSchema.nullable(), context: contextSchema });
export type CodexMetrics = z.infer<typeof codexMetricsSchema>;
export const emptyCodexMetrics = (): CodexMetrics => ({ steps: 0, llmMs: 0, toolMs: 0, ttftMs: 0, ttftSteps: 0, decodeMs: 0, decodeTokens: 0, usage: null, context: null });
const emptyUsage = () => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, reasoningTokens: 0, totalTokens: 0 });
type Usage = ReturnType<typeof emptyUsage>;
export type ResponseMetric = { id: string; usage: Usage; llmMs: number; ttftMs: number | null; decodeMs: number | null };

function usage(input: unknown, cached: unknown, output: unknown, reasoning: unknown): Usage | undefined {
  if (![input, cached, output, reasoning].every(n => typeof n === "number" && Number.isSafeInteger(n) && n >= 0) || Number(cached) > Number(input) || Number(reasoning) > Number(output)) return;
  return { inputTokens: Number(input) - Number(cached), cacheReadTokens: Number(cached), outputTokens: Number(output), reasoningTokens: Number(reasoning), totalTokens: Number(input) + Number(output) };
}
function addUsage(target: Usage, value: Usage) { for (const key of Object.keys(target) as (keyof Usage)[]) target[key] += value[key]; }

/** Passive, bounded SSE observation. Original response bytes are forwarded unchanged. */
export function responseMeter(receipt: (metric: ResponseMetric) => void, now = () => performance.now()) {
  const started = now(), decoder = new TextDecoder();
  let first: number | null = null, pending = "", dropping = false, done = false;
  function line(value: string) {
    if (!value.startsWith("data:") || done) return;
    try {
      const e = JSON.parse(value.slice(5));
      if (typeof e.type !== "string") return;
      if (first === null && e.type.endsWith(".delta") && typeof e.delta === "string" && e.delta.length) first = now();
      if (e.type !== "response.completed") return;
      const u = e.response?.usage;
      const parsed = u && usage(u.input_tokens, u.input_tokens_details?.cached_tokens ?? 0, u.output_tokens, u.output_tokens_details?.reasoning_tokens ?? 0);
      if (!parsed || typeof e.response.id !== "string" || e.response.id.length > 256) return;
      done = true;
      const end = now();
      receipt({ id: e.response.id, usage: parsed, llmMs: Math.max(0, end - started), ttftMs: first === null ? null : Math.max(0, first - started), decodeMs: first === null ? null : Math.max(0, end - first) });
    } catch { /* Telemetry never changes the provider response. */ }
  }
  return (chunk: Uint8Array) => {
    if (done) return;
    const text = decoder.decode(chunk, { stream: true });
    // A large output-item frame is ignored without retaining its content; later usage is still read.
    for (const part of text.split(/(?<=\n)/)) {
      if (!dropping) pending += part;
      if (pending.length > 1024 * 1024) { pending = ""; dropping = true; }
      if (part.endsWith("\n")) { if (!dropping) line(pending.trimEnd()); pending = ""; dropping = false; }
    }
  };
}

/** Per native turn; duplicate notifications and resume history never inflate billing. */
export class CodexRunMetrics {
  private value = emptyCodexMetrics();
  private receipts = new Set<string>();
  private native = new Map<string, Usage>();
  private nativeUsage = emptyUsage();
  private relayUsage = emptyUsage();
  private nativeSteps = 0;
  private started?: number;
  private tools = new Map<string, number>();
  private completedTools = new Set<string>();
  constructor(private parent: () => string | undefined, private now = () => Date.now()) {}
  accept(event: { method: string; params?: any }): CodexMetrics | undefined {
    const p = event.params ?? {}, thread = p.threadId ?? this.parent() ?? "parent";
    let changed = false;
    if (thread === this.parent()) {
      if (event.method === "turn/started") this.started ??= this.now();
      if (this.started !== undefined) {
        const timing = this.value.timing ??= {};
        const item = p.item;
        if (timing.firstTextMs == null && ((event.method === "item/agentMessage/delta" && p.delta?.trim()) ||
            (event.method === "item/completed" && item?.type === "agentMessage" && item.text?.trim()))) {
          timing.firstTextMs = Math.max(0, this.now() - this.started);
          changed = true;
        }
        if (timing.firstToolMs == null && event.method === "item/started" &&
            ["mcpToolCall","commandExecution","fileChange","webSearch","imageView","imageGeneration"].includes(item?.type)) {
          timing.firstToolMs = Math.max(0, this.now() - this.started);
          changed = true;
        }
        if (event.method === "item/completed" && item?.type === "agentMessage" && item.phase === "final_answer" && item.delivery !== "async") {
          timing.finalAnswerMs = Math.max(0, this.now() - this.started);
          changed = true;
        }
      }
    }
    if (event.method === "amr/responseMetric") {
      const metric: ResponseMetric = p.metric;
      const key = thread + ":" + metric.id;
      if (this.receipts.has(key)) return;
      this.receipts.add(key); addUsage(this.relayUsage, metric.usage);
      this.value.llmMs += metric.llmMs;
      if (metric.ttftMs !== null) { this.value.ttftMs += metric.ttftMs; this.value.ttftSteps++; }
      if (metric.decodeMs !== null && metric.decodeMs > 0) { this.value.decodeMs += metric.decodeMs; this.value.decodeTokens += metric.usage.outputTokens; }
    } else if (event.method === "thread/tokenUsage/updated") {
      const u = p.tokenUsage;
      const total = u?.total && usage(u.total.inputTokens, u.total.cachedInputTokens ?? 0, u.total.outputTokens, u.total.reasoningOutputTokens ?? 0);
      const last = u?.last && usage(u.last.inputTokens, u.last.cachedInputTokens ?? 0, u.last.outputTokens, u.last.reasoningOutputTokens ?? 0);
      if (!total || !last) return;
      const previous = this.native.get(thread);
      const delta = { ...last };
      if (previous && total.totalTokens >= previous.totalTokens) {
        for (const key of Object.keys(delta) as (keyof Usage)[]) delta[key] = Math.max(0, total[key] - previous[key]);
      }
      this.native.set(thread, total);
      if (delta.totalTokens > 0) { addUsage(this.nativeUsage, delta); this.nativeSteps++; }
      if (thread === this.parent() && Number.isSafeInteger(u.modelContextWindow) && u.modelContextWindow > 0) this.value.context = { pressureTokens: last.totalTokens, contextWindow: u.modelContextWindow };
    } else if (p.item && ["commandExecution", "mcpToolCall"].includes(p.item.type)) {
      const id = thread + ":" + p.item.id;
      if (event.method === "item/started" && !this.completedTools.has(id) && !this.tools.has(id)) this.tools.set(id, this.now());
      else if (event.method === "item/completed" && this.tools.has(id)) {
        this.value.toolMs += Math.max(0, this.now() - this.tools.get(id)!);
        this.tools.delete(id); this.completedTools.add(id);
      } else return;
    } else if (!changed) return;
    this.value.steps = Math.max(this.receipts.size, this.nativeSteps);
    // Native app-server totals include retries/compaction and are authoritative when available.
    this.value.usage = this.native.size ? { ...this.nativeUsage } : this.receipts.size ? { ...this.relayUsage } : null;
    return structuredClone(this.value);
  }
}

const viewSchema = z.object({ timing:timingSchema.optional(), enabled: z.boolean(), stats: statsSchema.extend({ turns: count }), usage: usageSchema.nullable(), context: contextSchema });
const stateSchema = z.object({ view: viewSchema, runId: z.string().nullable(), runs: z.record(z.string(), codexMetricsSchema), turns: z.array(z.number()) });
type State = z.infer<typeof stateSchema>;
/** Durable server projection; the client never rescans a paged chat window for totals. */
export const codexMetricsProjection = {
  key: "amrCodexMetrics", stateVersion: 3, stateSchema,
  init: (): State => ({ view: { enabled: false, stats: { steps: 0, turns: 0, llmMs: 0, toolMs: 0, ttftMs: 0, ttftSteps: 0, decodeMs: 0, decodeTokens: 0 }, usage: null, context: null }, runId: null, runs: {}, turns: [] }),
  apply(state: State, event: any): State {
    if (event.type === "plugin:amr-codex/selection") {
      const enabled = event.data.harness === "codex" && state.runId !== null;
      return enabled === state.view.enabled ? state : { ...state, view: { ...state.view, enabled } };
    }
    if (event.type === "request/header" || event.type === "turn/start") return state.view.enabled ? { ...state, view: { ...state.view, enabled: false } } : state;
    if (event.type === "plugin:amr-codex/start") return { ...state, view: { ...state.view, enabled: true, context: null, timing: undefined }, runId: event.data.runId, runs: { ...state.runs, [event.data.runId]: emptyCodexMetrics() } };
    if (event.type !== "plugin:amr-codex/metrics" || !Object.hasOwn(state.runs, event.data.runId)) return state;
    const parsed = codexMetricsSchema.safeParse(event.data.metrics);
    if (!parsed.success) return state;
    const metrics = parsed.data, last = state.runs[event.data.runId]!, stats = { ...state.view.stats };
    if (JSON.stringify(metrics) === JSON.stringify(last)) return state;
    for (const key of Object.keys(statsSchema.shape) as (keyof z.infer<typeof statsSchema>)[]) stats[key] += metrics[key] - last[key];
    const turn = event.data.turn;
    const turns = metrics.steps > 0 && !state.turns.includes(turn) ? [...state.turns, turn] : state.turns;
    stats.turns = turns.length;
    let total = state.view.usage;
    if (metrics.usage) {
      total = { ...(total ?? emptyUsage()) };
      for (const key of Object.keys(total) as (keyof Usage)[]) total[key] += metrics.usage[key] - (last.usage?.[key] ?? 0);
    }
    return { ...state, view: { ...state.view, stats, usage: total, timing:event.data.runId === state.runId ? metrics.timing : state.view.timing, context: event.data.runId === state.runId ? metrics.context ?? state.view.context : state.view.context }, runs: { ...state.runs, [event.data.runId]: metrics }, turns };
  },
  wire: { viewSchema, view: (state: State) => state.view, summary: false },
};

const selectionState = z.object({ revision: z.number().int(), harness: z.enum(harnessIds).nullable() });
export const conversationHarnessProjection = {
  key: "amrHarnessSelection", stateVersion: 1, stateSchema: selectionState,
  init: () => ({ revision: -1, harness: null }),
  apply(state: z.infer<typeof selectionState>, event: any) {
    if (event.type === "model/selection") return { ...state, revision: event.seq };
    if (event.type === "plugin:amr-codex/selection") return { harness: event.data.harness, revision: event.seq };
    return state;
  },
  wire: { viewSchema: selectionState, view: (state: z.infer<typeof selectionState>) => state, summary: true },
};
