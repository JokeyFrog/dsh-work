import { executeCodexDirectCommand } from "./codex-rpc-reports.js";
import { IdleClients } from "./idle-clients.js";
import type { ReviewStartParams, ThreadCompactStartParams } from "./codex-protocol.generated.js";
import type { CodexSessionCommand } from "./codex-session-command.js";
import { UnsupportedCodexRequest } from "./codex-client-request.js";
import type { NativeMemoryService } from './native-memory-mcp.js';
import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { codexLaunch, findCodex } from "./host-platform.js";
import type { CodexModel } from "./dsh-codex-model.js";
import { codexDiagnostic, codexDiagnosticValue } from "./codex-diagnostics.js";
import { formatCodexWaitSeconds } from "./codex-error-message.js";
import { codexContextWindow, writeCodexModelCatalog } from "./codex-model-catalog.js";
import { codexRelay } from "./codex-relay.js";
import { codexThreadPolicy, codexTurnPolicy, type CodexPolicy } from "./codex-policy.js";
import type { Host, WorkerImage } from "./types.js";
import { CodexRuntime, powershellEnvironment, type CodexShellLaunch } from "./codex-runtime.js";
import { archiveStoredThread, setThreadArchived } from "./codex-thread-archive.js";
import { CodexTerminals } from "./codex-terminals.js";
import packageInfo from "../package.json" with { type: "json" };

export type CodexNotification = { method: string; params?: any };
export type CodexRun = (() => void) & {
  steer(prompt: string, images?: WorkerImage[], orderedInputs?: Record<string, unknown>[]): Promise<void>;
  threadId: string;
  settled: Promise<void>;
};
const builtinSlashCommands = new Set(["review", "compact", "mcp", "skills", "diff-remote"]);
function extractDshSlashSkillNames(items: Record<string, unknown>[]): string[] {
  const combined = items
    .filter(item => item.type === "text" && typeof item.text === "string")
    .map(item => item.text as string)
    .join("\n");
  if (!combined.includes("/")) return [];
  const names = new Set<string>();
  const pattern = /(?:^|\s)\/([a-zA-Z0-9][a-zA-Z0-9._:-]{0,63})(?=\s|$|[，。！？、；：,.!?;:])/g;
  for (const match of combined.matchAll(pattern)) {
    const name = match[1]!;
    if (builtinSlashCommands.has(name)) continue;
    // Skip if already invoked via Codex native $skill syntax in the same turn.
    if (combined.includes("$" + name)) continue;
    names.add(name);
  }
  return [...names];
}
function textAndImages(prompt: string, images: WorkerImage[]) {
  return [
    {type: "text", text: prompt, text_elements: []},
    ...images.map(image => ({type: "image", url: `data:${image.mime};base64,${Buffer.from(image.bytes).toString("base64")}`})),
  ];
}
type Outcome = Awaited<ReturnType<Host["observe"]>>;
const initializeParams = { clientInfo: { name: "amr_test_work", title: "AMR Test Work", version: packageInfo.version }, capabilities: { experimentalApi: true } };

type Pending = {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export async function codexExecutable(managedRoot?: string) {
  return findCodex({ managedRoot });
}

export interface CodexHarnessInput {
  command?: CodexSessionCommand;
  id: string;
  sessionId?: string;
  dshSessionId?: string;
  root: string;
  cwd: string;
  model: CodexModel;
  prompt: string;
  images: WorkerImage[];
  nativeInputs?: Record<string, unknown>[];
  resolveSkills?: boolean;
  orderedInputs?: Record<string, unknown>[];
  message(text: string): void;
  finished(outcome: Outcome, nativeTurn?: { id: string; status: string }): Promise<void>;
  delta?: (text: string) => void;
  signal?: AbortSignal;
  notification?: (event: CodexNotification) => void;
  request?: (method: string, params: any, signal: AbortSignal) => Promise<unknown>;
  thread?: { id: string; fork?: boolean; lastTurnId?: string; defaultEffort?: string | null };
  threadReady?: (id: string, defaultEffort: string | null) => Promise<void>;
  policy?: CodexPolicy;
  memory?: NativeMemoryService[];
}

interface LiveClient {
  begin(input: CodexHarnessInput, shell?: CodexShellLaunch): Promise<CodexRun>;
  dispose(): void;
  fingerprint: string;
  shell?: CodexShellLaunch;
  contextWindow: number;
  supportsModel(model: CodexModel): boolean;
  hasBackgroundWork(): boolean;
  idle(): boolean;
  archive(): Promise<void>;
  thread(): NonNullable<CodexHarnessInput["thread"]>;
}

/** A persistent, unmodified app-server per DSH conversation; Codex owns its live harness. */
export class CodexHarness {
  private idleClients = new IdleClients();
  private clients = new Map<string, LiveClient>();
  private starting = new Map<string, AbortController>();
  private disposers = new Set<() => void>();
  constructor(private options: { home?: string; runtime?: CodexRuntime } = {}) {}
  dispose() { for (const dispose of this.disposers) dispose(); }
  release(sessionId: string) {
    this.idleClients.forget(sessionId);
    this.starting.get(sessionId)?.abort();
    const client=this.clients.get(sessionId);
    this.clients.delete(sessionId);
    client?.dispose();
  }

  async setArchived(root: string, sessionKey: string, threadId: string, archived: boolean) {
    const client = this.clients.get(sessionKey);
    if (archived && client?.thread().id === threadId) {
      await client.archive();
      client.dispose();
      return;
    }
    const launch = await (this.options.runtime?.cliLaunch() ?? codexLaunch({ managedRoot: root }));
    const env = this.options.home ? { ...launch.env, CODEX_HOME: this.options.home } : launch.env;
    const child = spawn(launch.command, [...launch.args, "app-server", "--listen", "stdio://"], {
      cwd: root, env, stdio: "pipe", windowsHide: true,
    });
    const abort = new AbortController();
    const dispose = () => abort.abort();
    this.disposers.add(dispose);
    try {
      await archiveStoredThread(child, threadId, archived, initializeParams, AbortSignal.any([abort.signal, AbortSignal.timeout(30_000)]));
    } finally {
      this.disposers.delete(dispose);
      stopCodexProcess(child);
    }
  }

  async start(initial: CodexHarnessInput): Promise<CodexRun> {
    const key = initial.sessionId;
    if (key && this.starting.has(key)) throw Error("Codex CLI 上一轮尚未结束");
    const pending = new AbortController();
    const stop = () => pending.abort();
    if (key) this.starting.set(key, pending);
    this.disposers.add(stop);
    try {
      const signal = initial.signal ? AbortSignal.any([initial.signal, pending.signal]) : pending.signal;
      return await this.startClient({ ...initial, signal });
    } finally {
      this.disposers.delete(stop);
      if (key) this.starting.delete(key);
    }
  }

  private async startClient(initial: CodexHarnessInput): Promise<CodexRun> {
    initial.signal?.throwIfAborted();
    if (!/^[\w-]+$/.test(initial.id)) throw Error("Codex CLI 任务标识无效");
    const key = initial.sessionId;
    const cached = key ? this.clients.get(key) : undefined;
    if (cached && !cached.idle()) throw Error("Codex CLI 上一轮尚未结束");
    const runtime = await this.options.runtime?.launch(cached?.shell, initial.signal);
    initial.signal?.throwIfAborted();
    const preference = this.options.runtime?.cliPreference ?? [process.env.AMR_CODEX_BIN];
    const fingerprint = JSON.stringify([preference, runtime?.fingerprint, initial.cwd, initial.memory?.map(s => [s.name, s.binding])]);
    const sameRuntime = cached?.fingerprint === fingerprint;
    const contextWindow = codexContextWindow(initial.model);
    if (cached && sameRuntime && cached.contextWindow === contextWindow && cached.supportsModel(initial.model)) {
      cached.shell = runtime;
      return cached.begin(initial, runtime);
    }
    const launch = await (this.options.runtime?.cliLaunch() ?? codexLaunch({ managedRoot: initial.root }));
    initial.signal?.throwIfAborted();
    if (cached) {
      if (!cached.idle()) throw Error("Codex CLI 上一轮尚未结束，运行环境设置将在下一轮生效");
      initial = { ...initial, thread: initial.thread ?? cached.thread() };
    }
    const childTurns = new Map<string, string>();
    const rateLimits = new Map<string, { stage: "responses" | "compact"; retryAfterSeconds?: number; waitedSeconds: number }>();
    const rateLimitInterrupted = new Set<string>();
    const maxRateLimitWaitSeconds = 60;
    const lifetime = new AbortController();
    const relay = await codexRelay(initial.model, lifetime.signal, (thread, turn, metric) => {
      const observer = turn ? observers.get(turn) ?? input.notification : input.notification;
      try { observer?.({ method: "amr/responseMetric", params: { threadId: thread ?? threadId, turnId: turn, metric } }); } catch {}
    }, (thread, turn, model) => {
      const runtime = this.options.runtime;
      if (!runtime?.retry.enabled) return;
      const parent = thread === threadId && (!turn || !turnId || turn === turnId);
      const owner = input, nativeTurn = turn ?? (thread && childTurns.get(thread)) ?? turnId;
      const observer = observers.get(nativeTurn) ?? owner.notification;
      const waitId = randomUUID();
      return {
        bodyRoot: runtime.bodyRoot,
        idempotent: Boolean(model.provider && runtime.retry.idempotentProviders?.includes(model.provider)),
        worker: owner.dshSessionId ? runtime.workerWait?.(owner.dshSessionId, () => parent && !childTurns.size) : undefined,
        onWait: stop => runtime.registerWait(waitId, stop),
        disabled: runtime.retry.disabled,
        turnSignal: parent ? abort.signal : undefined,
        intervalSeconds: () => runtime.retry.intervalSeconds,
        stop() {
          if (parent && input === owner) cancel();
          else if (thread && nativeTurn) void request("turn/interrupt", {threadId: thread, turnId: nativeTurn}).catch(() => {});
        },
        report(waiting, details) {
          try { observer?.({ method: "amr/retry503", params: { threadId: thread, turnId: nativeTurn, waiting, waitId, ...details } }); } catch {}
        },
      };
    }, initial.memory, (thread,turn,receipt)=>{
      const resolvedThread = thread ?? threadId;
      const resolvedTurn = turn ?? (resolvedThread === threadId ? turnId : (resolvedThread && childTurns.get(resolvedThread)));
      const stage = input.command?.name === "compact" ? "compact" : receipt.stage;
      if (resolvedThread) {
        const limitKey = resolvedThread + ":" + (resolvedTurn ?? "");
        if (receipt.status < 400) {
          rateLimits.delete(limitKey);
          rateLimitInterrupted.delete(limitKey);
        } else if (receipt.status === 429) {
          const previous = rateLimits.get(limitKey);
          const waitedSeconds = (previous?.waitedSeconds ?? 0) + (receipt.retryAfterSeconds ?? 0);
          rateLimits.set(limitKey, { stage, retryAfterSeconds: receipt.retryAfterSeconds, waitedSeconds });
          if (rateLimits.size > 32) rateLimits.delete(rateLimits.keys().next().value!);
        }
      }
      const observer = turn ? observers.get(turn) ?? input.notification : input.notification;
      observer?.({method:"amr/requestError", params:{threadId:resolvedThread,turnId:turn,
        request:{...receipt,stage}}});
    });
    const config: Record<string, unknown> = {
      model_provider: "amr_dsh", model: initial.model.model, model_context_window: contextWindow,
      developer_instructions: "",
      project_doc_fallback_filenames: [],
      tool_output_token_limit: 10_000,
      "model_providers.amr_dsh": {
        name: "DSH Responses", base_url: relay.url, wire_api: "responses",
        env_key: "AMR_CODEX_RELAY_TOKEN", requires_openai_auth: false,
        supports_websockets: false, stream_max_retries: 2,
      },
    };
    for (const service of initial.memory ?? []) {
      config['mcp_servers.' + service.name] = {
        url: new URL('/mcp/' + service.name, relay.url).href, bearer_token_env_var: 'AMR_PROJECT_MCP_TOKEN',
        ...(service.toolTimeoutSeconds ? {tool_timeout_sec: service.toolTimeoutSeconds} : {}),
      };
    }
    const env: NodeJS.ProcessEnv = { ...(runtime?.shell ? powershellEnvironment(launch.env, runtime.shell.path) : launch.env), AMR_CODEX_RELAY_TOKEN: relay.token };
    if (relay.memoryToken) env.AMR_PROJECT_MCP_TOKEN = relay.memoryToken;
    if (this.options.home) env.CODEX_HOME = this.options.home;
    if (initial.signal?.aborted) {
      relay.close();
      initial.signal.throwIfAborted();
    }
    let child: ChildProcessWithoutNullStreams;
    let catalog: Awaited<ReturnType<typeof writeCodexModelCatalog>> | undefined;
    try {
      catalog = await writeCodexModelCatalog(initial.model, { launch, cacheRoot: initial.root });
      initial.signal?.throwIfAborted();
      config.model_catalog_json = catalog.path;
      const args = Object.entries(config).flatMap(([k, v]) => ["-c", k + "=" + toml(v)]);
      if (cached) {
        if (!cached.idle()) throw Error("Codex CLI 上一轮尚未结束");
        if (cached.hasBackgroundWork())
          throw Error("切换上下文窗口需要重启 Codex，请等后台任务结束后再发送，或新建对话");
        cached.dispose();
      }
      child = spawn(launch.command, [...launch.args, "app-server", "--listen", "stdio://", ...args], {
        cwd: initial.cwd, env, stdio: "pipe", windowsHide: true,
      });
      const { remove } = catalog;
      child.once("close", () => { void remove().catch(() => {}); });
    } catch (error) {
      relay.close();
      await catalog?.remove();
      throw error;
    }
    let input = initial, abort = new AbortController();
    let terminal = false, submitted = false, closed = false, disposing = false, goalActive = false;
    const nativeTurns = new Set<string>();
    let recoverable = false;
    let nextId = 1, buffer = "", threadId = "", turnId = "", lastNativeTurnId = initial.thread?.lastTurnId;
    let cancelling = false, interruptSent = false, result: string | undefined;
    let threadSettings: any, defaultEffort: string | null = null, currentEffort: string | null = null;
    let userAgent: string | undefined;
    let finishing: Promise<void> | undefined;
    let resolveSettled = () => {};
    let settled = new Promise<void>(resolve => { resolveSettled = resolve; });
    let cancelTimer: ReturnType<typeof setTimeout> | undefined;
    let rateLimitTimer: ReturnType<typeof setTimeout> | undefined;
    let rateLimitError: string | undefined;
    let disposeTimer: ReturnType<typeof setTimeout> | undefined;
    let reviewStart: Promise<{ turn: { id: string } }> | undefined;
    const pending = new Map<number, Pending>();
    const interactions = new Map<string | number, AbortController>();
    const observers = new Map<string, NonNullable<CodexHarnessInput["notification"]>>();
    const skillCache = new Map<string, Map<string, string>>();
    const resolveSlashSkills = async (cwd: string, items: Record<string, unknown>[]) => {
      if (input.resolveSkills === false) return items;
      const candidates = extractDshSlashSkillNames(items);
      if (!candidates.length) return items;
      let known = skillCache.get(cwd);
      if (!known) {
        known = new Map<string, string>();
        try {
          const response = await request("skills/list", { cwds: [cwd] }, 5000);
          for (const entry of response?.data ?? []) {
            for (const skill of entry?.skills ?? []) {
              if (skill?.enabled !== false && typeof skill?.name === "string" && typeof skill?.path === "string") {
                known.set(skill.name, skill.path);
              }
            }
          }
          skillCache.set(cwd, known);
        } catch {
          return items;
        }
      }
      const existing = new Set(
        items.filter(item => item.type === "skill" && typeof item.name === "string").map(item => item.name as string),
      );
      const additions: Record<string, unknown>[] = [];
      for (const name of candidates) {
        const path = known.get(name);
        if (path && !existing.has(name)) {
          existing.add(name);
          additions.push({ type: "skill", name, path });
        }
      }
      return additions.length ? [...items, ...additions] : items;
    };
    // Allow trailing notifications without retaining a whole mirror for every completed turn.
    const recentTurns = new Set<string>();
    function retireObserver(id: string) {
      recentTurns.add(id);
      if (recentTurns.size > 4) {
        const oldest = recentTurns.values().next().value!;
        recentTurns.delete(oldest);
        observers.delete(oldest);
      }
    }
    const send = (value: unknown) => { if (!closed) child.stdin.write(JSON.stringify(value) + "\n"); };
    const request = (method: string, params: unknown, timeoutMs = 30_000) => new Promise<any>((resolve, reject) => {
      if (closed) { reject(Error("Codex CLI 已退出")); return; }
      const id = nextId++;
      const timer = setTimeout(() => { pending.delete(id); reject(Error(`Codex CLI ${method} 接口响应超时`)); }, timeoutMs);
      pending.set(id, {resolve, reject, timer});
      send({id, method, params});
    });
    const rosters = this.options.runtime?.terminals, owner = initial.dshSessionId;
    const terminals = new CodexTerminals(request, Object.values(input.model.headers));
    const stop = () => {
      if (closed) return;
      closed = true;
      clearTimeout(rateLimitTimer);
      if (owner && rosters?.get(owner) === terminals) {
        rosters.delete(owner);
        try { input.notification?.({ method: "amr/disconnected", params: { threadId } }); } catch {}
        for (const [childId, nativeTurnId] of childTurns) {
          try { observers.get(nativeTurnId)?.({ method: "amr/child-offline", params: { threadId: childId } }); } catch {}
        }
      }
      clearTimeout(cancelTimer); clearTimeout(disposeTimer);
      lifetime.abort(); abort.abort(); relay.close();
      for (const p of pending.values()) { clearTimeout(p.timer); p.reject(Error("Codex CLI 已退出")); }
      observers.clear();
      recentTurns.clear();
      pending.clear();
      for (const controller of interactions.values()) controller.abort();
      interactions.clear();
      input.signal?.removeEventListener("abort", cancel);
      stopCodexProcess(child);
      if (key && this.clients.get(key)?.dispose === dispose) { this.clients.delete(key); this.idleClients.forget(key); }
      this.disposers.delete(dispose);
    };
    const finish = (outcome: Outcome, nativeTurn?: { id: string; status: string }): Promise<void> => {
      if (finishing) return finishing;
      terminal = true;
      clearTimeout(cancelTimer);
      clearTimeout(rateLimitTimer);
      input.signal?.removeEventListener("abort", cancel);
      abort.abort();
      const completing = input;
      if (nativeTurn?.id) lastNativeTurnId = nativeTurn.id;
      finishing = (async () => {
        try { await completing.finished(outcome, nativeTurn); }
        finally {
          resolveSettled();
          if (!key || disposing || outcome.state === "unknown" || closed) stop();
          else if (recoverable) {
            this.idleClients.retain(key, () => terminal && !this.starting.has(key) && !goalActive &&
              !nativeTurns.size && !childTurns.size && !terminals.watching && !interactions.size && !pending.size && !relay.busy,
              dispose, () => relay.retireWhenIdle);
          }
        }
      })();
      return finishing;
    };
    const interrupt = () => {
      if (!terminal && cancelling && threadId && turnId && !interruptSent) {
        interruptSent = true;
        void request("turn/interrupt", {threadId,turnId}).catch(() => {});
      }
    };
    const cancel = () => {
      if (terminal) return;
      if (!cancelling) {
        cancelling = true;
        abort.abort();
        cancelTimer = setTimeout(() => { void finish({state:submitted?"unknown":"failed",error:submitted?"Codex CLI 中断未取得完成回执，请核对原生执行记录":"Codex CLI 任务已在提交前停止"}).catch(() => {}); }, 2000);
      }
      interrupt();
    };
    const dispose = () => {
      if (closed || disposing) return;
      disposing = true;
      if (terminal) stop();
      else {
        cancel();
        // The receipt/presentation callback may itself await a stuck steering RPC.
        // Releasing old permissions must close that RPC independently of finish().
        disposeTimer = setTimeout(stop, 2000);
        disposeTimer.unref();
      }
    };
    this.disposers.add(dispose);
    const handle = async (message: any) => {
      if (message.id !== undefined && !message.method) {
        const p = pending.get(message.id);
        if (!p) return;
        pending.delete(message.id); clearTimeout(p.timer);
        if (message.error) p.reject(Object.assign(Error(codexDiagnostic(message.error, Object.values(input.model.headers))), {code:message.error.code}));
        else p.resolve(message.result);
        return;
      }
      if (message.id !== undefined) {
        if (input.request) {
          const controller = new AbortController(); interactions.set(message.id, controller);
          const parent = message.params?.threadId === threadId && message.params?.turnId === turnId && !terminal;
          const signal = AbortSignal.any([lifetime.signal, controller.signal, ...(parent ? [abort.signal] : [])]);
          try {
            const response = await input.request(message.method,message.params,signal);
            send({id:message.id,result:response});
          } catch (error) {
            const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
            const cancelled = signal.aborted || error instanceof Error && error.name === "AbortError" || code === "ASK_CANCELLED" || code === "ASK_ABORTED";
            // Only fixed, known SDK categories cross into the CLI; exception text may contain credentials.
            const detail = code === "NO_PROVIDER" ? "NO_PROVIDER：没有可应答的 DSH 原生问答客户端，请打开或重新连接当前会话客户端后重试。"
              : code === "CALLER_NOT_LIVE" ? "CALLER_NOT_LIVE：原 DSH 会话已失效，请在仍活动的会话重新发起审批。"
              : code === "DELEGATED_CALLER" ? "DELEGATED_CALLER：DSH 子代理不能直接申请人工审批，请交由父代理发起。"
              : "check the DSH client connection and user-question service before retrying.";
            if (error instanceof UnsupportedCodexRequest && message.method === "mcpServer/elicitation/request") {
              try { input.notification?.({ method: "warning", params: { threadId: message.params?.threadId ?? null, message: error.message } }); } catch {}
            }
            send({id:message.id,error:error instanceof UnsupportedCodexRequest
              ? {code:-32601,message:"Unsupported client interaction"}
              : cancelled
              ? {code:-32800,message:"Client interaction cancelled"}
              : {code:-32603,message:"Client interaction failed: " + detail}});
          }
          finally { interactions.delete(message.id); }
        } else send({id:message.id,error:{code:-32601,message:"Unsupported client interaction"}});
        return;
      }
      if (message.method === "skills/changed") skillCache.clear();
      if(message.method === "thread/settings/updated" && (!threadId || message.params?.threadId === threadId)) {
        threadSettings=message.params.threadSettings;
        currentEffort=threadSettings?.effort ?? threadSettings?.collaborationMode?.settings?.reasoning_effort ?? null;
      }
      const parentThread = !message.params?.threadId || message.params.threadId === threadId;
      if (parentThread && message.method === "thread/goal/updated") goalActive = message.params.goal?.status === "active";
      if (parentThread && message.method === "thread/goal/cleared") goalActive = false;
      if (parentThread && message.params?.turn?.id) {
        if (message.method === "turn/started") nativeTurns.add(message.params.turn.id);
        if (message.method === "turn/completed") nativeTurns.delete(message.params.turn.id);
      }
      if (!parentThread && message.method === "turn/started" && message.params.turn?.id) childTurns.set(message.params.threadId, message.params.turn.id);
      if (!parentThread && message.method === "turn/completed" && childTurns.get(message.params.threadId) === message.params.turn?.id) childTurns.delete(message.params.threadId);
      if (message.method === "turn/started" && parentThread) {
        // Inline review can announce its internal reviewer with a different turn id.
        // The review/start acknowledgement identifies the parent completion and cancellation.
        if (input.command?.name !== "review") turnId = message.params?.turn?.id ?? turnId;
        if (turnId && input.notification) observers.set(turnId,input.notification);
        interrupt();
      }
      if (message.method === "turn/started" && !parentThread && !terminal && input.notification && typeof message.params?.turn?.id === "string") observers.set(message.params.turn.id, input.notification);
      if (parentThread && reviewStart && message.method === "turn/completed") {
        const receipt = await reviewStart;
        if (message.params.turn?.id !== receipt.turn?.id) return;
        turnId = receipt.turn.id;
      }
      const notificationTurn = message.params?.turnId ?? message.params?.turn?.id;
      const observer = observers.get(notificationTurn) ??
        (notificationTurn && (parentThread ? turnId && notificationTurn !== turnId :
          childTurns.has(message.params?.threadId) && notificationTurn !== childTurns.get(message.params.threadId))
          ? undefined : input.notification);
      if (message.method === "turn/completed" && notificationTurn) retireObserver(notificationTurn);
      if (message.method === "error" && message.params?.willRetry) {
        const eventThread = message.params?.threadId ?? threadId;
        const eventTurn = message.params?.turnId ?? (parentThread ? turnId : childTurns.get(eventThread));
        const limitKey = eventThread ? eventThread + ":" + (eventTurn ?? "") : "";
        const limit = limitKey ? (rateLimits.get(limitKey) ?? rateLimits.get(eventThread + ":")) : undefined;
        const waitSeconds = limit ? Math.max(limit.retryAfterSeconds ?? 0, limit.waitedSeconds) : 0;
        if (limit && waitSeconds > maxRateLimitWaitSeconds) {
          const stageLabel = limit.stage === "compact" ? "压缩上下文" : "请求模型";
          const reason = `${stageLabel}触发限流（HTTP 429，需等待 ${formatCodexWaitSeconds(waitSeconds)}），已结束本轮等待，请切换模型或稍后重试`;
          if (parentThread) {
            if (!rateLimitError && !cancelling && !terminal) {
              rateLimitError = reason;
              if (eventThread && eventTurn) void request("turn/interrupt", { threadId: eventThread, turnId: eventTurn }).catch(() => {});
              rateLimitTimer = setTimeout(() => { void finish({ state: "failed", error: rateLimitError }).then(stop, stop); }, 2000);
            }
            return;
          }
          if (eventThread && eventTurn && !rateLimitInterrupted.has(limitKey)) {
            rateLimitInterrupted.add(limitKey);
            if (rateLimitInterrupted.size > 32) rateLimitInterrupted.delete(rateLimitInterrupted.values().next().value!);
            void request("turn/interrupt", { threadId: eventThread, turnId: eventTurn }).catch(() => {});
            try { observer?.({ method: "error", params: { threadId: eventThread, turnId: eventTurn, willRetry: false, error: { message: reason } } }); } catch {}
          }
          return;
        }
      }
      // Resume/start may publish the previous thread sample before a new turn exists.
      if (message.method !== "thread/tokenUsage/updated" || (parentThread
        ? submitted && !terminal && !!turnId && (!message.params?.turnId || message.params.turnId === turnId)
        : observers.has(message.params?.turnId))) {
        try {
          terminals.accept(message);
          const collab = message.params?.item;
          if (owner && observer && message.method === "item/completed" && collab?.type === "collabAgentToolCall" && collab.tool === "spawnAgent") {
            for (const id of collab.receiverThreadIds ?? []) {
              void request("thread/read", { threadId: id, includeTurns: false }).then(({ thread }) => {
                if (!closed && thread?.agentNickname) observer({ method: "amr/child-name", params: { threadId: id, name: thread.agentNickname } });
              }).catch(() => {});
            }
          }
          const params = message.params;
          const completedRateLimit = parentThread && rateLimitError && message.method === "turn/completed" && params?.turn;
          observer?.(message.method === "error" ? { ...message, params: { ...params, error: codexDiagnosticValue(params.error, Object.values(input.model.headers)) } }
            : completedRateLimit ? { ...message, params: { ...params, turn: { ...params.turn, status: "failed", error: { message: rateLimitError } } } }
            : message.method === "turn/completed" && params.turn?.error ? { ...message, params: { ...params, turn: { ...params.turn, error: codexDiagnosticValue(params.turn.error, Object.values(input.model.headers)) } } } : message);
        } catch {} // Presentation subscribers cannot stop the native harness.
      }
      if (message.method === "serverRequest/resolved") interactions.get(message.params?.requestId)?.abort();
      if (terminal || !parentThread || message.params?.turnId && turnId && message.params.turnId !== turnId) return;
      if (input.command?.name === "review" && message.method === "item/completed" && message.params?.item?.type === "exitedReviewMode")
        result = message.params.item.review || result;
      if (message.method === "item/completed" && message.params?.item?.type === "agentMessage") {
        if (message.params.item.phase !== "commentary" && message.params.item.delivery !== "async") result = message.params.item.text || undefined;
        try { input.message(message.params.item.text ?? ""); } catch {}
      }
      if (message.method === "item/agentMessage/delta" && typeof message.params?.delta === "string") { try { input.delta?.(message.params.delta); } catch {} }
      if (message.method === "turn/completed") {
        const status = message.params?.turn?.status;
        if (turnId && message.params?.turn?.id && message.params.turn.id !== turnId) return;
        if (rateLimitError && !cancelling) {
          await finish({ state: "failed", result, error: rateLimitError }, { ...message.params?.turn, status: "failed" });
          return;
        }
        if (input.command?.name === "compact" && status === "completed") result = "Codex 已压缩当前线程的上下文。";
        await finish({state: status === "completed" && !cancelling ? "done" : "failed",result,
          ...(status === "completed" && !cancelling ? {} : {error: status === "interrupted" || cancelling ? "Codex CLI 任务已中断" : codexDiagnostic(message.params?.turn?.error ?? "Codex CLI 本轮执行失败，请核对模型连接与工具回执", Object.values(input.model.headers))})}, message.params.turn);
      }
    };
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      if (buffer.length > 64 * 1024 * 1024) { void finish({state:submitted?"unknown":"failed",error:"Codex CLI 事件超过读取额度"}).catch(() => {}); return; }
      let end: number;
      while ((end=buffer.indexOf("\n")) >= 0) {
        const line=buffer.slice(0,end); buffer=buffer.slice(end+1);
        if (!line.trim()) continue;
        try { void handle(JSON.parse(line)).catch(() => finish({state:submitted?"unknown":"failed",error:"Codex CLI 工具或事件协议失败"})).catch(() => {}); }
        catch { void finish({state:submitted?"unknown":"failed",error:"Codex CLI 返回无效事件"}).catch(() => {}); }
      }
    });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => { stderr = (stderr + chunk).slice(-8192); });
    child.stdin.on("error", () => { if (!terminal) void finish({state:submitted?"unknown":"failed",error:"Codex CLI 输入连接已断开，执行结果待核对"}).catch(() => {}); });
    child.on("error", () => { void finish({state:"failed",error:"Codex CLI 进程启动失败"}).catch(() => {}); });
    child.on("exit", () => {
      if (!terminal) void finish({state:submitted?"unknown":"failed",result,error:codexDiagnostic("Codex CLI 已退出，尚未取得本轮完成回执，请核对执行记录" + (stderr ? "\n" + stderr : ""), Object.values(input.model.headers))}).catch(() => {});
      stop();
    });
    const begin = async (next: CodexHarnessInput, turnShell = runtime): Promise<CodexRun> => {
      if (finishing) await finishing;
      if (closed || disposing) throw Error("Codex CLI 会话已关闭");
      if (!terminal) throw Error("Codex CLI 上一轮尚未结束");
      next.signal?.throwIfAborted();
      if (key) this.idleClients.forget(key);
      input = next; abort = new AbortController();
      clearTimeout(rateLimitTimer); rateLimitTimer=undefined; rateLimitError=undefined;
      reviewStart=undefined; terminal=false; submitted=false; cancelling=false; result=undefined; turnId=""; finishing=undefined;
      interruptSent=false;
      settled = new Promise<void>(resolve => { resolveSettled = resolve; });
      relay.updateModel(input.model, threadId, input.memory);
      input.signal?.addEventListener("abort",cancel,{once:true});
      try {
        if (input.threadReady) {
          await input.threadReady(threadId, defaultEffort);
          recoverable = true;
        }
        if (next === initial && initial.thread && input.notification && !abort.signal.aborted) {
          // Reconcile persisted goals on resume/fork before the new turn can change them.
          try {
            const snapshot = await request("thread/goal/get", { threadId }, 2000);
            if (snapshot && Object.hasOwn(snapshot, "goal")) {
              goalActive = snapshot.goal?.status === "active";
              input.notification({ method: "amr/goal-snapshot", params: { threadId, goal: snapshot.goal } });
            }
          } catch { /* A missing goal snapshot or display subscriber cannot block native work. */ }
        }
        abort.signal.throwIfAborted();
        input.signal?.throwIfAborted();
        if(input.model.effort === undefined && currentEffort !== defaultEffort) {
          const mode = threadSettings?.collaborationMode ? structuredClone(threadSettings.collaborationMode) : undefined;
          if (mode?.settings) mode.settings.reasoning_effort = defaultEffort;
          await request("thread/settings/update", {
            threadId,
            effort: defaultEffort ?? null,
            ...(mode ? { collaborationMode: mode } : {}),
          });
        }
        abort.signal.throwIfAborted();
        input.signal?.throwIfAborted();
        currentEffort=input.model.effort ?? defaultEffort;
        try {
          input.notification?.({ method: "amr/runtime", params: {
            threadId, cli: launch.executable, pluginVersion: packageInfo.version, model: input.model.model,
            effort: currentEffort, policy: codexTurnPolicy(input.policy, input.cwd), shell: turnShell?.shell ?? null,
            ...(userAgent !== undefined ? { userAgent } : {}),
            ...(input.model.contextWindow !== undefined ? { contextWindow: input.model.contextWindow } : {}),
            ...(turnShell?.shell ? { pythonUtf8: true } : {}),
            ...(turnShell?.warning ? { shellWarning: turnShell.warning } : {}),
          } });
        } catch {}
        const settings = { threadId, cwd: input.cwd, model: input.model.model,
          ...codexTurnPolicy(input.policy, input.cwd), ...(input.model.effort ? { effort: input.model.effort } : {}) };
        // Review and compact accept a thread id, but no per-turn permission or model overrides.
        if (input.command) await request("thread/settings/update", settings);
        abort.signal.throwIfAborted();
        submitted = true;
        if (input.command && (input.command.name === "mcp" || input.command.name === "skills" || input.command.name === "diff-remote")) {
          if (input.command.name === "skills" && input.command.reload) skillCache.clear();
          const directTurnId = "direct-" + randomUUID();
          const messageId = "msg-" + directTurnId;
          try { input.notification?.({ method: "turn/started", params: { threadId, turn: { id: directTurnId, status: "inProgress", items: [] } } }); } catch {}
          const directOutcome = await executeCodexDirectCommand(input.command, { request, threadId, cwd: input.cwd });
          if (directOutcome.diff) {
            try { input.notification?.({ method: "turn/diff/updated", params: { threadId, turnId: directTurnId, diff: directOutcome.diff } }); } catch {}
          }
          const messageItem = { id: messageId, type: "agentMessage", phase: "final_answer", text: directOutcome.report };
          try {
            input.notification?.({ method: "item/started", params: { threadId, turnId: directTurnId, item: { ...messageItem, text: "" } } });
            input.notification?.({ method: "item/completed", params: { threadId, turnId: directTurnId, item: messageItem } });
            input.message(directOutcome.report);
            input.notification?.({ method: "turn/completed", params: { threadId, turn: { id: directTurnId, status: "completed", items: [] } } });
          } catch {}
          result = directOutcome.report;
          await finish({ state: "done", result: directOutcome.report });
        } else if (input.command?.name === "compact") {
          await request("thread/compact/start", { threadId } satisfies ThreadCompactStartParams);
        } else if (input.command?.name === "review") {
          reviewStart = request("review/start", { threadId, target: input.command.target, delivery: "inline" } satisfies ReviewStartParams);
          turnId = (await reviewStart).turn.id;
        } else {
          const rawItems = [...(input.orderedInputs ?? textAndImages(input.prompt, input.images)), ...(input.nativeInputs ?? [])];
          const items = await resolveSlashSkills(input.cwd, rawItems);
          const started = await request("turn/start", { ...settings, input: items });
          turnId = started.turn?.id ?? turnId;
        }
        if (input.notification && turnId && !terminal) observers.set(turnId,input.notification);
        if (input.signal?.aborted) cancel();
        interrupt();
        const owner=input;
        return Object.assign(()=>{if(input===owner)cancel();},{threadId,settled,steer:async(prompt:string,images:WorkerImage[]=[],orderedInputs?:Record<string, unknown>[])=>{
          if(input!==owner || terminal || !turnId || cancelling)throw Object.assign(Error("Codex CLI 本轮已结束，追加输入保留在 DSH 队列"),{code:"CODEX_TURN_ENDED"});
          const steerItems = await resolveSlashSkills(input.cwd, orderedInputs ?? textAndImages(prompt, images));
          await request("turn/steer",{threadId,expectedTurnId:turnId,input: steerItems});
        }});
      } catch(error) {
        await finish({state:submitted?"unknown":"failed",error:submitted?"Codex CLI 请求已发出，执行结果待核对":cancelling?"Codex CLI 任务已在提交前停止":"Codex CLI 启动请求未完成，请检查 CLI 版本与 DSH 模型配置"});
        throw error;
      }
    };
    initial.signal?.addEventListener("abort", stop, {once:true});
    try {
      initial.signal?.throwIfAborted();
      const initialized = await request("initialize",initializeParams);
      if (typeof initialized?.userAgent === "string") userAgent = initialized.userAgent.slice(0, 256);
      initial.signal?.throwIfAborted();
      send({method:"initialized",params:{}});
      const method=initial.thread ? initial.thread.fork?"thread/fork":"thread/resume" : "thread/start";
      // Thread start, resume and fork wait for the project MCP startup budget (120 s).
      const created=await request(method,{
        model:initial.model.model,cwd:initial.cwd,
        ...codexThreadPolicy(initial.policy),
        modelProvider:"amr_dsh",
        ...(catalog.baseInstructions ? { baseInstructions: catalog.baseInstructions } : {}),
        ...(initial.thread?{threadId:initial.thread.id,excludeTurns:true,...(initial.thread.fork && initial.thread.lastTurnId ? {lastTurnId:initial.thread.lastTurnId} : {})}:{}),
      }, 150_000);
      initial.signal?.removeEventListener("abort", stop);
      initial.signal?.throwIfAborted();
      threadId=created.thread.id;
      if (rosters && owner) rosters.set(owner, terminals);
      defaultEffort=initial.thread?.defaultEffort !== undefined ? initial.thread.defaultEffort : created.reasoningEffort ?? null;
      currentEffort=created.reasoningEffort ?? null;
      terminal=true;
      if (key) this.clients.set(key, {
        begin, dispose, fingerprint, shell: runtime,
        contextWindow, supportsModel: catalog.supports,
        hasBackgroundWork: () => childTurns.size > 0 || terminals.watching || interactions.size > 0, idle: () => terminal && !disposing,
        archive: () => setThreadArchived(request, threadId, true),
        thread: () => ({ id: threadId, defaultEffort, lastTurnId: lastNativeTurnId || turnId || undefined }),
      });
      return await begin(initial);
    } catch(error) {
      initial.signal?.removeEventListener("abort", stop);
      if(!finishing)await finish({state:submitted?"unknown":"failed",error:submitted?"Codex CLI 请求已发出，执行结果待核对":"Codex CLI 启动请求未完成，请检查 CLI 版本与 DSH 模型配置"});
      stop();
      if (initial.thread?.fork && error instanceof Error && /session .* is archived/i.test(error.message))
        throw Error("分叉的来源对话已归档，请先在 DSH 恢复来源对话，再继续此分支");
      throw error;
    }
  }
}

/** EOF lets the official npm launcher reap the native process and its resources. */
function stopCodexProcess(child: ChildProcessWithoutNullStreams) {
  child.stdin.end();
  let forceTimer: ReturnType<typeof setTimeout> | undefined;
  const alive = () => child.exitCode === null && child.signalCode === null && child.pid !== undefined;
  const timer = setTimeout(() => {
    if (!alive()) return;
    if (process.platform === "win32") {
      // Windows kill() terminates the launcher without running its signal handlers.
      // Target only this still-live, owned PID tree; never kill by executable name.
      execFile(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe"),
        ["/PID", String(child.pid), "/T", "/F"], {windowsHide:true,timeout:3000}, () => {
          if (alive()) child.kill("SIGKILL");
        });
    } else {
      child.kill("SIGTERM");
      forceTimer = setTimeout(() => { if (alive()) child.kill("SIGKILL"); }, 1000);
      forceTimer.unref();
    }
  }, 1000);
  timer.unref();
  child.once("exit", () => { clearTimeout(timer); clearTimeout(forceTimer); });
}

// JSON strings are valid TOML basic strings; objects need TOML inline-table syntax.
function toml(value: unknown): string {
  if (value && typeof value === "object" && !Array.isArray(value))
    return (
      "{" +
      Object.entries(value)
        .map(([k, v]) => JSON.stringify(k) + "=" + toml(v))
        .join(",") +
      "}"
    );
  if (Array.isArray(value)) return "[" + value.map(toml).join(",") + "]";
  return JSON.stringify(value);
}
