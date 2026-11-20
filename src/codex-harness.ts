import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { codexLaunch, findCodex } from "./host-platform.js";
import type { CodexModel } from "./dsh-codex-model.js";
import { codexDiagnostic, codexDiagnosticValue } from "./codex-diagnostics.js";
import { codexRelay } from "./codex-relay.js";
import { codexThreadPolicy, codexTurnPolicy, type CodexPolicy } from "./codex-policy.js";
import type { Host, WorkerImage } from "./types.js";
import { CodexRuntime, powershellEnvironment } from "./codex-runtime.js";
import packageInfo from "../package.json" with { type: "json" };

export type CodexNotification = { method: string; params?: any };
export type CodexRun = (() => void) & {
  steer(prompt: string, images?: WorkerImage[], nativeInputs?: Record<string, unknown>[]): Promise<void>;
  threadId: string;
  settled: Promise<void>;
};
function textAndImages(prompt: string, images: WorkerImage[]) {
  return [
    {type: "text", text: prompt, text_elements: []},
    ...images.map(image => ({type: "image", url: `data:${image.mime};base64,${Buffer.from(image.bytes).toString("base64")}`})),
  ];
}
type Outcome = Awaited<ReturnType<Host["observe"]>>;
type Pending = {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export async function codexExecutable(managedRoot?: string) {
  return findCodex({ managedRoot });
}

export interface CodexHarnessInput {
  id: string;
  sessionId?: string;
  dshSessionId?: string;
  root: string;
  cwd: string;
  model: CodexModel;
  prompt: string;
  images: WorkerImage[];
  nativeInputs?: Record<string, unknown>[];
  orderedInputs?: Record<string, unknown>[];
  message(text: string): void;
  finished(outcome: Outcome): Promise<void>;
  delta?: (text: string) => void;
  signal?: AbortSignal;
  notification?: (event: CodexNotification) => void;
  request?: (method: string, params: any, signal: AbortSignal) => Promise<unknown>;
  thread?: { id: string; fork?: boolean; lastTurnId?: string; defaultEffort?: string | null };
  threadReady?: (id: string, defaultEffort: string | null) => Promise<void>;
  policy?: CodexPolicy;
}

/** A persistent, unmodified app-server per DSH conversation; Codex owns its live harness. */
export class CodexHarness {
  private clients = new Map<string, { begin(input: CodexHarnessInput): Promise<CodexRun>; dispose(): void; fingerprint: string; idle(): boolean; thread(): NonNullable<CodexHarnessInput["thread"]> }>();
  private disposers = new Set<() => void>();
  constructor(private options: { home?: string; runtime?: CodexRuntime } = {}) {}
  dispose() { for (const dispose of this.disposers) dispose(); }
  release(sessionId: string) {
    const client=this.clients.get(sessionId);
    this.clients.delete(sessionId);
    client?.dispose();
  }

  async start(initial: CodexHarnessInput): Promise<CodexRun> {
    initial.signal?.throwIfAborted();
    if (!/^[\w-]+$/.test(initial.id)) throw Error("Codex CLI 任务标识无效");
    const key = initial.sessionId;
    const runtime = await this.options.runtime?.launch();
    const launch = await (this.options.runtime?.cliLaunch() ?? codexLaunch({ managedRoot: initial.root }));
    const fingerprint = JSON.stringify([launch.executable, runtime?.fingerprint]);
    const cached = key && this.clients.get(key);
    if (cached && cached.fingerprint === fingerprint) return cached.begin(initial);
    if (cached) {
      if (!cached.idle()) throw Error("Codex CLI 上一轮尚未结束，运行环境设置将在下一轮生效");
      initial = { ...initial, thread: initial.thread ?? cached.thread() };
      cached.dispose();
    }
    const childTurns = new Map<string, string>();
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
    });
    const config: Record<string, unknown> = {
      model_provider: "amr_dsh", model: initial.model.model,
      "model_providers.amr_dsh": {
        name: "DSH Responses", base_url: relay.url, wire_api: "responses",
        env_key: "AMR_CODEX_RELAY_TOKEN", requires_openai_auth: false,
        supports_websockets: false,
      },
      ...(initial.model.contextWindow ? { model_context_window: initial.model.contextWindow } : {}),
    };
    const env: NodeJS.ProcessEnv = { ...(runtime?.shell ? powershellEnvironment(launch.env, runtime.shell.path) : launch.env), AMR_CODEX_RELAY_TOKEN: relay.token };
    if (this.options.home) env.CODEX_HOME = this.options.home;
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(launch.command, [...launch.args, "app-server", "--listen", "stdio://", ...Object.entries(config).flatMap(([k,v]) => ["-c", k + "=" + toml(v)])], {
        cwd: initial.cwd, env, stdio: "pipe", windowsHide: true,
      });
    } catch { relay.close(); throw Error("Codex CLI 启动失败"); }
    let input = initial, abort = new AbortController();
    let terminal = false, submitted = false, closed = false, disposing = false;
    let nextId = 1, buffer = "", threadId = "", turnId = "";
    let cancelling = false, interruptSent = false, result: string | undefined;
    let threadSettings: any, defaultEffort: string | null = null, currentEffort: string | null = null;
    let userAgent: string | undefined;
    let finishing: Promise<void> | undefined;
    let resolveSettled = () => {};
    let settled = new Promise<void>(resolve => { resolveSettled = resolve; });
    let cancelTimer: ReturnType<typeof setTimeout> | undefined;
    let disposeTimer: ReturnType<typeof setTimeout> | undefined;
    const pending = new Map<number, Pending>();
    const interactions = new Map<string | number, AbortController>();
    const observers = new Map<string, NonNullable<CodexHarnessInput["notification"]>>();
    const send = (value: unknown) => { if (!closed) child.stdin.write(JSON.stringify(value) + "\n"); };
    const request = (method: string, params: unknown, timeoutMs = 30_000) => new Promise<any>((resolve, reject) => {
      if (closed) { reject(Error("Codex CLI 已退出")); return; }
      const id = nextId++;
      const timer = setTimeout(() => { pending.delete(id); reject(Error(`Codex CLI ${method} 接口响应超时`)); }, timeoutMs);
      pending.set(id, {resolve, reject, timer});
      send({id, method, params});
    });
    const stop = () => {
      if (closed) return;
      closed = true;
      clearTimeout(cancelTimer); clearTimeout(disposeTimer);
      lifetime.abort(); abort.abort(); relay.close();
      for (const p of pending.values()) { clearTimeout(p.timer); p.reject(Error("Codex CLI 已退出")); }
      pending.clear();
      for (const controller of interactions.values()) controller.abort();
      interactions.clear();
      input.signal?.removeEventListener("abort", cancel);
      stopCodexProcess(child);
      if (key && this.clients.get(key)?.dispose === dispose) this.clients.delete(key);
      this.disposers.delete(dispose);
    };
    const finish = (outcome: Outcome): Promise<void> => {
      if (finishing) return finishing;
      terminal = true;
      clearTimeout(cancelTimer);
      input.signal?.removeEventListener("abort", cancel);
      abort.abort();
      const completing = input;
      finishing = (async () => {
        try { await completing.finished(outcome); }
        finally { resolveSettled(); if (!key || disposing || outcome.state === "unknown" || closed) stop(); }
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
            send({id:message.id,error:cancelled
              ? {code:-32800,message:"Client interaction cancelled"}
              : {code:-32603,message:"Client interaction failed: " + detail}});
          }
          finally { interactions.delete(message.id); }
        } else send({id:message.id,error:{code:-32601,message:"Unsupported client interaction"}});
        return;
      }
      if(message.method === "thread/settings/updated" && (!threadId || message.params?.threadId === threadId)) {
        threadSettings=message.params.threadSettings;
        currentEffort=threadSettings?.effort ?? threadSettings?.collaborationMode?.settings?.reasoning_effort ?? null;
      }
      const parentThread = !message.params?.threadId || message.params.threadId === threadId;
      if (!parentThread && message.method === "turn/started" && message.params.turn?.id) childTurns.set(message.params.threadId, message.params.turn.id);
      if (!parentThread && message.method === "turn/completed" && childTurns.get(message.params.threadId) === message.params.turn?.id) childTurns.delete(message.params.threadId);
      if (message.method === "turn/started" && parentThread) {
        turnId = message.params?.turn?.id ?? turnId;
        if (input.notification) observers.set(turnId,input.notification);
        interrupt();
      }
      if (message.method === "turn/started" && !parentThread && !terminal && input.notification && typeof message.params?.turn?.id === "string") observers.set(message.params.turn.id, input.notification);
      const observer = observers.get(message.params?.turnId ?? message.params?.turn?.id) ?? input.notification;
      // Resume/start may publish the previous thread sample before a new turn exists.
      if (message.method !== "thread/tokenUsage/updated" || (parentThread
        ? submitted && !terminal && !!turnId && (!message.params?.turnId || message.params.turnId === turnId)
        : observers.has(message.params?.turnId))) {
        try {
          const params = message.params;
          observer?.(message.method === "error" ? { ...message, params: { ...params, error: codexDiagnosticValue(params.error, Object.values(input.model.headers)) } }
            : message.method === "turn/completed" && params.turn?.error ? { ...message, params: { ...params, turn: { ...params.turn, error: codexDiagnosticValue(params.turn.error, Object.values(input.model.headers)) } } } : message);
        } catch {} // Presentation subscribers cannot stop the native harness.
      }
      if (message.method === "serverRequest/resolved") interactions.get(message.params?.requestId)?.abort();
      if (terminal || !parentThread || message.params?.turnId && turnId && message.params.turnId !== turnId) return;
      if (message.method === "item/completed" && message.params?.item?.type === "agentMessage") {
        if (message.params.item.phase !== "commentary") result = message.params.item.text || undefined;
        try { input.message(message.params.item.text ?? ""); } catch {}
      }
      if (message.method === "item/agentMessage/delta" && typeof message.params?.delta === "string") { try { input.delta?.(message.params.delta); } catch {} }
      if (message.method === "turn/completed") {
        const status = message.params?.turn?.status;
        if (turnId && message.params?.turn?.id && message.params.turn.id !== turnId) return;
        await finish({state: status === "completed" && !cancelling ? "done" : "failed",result,
          ...(status === "completed" && !cancelling ? {} : {error: status === "interrupted" || cancelling ? "Codex CLI 任务已中断" : codexDiagnostic(message.params?.turn?.error ?? "Codex CLI 本轮执行失败，请核对模型连接与工具回执", Object.values(input.model.headers))})});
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
    const begin = async (next: CodexHarnessInput): Promise<CodexRun> => {
      if (finishing) await finishing;
      if (closed || disposing) throw Error("Codex CLI 会话已关闭");
      if (!terminal) throw Error("Codex CLI 上一轮尚未结束");
      next.signal?.throwIfAborted();
      // 0.147 cannot hot-update a loaded thread's context window. Preserve its live
      // harness rather than restart it or send a smaller model an oversized history.
      if(next.model.contextWindow !== initial.model.contextWindow) throw Error("当前 Codex 会话无法热切换上下文容量，请新建对话后使用所选模型；原生线程与终端已保留");
      input = next; abort = new AbortController();
      terminal=false; submitted=false; cancelling=false; interruptSent=false; result=undefined; turnId=""; finishing=undefined;
      settled = new Promise<void>(resolve => { resolveSettled = resolve; });
      relay.updateModel(input.model, threadId);
      input.signal?.addEventListener("abort",cancel,{once:true});
      try {
        await input.threadReady?.(threadId,defaultEffort);
        abort.signal.throwIfAborted();
        input.signal?.throwIfAborted();
        if(input.model.effort === undefined && currentEffort !== defaultEffort) {
          if(!threadSettings?.collaborationMode) throw Error("当前 Codex CLI 未提供默认思考等级恢复接口，请新建对话");
          const mode=structuredClone(threadSettings.collaborationMode);
          mode.settings.reasoning_effort=defaultEffort;
          await request("thread/settings/update",{threadId,collaborationMode:mode});
        }
        abort.signal.throwIfAborted();
        input.signal?.throwIfAborted();
        currentEffort=input.model.effort ?? defaultEffort;
        try { input.notification?.({ method: "amr/runtime", params: { threadId, cli: launch.executable, userAgent, pluginVersion: packageInfo.version, model: input.model.model, effort: currentEffort, contextWindow: input.model.contextWindow, policy: codexTurnPolicy(input.policy, input.cwd), shell: runtime?.shell ?? null, pythonUtf8: runtime?.shell ? true : undefined } }); } catch {}
        submitted=true;
        const started = await request("turn/start", {
          threadId, cwd:input.cwd, model:input.model.model,
          ...codexTurnPolicy(input.policy, input.cwd),
          ...(input.model.effort ? {effort:input.model.effort} : {}),
          input: [...(input.orderedInputs ?? textAndImages(input.prompt, input.images)), ...(input.nativeInputs ?? [])],
        });
        turnId=started.turn?.id ?? turnId;
        if (input.notification && turnId) observers.set(turnId,input.notification);
        if (input.signal?.aborted) cancel();
        interrupt();
        const owner=input;
        return Object.assign(()=>{if(input===owner)cancel();},{threadId,settled,steer:async(prompt:string,images:WorkerImage[]=[],nativeInputs?:Record<string, unknown>[])=>{
          if(input!==owner || terminal || !turnId || cancelling)throw Object.assign(Error("Codex CLI 本轮已结束，追加输入保留在 DSH 队列"),{code:"CODEX_TURN_ENDED"});
          await request("turn/steer",{threadId,expectedTurnId:turnId,input: nativeInputs ?? textAndImages(prompt, images)});
        }});
      } catch(error) {
        await finish({state:submitted?"unknown":"failed",error:submitted?"Codex CLI 请求已发出，执行结果待核对":cancelling?"Codex CLI 任务已在提交前停止":"Codex CLI 启动请求未完成，请检查 CLI 版本与 DSH 模型配置"});
        throw error;
      }
    };
    initial.signal?.addEventListener("abort", stop, {once:true});
    try {
      initial.signal?.throwIfAborted();
      const initialized = await request("initialize",{clientInfo:{name:"amr_test_work",title:"AMR Test Work",version:packageInfo.version},capabilities:{experimentalApi:true}});
      if (typeof initialized?.userAgent === "string") userAgent = initialized.userAgent.slice(0, 256);
      initial.signal?.throwIfAborted();
      send({method:"initialized",params:{}});
      const method=initial.thread ? initial.thread.fork?"thread/fork":"thread/resume" : "thread/start";
      // Thread start, resume and fork wait for the project MCP startup budget (120 s).
      const created=await request(method,{
        model:initial.model.model,cwd:initial.cwd,
        ...codexThreadPolicy(initial.policy),
        modelProvider:"amr_dsh",
        ...(initial.thread?{threadId:initial.thread.id,excludeTurns:true,...(initial.thread.fork && initial.thread.lastTurnId ? {lastTurnId:initial.thread.lastTurnId} : {})}:{}),
      }, 150_000);
      initial.signal?.removeEventListener("abort", stop);
      initial.signal?.throwIfAborted();
      threadId=created.thread.id;
      defaultEffort=initial.thread?.defaultEffort !== undefined ? initial.thread.defaultEffort : created.reasoningEffort ?? null;
      currentEffort=created.reasoningEffort ?? null;
      terminal=true;
      if(key)this.clients.set(key,{begin,dispose,fingerprint,idle:()=>terminal && !disposing,thread:()=>({id:threadId,defaultEffort,lastTurnId:turnId || undefined})});
      return await begin(initial);
    } catch(error) {
      initial.signal?.removeEventListener("abort", stop);
      if(!finishing)await finish({state:submitted?"unknown":"failed",error:submitted?"Codex CLI 请求已发出，执行结果待核对":"Codex CLI 启动请求未完成，请检查 CLI 版本与 DSH 模型配置"});
      stop();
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
