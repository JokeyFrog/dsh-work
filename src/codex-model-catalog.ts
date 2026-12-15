import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CodexModel, DshCatalogModel } from "./dsh-codex-model.js";
import { codexLaunch } from "./host-platform.js";

export interface CodexLaunchSpec {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  executable?: string;
}

export interface StockCodexBaseline {
  baseInstructions: string;
  supportsParallelToolCalls: boolean;
  isStub: boolean;
}

const standardReasoningLevels = [
  { effort: "none", description: "Disable reasoning" },
  { effort: "minimal", description: "Minimal reasoning" },
  { effort: "low", description: "Fast responses with lighter reasoning" },
  { effort: "medium", description: "Balances speed and reasoning depth for everyday tasks" },
  { effort: "high", description: "Greater reasoning depth for complex problems" },
  { effort: "xhigh", description: "Extra high reasoning depth for complex problems" },
  { effort: "max", description: "Maximum reasoning depth" },
  { effort: "ultra", description: "Ultra reasoning depth" },
];

const baselineMemoryCache = new Map<string, Promise<StockCodexBaseline>>();

export function codexContextWindow(model: DshCatalogModel) {
  // pi-ai defaults custom DSH models to one million tokens.
  const window = model.contextWindow ?? 1_000_000;
  if (!Number.isSafeInteger(window) || window <= 0) throw Error("DSH 模型的上下文窗口必须是正整数");
  return window;
}

function modelFields(model: DshCatalogModel) {
  const window = codexContextWindow(model);
  return {
    slug: model.model,
    display_name: model.name ?? model.model,
    context_window: window,
    max_context_window: window,
    input_modalities: model.inputModalities?.filter(v => v === "text" || v === "image"),
  };
}

function isGeneratedEnvelopeBlock(text: string): boolean {
  const trimmed = text.trimStart();
  return (
    trimmed.startsWith("<skills_instructions>") ||
    trimmed.startsWith("<permissions instructions>") ||
    trimmed.startsWith("<collaboration_mode>") ||
    trimmed.startsWith("<environment_context>") ||
    trimmed.startsWith("<multi_agent_")
  );
}

function extractStockInstructions(body: any): string {
  if (typeof body?.instructions === "string" && body.instructions.trim()) {
    return body.instructions;
  }
  if (!Array.isArray(body?.input)) return "";
  for (const item of body.input) {
    if (item?.role !== "developer" && item?.role !== "system") continue;
    for (const block of item?.content ?? []) {
      if (typeof block?.text === "string" && block.text.trim() && !isGeneratedEnvelopeBlock(block.text)) {
        return block.text;
      }
    }
  }
  return "";
}

function terminateProbeProcess(child: ChildProcessWithoutNullStreams): Promise<void> {
  return new Promise(resolve => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(killTimer);
      resolve();
    };
    child.once("close", done);
    try { child.stdin.end(); } catch {}
    const killTimer = setTimeout(() => {
      if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return;
      if (process.platform === "win32") {
        execFile(
          join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe"),
          ["/PID", String(child.pid), "/T", "/F"],
          { windowsHide: true, timeout: 2000 },
          () => {
            if (child.exitCode === null && child.signalCode === null) {
              try { child.kill("SIGKILL"); } catch {}
            }
          },
        );
      } else {
        try { child.kill("SIGKILL"); } catch {}
      }
    }, 250);
    killTimer.unref();
  });
}

async function runIsolatedStockProbe(launch: CodexLaunchSpec): Promise<StockCodexBaseline> {
  let resolveCaptured!: (value: StockCodexBaseline) => void;
  const captured = new Promise<StockCodexBaseline>(resolve => { resolveCaptured = resolve; });
  let capturedDone = false;

  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      if (total < 4 * 1024 * 1024) {
        chunks.push(chunk);
        total += chunk.length;
      }
    });
    req.on("end", () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        const baseInstructions = extractStockInstructions(body);
        const supportsParallelToolCalls = typeof body?.parallel_tool_calls === "boolean" ? body.parallel_tool_calls : true;
        if (baseInstructions && !capturedDone) {
          capturedDone = true;
          resolveCaptured({ baseInstructions, supportsParallelToolCalls, isStub: false });
        }
      } catch {
        // Ignore malformed payloads from mock probes.
      } finally {
        res.destroy();
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = (server.address() as AddressInfo).port;
  const probeHome = await mkdtemp(join(tmpdir(), "dsh-codex-stock-home-"));
  const probeCwd = await mkdtemp(join(tmpdir(), "dsh-codex-stock-cwd-"));
  const providerToml =
    `{name="StockProbe",base_url="http://127.0.0.1:${port}/v1",wire_api="responses",` +
    `env_key="AMR_CODEX_STOCK_PROBE_TOKEN",requires_openai_auth=false,supports_websockets=false}`;

  const child = spawn(
    launch.command,
    [
      ...launch.args,
      "app-server",
      "--listen",
      "stdio://",
      "-c",
      `model_provider="amr_dsh"`,
      "-c",
      `model="__codex_stock_baseline__"`,
      "-c",
      `model_providers.amr_dsh=${providerToml}`,
    ],
    {
      cwd: probeCwd,
      env: { ...launch.env, CODEX_HOME: probeHome, AMR_CODEX_STOCK_PROBE_TOKEN: "probe" },
      stdio: "pipe",
      windowsHide: true,
    },
  );

  const pending = new Map<number, { resolve: (value: any) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  let nextId = 1;
  let buffer = "";
  let closed = false;

  const failPending = (reason: string) => {
    closed = true;
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(Error(reason));
    }
    pending.clear();
  };

  child.once("error", () => failPending("probe spawn error"));
  child.once("exit", () => failPending("probe exited"));
  child.stderr.resume();
  child.stdin.on("error", () => failPending("probe input closed"));
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined && !msg.method) {
          const entry = pending.get(msg.id);
          if (!entry) continue;
          pending.delete(msg.id);
          clearTimeout(entry.timer);
          if (msg.error) entry.reject(Error(msg.error.message ?? "probe rpc error"));
          else entry.resolve(msg.result);
        } else if (msg.id !== undefined && msg.method && !closed) {
          const payload =
            msg.method === "currentTime/read"
              ? { id: msg.id, result: { currentTimeAt: Math.floor(Date.now() / 1000) } }
              : { id: msg.id, error: { code: -32601, message: "Unsupported" } };
          child.stdin.write(JSON.stringify(payload) + "\n");
        }
      } catch {
        // Ignore non-JSON lines.
      }
    }
  });

  const rpc = (method: string, params: unknown, timeoutMs: number) =>
    new Promise<any>((resolve, reject) => {
      if (closed) {
        reject(Error("probe closed"));
        return;
      }
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(Error(`probe ${method} timeout`));
      }, timeoutMs);
      timer.unref();
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    });

  try {
    const initialized = await rpc(
      "initialize",
      { clientInfo: { name: "amr_stock_probe", title: "AMR Stock Probe", version: "1.0.0" }, capabilities: { experimentalApi: true } },
      10_000,
    ).catch(() => undefined);
    if (typeof initialized?.userAgent !== "string" || !initialized.userAgent.trim()) {
      return { baseInstructions: "", supportsParallelToolCalls: true, isStub: true };
    }
    if (!closed) child.stdin.write(JSON.stringify({ method: "initialized", params: {} }) + "\n");
    const created = await rpc(
      "thread/start",
      { model: "__codex_stock_baseline__", cwd: probeCwd, modelProvider: "amr_dsh", sandbox: "read-only", approvalPolicy: "never" },
      10_000,
    ).catch(() => undefined);
    const threadId = created?.thread?.id;
    if (typeof threadId !== "string" || !threadId) {
      return { baseInstructions: "", supportsParallelToolCalls: true, isStub: true };
    }
    const started = await rpc(
      "turn/start",
      {
        threadId,
        cwd: probeCwd,
        model: "__codex_stock_baseline__",
        approvalPolicy: "never",
        sandboxPolicy: { type: "readOnly", networkAccess: false },
        input: [{ type: "text", text: "ping", text_elements: [] }],
      },
      10_000,
    ).catch(() => undefined);
    if (typeof started?.turn?.id !== "string" || !started.turn.id) {
      return { baseInstructions: "", supportsParallelToolCalls: true, isStub: true };
    }
    const timeout = new Promise<StockCodexBaseline>(resolve => {
      const timer = setTimeout(() => resolve({ baseInstructions: "", supportsParallelToolCalls: true, isStub: true }), 12_000);
      timer.unref();
    });
    return await Promise.race([captured, timeout]);
  } finally {
    failPending("probe cleanup");
    await terminateProbeProcess(child);
    server.closeAllConnections();
    server.close();
    await rm(probeHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(() => {});
    await rm(probeCwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(() => {});
  }
}

export async function probeStockCodexBaseline(options: { launch?: CodexLaunchSpec; cacheRoot?: string } = {}): Promise<StockCodexBaseline> {
  const launch = options.launch ?? (await codexLaunch({ managedRoot: options.cacheRoot }).catch(() => undefined));
  if (!launch) return { baseInstructions: "", supportsParallelToolCalls: true, isStub: true };

  const target = launch.executable ?? launch.command;
  let identity = target;
  try {
    const resolved = await realpath(target).catch(() => target);
    const info = await stat(resolved);
    const genuineCli = info.size >= 1_000_000 || /[/\\]@openai[/\\]codex[/\\]/i.test(resolved);
    if (!genuineCli) return { baseInstructions: "", supportsParallelToolCalls: true, isStub: true };
    identity = `${resolved}:${info.size}:${Math.trunc(info.mtimeMs)}`;
  } catch {
    return { baseInstructions: "", supportsParallelToolCalls: true, isStub: true };
  }

  const existing = baselineMemoryCache.get(identity);
  if (existing) return existing;

  const task = (async (): Promise<StockCodexBaseline> => {
    const cacheFile = options.cacheRoot ? join(options.cacheRoot, "codex-stock-baseline.json") : undefined;
    if (cacheFile) {
      try {
        const cached = JSON.parse(await readFile(cacheFile, "utf8"));
        if (
          cached?.key === identity &&
          typeof cached.baseInstructions === "string" &&
          cached.baseInstructions.length > 0
        ) {
          return {
            baseInstructions: cached.baseInstructions,
            supportsParallelToolCalls: cached.supportsParallelToolCalls !== false,
            isStub: false,
          };
        }
      } catch {
        // Re-probe when cache is absent or stale.
      }
    }

    const probed = await runIsolatedStockProbe(launch);
    if (!probed.isStub && probed.baseInstructions && cacheFile && options.cacheRoot) {
      try {
        await mkdir(options.cacheRoot, { recursive: true, mode: 0o700 });
        const temp = `${cacheFile}.${randomUUID()}.tmp`;
        await writeFile(
          temp,
          JSON.stringify({
            key: identity,
            baseInstructions: probed.baseInstructions,
            supportsParallelToolCalls: probed.supportsParallelToolCalls,
          }),
          { mode: 0o600 },
        );
        await rename(temp, cacheFile);
      } catch {
        // Memory cache still serves this process if cacheRoot is read-only.
      }
    }
    return probed;
  })();

  baselineMemoryCache.set(identity, task);
  try {
    const result = await task;
    // A slow cold start must not poison every later session in the host.
    if (!result.baseInstructions) baselineMemoryCache.delete(identity);
    return result;
  } catch (error) {
    baselineMemoryCache.delete(identity);
    throw error;
  }
}

export async function writeCodexModelCatalog(
  selected: CodexModel,
  options: { launch?: CodexLaunchSpec; cacheRoot?: string } = {},
) {
  const entries = new Map<string, ReturnType<typeof modelFields>>();
  for (const model of (await selected.catalogPeers?.()) ?? []) entries.set(model.model, modelFields(model));
  const current = modelFields(selected);
  entries.set(current.slug, current);

  const baseline = await probeStockCodexBaseline(options);
  const models = Array.from(entries.values(), fields => ({
    slug: fields.slug,
    display_name: fields.display_name,
    context_window: fields.context_window,
    max_context_window: fields.max_context_window,
    ...(fields.input_modalities !== undefined ? { input_modalities: fields.input_modalities } : {}),
    base_instructions: baseline.baseInstructions,
    supported_reasoning_levels: standardReasoningLevels,
    shell_type: "default",
    visibility: "none",
    supported_in_api: true,
    priority: 99,
    include_apps_usage_instructions: false,
    default_reasoning_summary: "auto",
    support_verbosity: false,
    truncation_policy: { mode: "bytes", limit: 10000 },
    supports_parallel_tool_calls: baseline.supportsParallelToolCalls,
    experimental_supported_tools: [],
  }));

  const dir = await mkdtemp(join(tmpdir(), "dsh-codex-models-"));
  const path = join(dir, "models.json");
  const remove = () => rm(dir, { recursive: true, force: true });
  try {
    // Do not override native instructions with whitespace on a cold probe timeout.
    // Keep personal catalogs isolated even when Codex must use its stock fallback.
    await writeFile(path, JSON.stringify({ models: baseline.baseInstructions || !options.launch ? models : [] }), { mode: 0o600 });
    return {
      path,
      baseInstructions: baseline.baseInstructions,
      remove,
      supports: (next: CodexModel) => JSON.stringify(entries.get(next.model)) === JSON.stringify(modelFields(next)),
    };
  } catch (error) {
    await remove();
    throw error;
  }
}
