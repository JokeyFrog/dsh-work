import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { access, mkdir, rm } from "node:fs/promises";
import { constants } from "node:fs";
import { homedir } from "node:os";
import { join, isAbsolute } from "node:path";
import type { CodexModel } from "./dsh-codex-model.js";
import { codexRelay } from "./codex-relay.js";
import type { Host, WorkerImage } from "./types.js";

export interface CodexTool {
  name: string;
  description: string;
  parameters: unknown;
}
export interface CodexToolOutcome {
  text: string;
  success: boolean;
  images?: string[];
}
type Outcome = Awaited<ReturnType<Host["observe"]>>;
type Pending = {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export async function codexExecutable() {
  const configured = process.env.AMR_CODEX_BIN;
  if (configured && !isAbsolute(configured))
    throw Error("AMR_CODEX_BIN 必须是 Codex CLI 可执行文件的绝对路径");
  const paths = configured
    ? [configured]
    : [
        ...(process.env.PATH ?? "")
          .split(process.platform === "win32" ? ";" : ":")
          .filter(Boolean)
          .map((p) =>
            join(p, process.platform === "win32" ? "codex.exe" : "codex"),
          ),
        join(homedir(), ".local", "bin", "codex"),
        "/opt/homebrew/bin/codex",
        "/usr/local/bin/codex",
      ];
  for (const path of paths)
    try {
      await access(path, constants.X_OK);
      return path;
    } catch {}
  throw Error(
    "未找到 Codex CLI，请在 DSH 运行主机安装 Codex CLI，或通过 AMR_CODEX_BIN 指定可执行文件",
  );
}

/** One bounded app-server process per admitted task, using only host-owned tools. */
export class CodexHarness {
  private stops = new Set<() => void>();
  dispose() {
    for (const stop of this.stops) stop();
  }
  async start(input: {
    id: string;
    root: string;
    cwd: string;
    model: CodexModel;
    prompt: string;
    images: WorkerImage[];
    tools: CodexTool[];
    execute: (
      tool: string,
      args: unknown,
      callId: string,
      signal: AbortSignal,
    ) => Promise<CodexToolOutcome>;
    message: (text: string) => void;
    finished: (outcome: Outcome) => Promise<void>;
    instructions?: string;
    delta?: (text: string) => void;
    signal?: AbortSignal;
  }) {
    input.signal?.throwIfAborted();
    if (!/^[\w-]+$/.test(input.id)) throw Error("Codex CLI 任务标识无效");
    const executable = await codexExecutable();
    const home = join(input.root, "codex", input.id);
    await mkdir(home, { recursive: true, mode: 0o700 });
    const abort = new AbortController();
    // Names are ours, not model-controlled. A fixed prefix avoids native-tool collisions.
    const tools = new Map(
      input.tools.map((tool, index) => ["amr_tool_" + index, tool]),
    );
    const relay = await codexRelay(
      input.model,
      new Set(tools.keys()),
      abort.signal,
    );
    const config: Record<string, unknown> = {
      model_provider: "amr_dsh",
      model: input.model.model,
      "model_providers.amr_dsh": {
        name: "DSH Responses",
        base_url: relay.url,
        wire_api: "responses",
        env_key: "AMR_CODEX_RELAY_TOKEN",
        requires_openai_auth: false,
        supports_websockets: false,
      },
      approval_policy: "never",
      sandbox_mode: "read-only",
      web_search: "disabled",
      "features.shell_tool": false,
      "features.multi_agent": false,
      "features.apps": false,
      "features.plugins": false,
      "features.skills": false,
      "features.memories": false,
      "features.hooks": false,
      "features.browser_use": false,
      "features.computer_use": false,
      "features.image_generation": false,
      "features.code_mode": false,
      "features.code_mode_host": false,
      "features.in_app_browser": false,
      mcp_servers: {},
      "analytics.enabled": false,
      "history.persistence": "none",
      projects: { [input.cwd]: { trust_level: "untrusted" } },
      ...(input.model.contextWindow
        ? { model_context_window: input.model.contextWindow }
        : {}),
    };
    const args = [
      "app-server",
      "--listen",
      "stdio://",
      ...Object.entries(config).flatMap(([key, value]) => [
        "-c",
        key + "=" + toml(value),
      ]),
    ];
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(executable, args, {
        cwd: input.cwd,
        env: {
          PATH: process.env.PATH,
          HOME: homedir(),
          SystemRoot: process.env.SystemRoot,
          TMPDIR: process.env.TMPDIR,
          CODEX_HOME: home,
          AMR_CODEX_RELAY_TOKEN: relay.token,
          NO_PROXY: "127.0.0.1,localhost",
          LANG: process.env.LANG,
        },
        stdio: "pipe",
        windowsHide: true,
      });
    } catch {
      relay.close();
      throw Error("Codex CLI 启动失败");
    }
    let nextId = 1,
      buffer = "",
      terminal = false,
      submitted = false,
      closed = false;
    const pending = new Map<number, Pending>();
    let toolQueue: Promise<void> = Promise.resolve();
    let finishing:Promise<void>|undefined;
    const send = (value: unknown) => {
      if (!closed) child.stdin.write(JSON.stringify(value) + "\n");
    };
    const request = (method: string, params: unknown) =>
      new Promise<any>((resolve, reject) => {
        if (closed) {
          reject(Error("Codex CLI 已退出"));
          return;
        }
        const id = nextId++;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(Error("Codex CLI 接口响应超时"));
        }, 30000);
        pending.set(id, { resolve, reject, timer });
        send({ id, method, params });
      });
    const stop = () => {
      if (closed) return;
      closed = true;
      abort.abort();
      relay.close();
      clearTimeout(timeout);
      for (const call of pending.values()) {
        clearTimeout(call.timer);
        call.reject(Error("Codex CLI 已退出"));
      }
      pending.clear();
      child.stdin.end();
      child.kill();
      input.signal?.removeEventListener("abort", cancel);
      const kill = setTimeout(() => {
        if (child.exitCode === null) child.kill("SIGKILL");
      }, 2000);
      kill.unref();
      this.stops.delete(cancel);
    };
    const finish = (outcome: Outcome):Promise<void> => {
      if (finishing) return finishing;
      terminal = true;
      abort.abort();
      relay.close();
      finishing=(async()=>{
        try {await toolQueue;await input.finished(outcome);}finally{stop();}
      })();
      return finishing;
    };
    const cancel = () => {
      void finish({ state: "failed", error: "Codex CLI 任务已取消" }).catch(
        () => {},
      );
    };
    this.stops.add(cancel);
    input.signal?.addEventListener("abort", cancel, { once: true });
    const timeout = setTimeout(
      () => {
        void finish({
          state: "unknown",
          error: "Codex CLI 任务超过 30 分钟，执行结果待核对",
        }).catch(() => {});
      },
      30 * 60 * 1000,
    );
    let result: string | undefined;
    const handle = async (message: any) => {
      if (message.id !== undefined && !message.method) {
        const call = pending.get(message.id);
        if (!call) return;
        pending.delete(message.id);
        clearTimeout(call.timer);
        // Process/RPC diagnostics may contain provider payloads; expose a bounded host error.
        message.error
          ? call.reject(
              Error("Codex CLI 拒绝接口请求，请检查 CLI 版本与模型配置"),
            )
          : call.resolve(message.result);
        return;
      }
      if (message.id !== undefined) {
        if (message.method === "item/tool/call") {
          const tool = tools.get(message.params?.tool);
          if (!tool || message.params?.namespace)
            throw Error("Codex CLI 请求了未授权的工具");
          let outcome: CodexToolOutcome;
          try {
            const execution = toolQueue.then(() => {
              abort.signal.throwIfAborted();
              return input.execute(
                tool.name,
                message.params.arguments,
                message.params.callId,
                abort.signal,
              );
            });
            toolQueue = execution.then(
              () => undefined,
              () => undefined,
            );
            outcome = await execution;
          } catch {
            outcome = {
              text: "DSH 工具执行失败，请核对执行对话。",
              success: false,
            };
          }
          send({
            id: message.id,
            result: {
              contentItems: [
                { type: "inputText", text: outcome.text },
                ...(outcome.images ?? []).map((imageUrl) => ({
                  type: "inputImage",
                  imageUrl,
                })),
              ],
              success: outcome.success,
            },
          });
        } else if (/requestApproval$/.test(message.method))
          send({ id: message.id, result: { decision: "decline" } });
        else
          send({
            id: message.id,
            error: { code: -32601, message: "Use only the supplied DSH tools" },
          });
        return;
      }
      if (
        message.method === "item/completed" &&
        message.params?.item?.type === "agentMessage"
      ) {
        if (message.params.item.phase !== "commentary")
          result = message.params.item.text || undefined;
        input.message(message.params.item.text ?? "");
      }
      if (
        message.method === "item/agentMessage/delta" &&
        typeof message.params?.delta === "string"
      )
        input.delta?.(message.params.delta);
      if (message.method === "turn/completed") {
        const status = message.params?.turn?.status;
        await finish({
          state: status === "completed" ? "done" : "failed",
          result,
          ...(status === "completed"
            ? {}
            : {
                error:
                  status === "interrupted"
                    ? "Codex CLI 任务已中断"
                    : "Codex CLI 本轮执行失败，请核对模型连接与工具回执",
              }),
        });
      }
    };
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      if (buffer.length > 32 * 1024 * 1024) {
        void finish({ state: submitted?"unknown":"failed", error: "Codex CLI 事件超过额度" }).catch(
          () => {},
        );
        return;
      }
      let end: number;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        if (!line.trim()) continue;
        try {
          void handle(JSON.parse(line))
            .catch(() =>
              finish({
                state: submitted?"unknown":"failed",
                error: "Codex CLI 工具或事件协议失败",
              }),
            )
            .catch(() => {});
        } catch {
          void finish({
            state: submitted?"unknown":"failed",
            error: "Codex CLI 返回无效事件",
          }).catch(() => {});
        }
      }
    });
    // Drain diagnostics without persisting secrets or unlimited output.
    child.stderr.resume();
    child.stdin.on("error", () => {
      void finish({
        state: submitted ? "unknown" : "failed",
        error: "Codex CLI 输入连接已断开，执行结果待核对",
      }).catch(() => {});
    });
    child.on("error", () => {
      void finish({ state: "failed", error: "Codex CLI 进程启动失败" }).catch(
        () => {},
      );
    });
    child.on("exit", () => {
      if (!terminal)
        void finish({
          state: submitted ? "unknown" : "failed",
          result,
          error: "Codex CLI 已退出，尚未取得本轮完成回执，请核对执行记录",
        }).catch(() => {});
      stop();
    });
    child.once("close",()=>{void rm(home,{recursive:true,force:true}).catch(()=>{});});
    try {
      input.signal?.throwIfAborted();
      await request("initialize", {
        clientInfo: {
          name: "amr_test_work",
          title: "AMR Test Work",
          version: "0.2.0",
        },
        capabilities: { experimentalApi: true },
      });
      send({ method: "initialized", params: {} });
      input.signal?.throwIfAborted();
      const { thread } = await request("thread/start", {
        model: input.model.model,
        modelProvider: "amr_dsh",
        cwd: input.cwd,
        approvalPolicy: "never",
        sandbox: "read-only",
        ephemeral: true,
        environments: [],
        developerInstructions:
          "只使用应用提供的 amr_tool_* 工具，遵守任务授权与项目约定。工具描述中的名称为 DSH 能力名。不得使用 Codex 内置工具、MCP 或其他执行通道。\n" +
          (input.instructions ?? ""),
        dynamicTools: [...tools].map(([name, tool]) => ({
          type: "function",
          name,
          description: tool.name + ": " + tool.description,
          inputSchema: tool.parameters,
        })),
      });
      input.signal?.throwIfAborted();
      submitted = true;
      await request("turn/start", {
        threadId: thread.id,
        input: [
          { type: "text", text: input.prompt, text_elements: [] },
          ...input.images.map((image) => ({
            type: "image",
            url: `data:${image.mime};base64,${Buffer.from(image.bytes).toString("base64")}`,
          })),
        ],
      });
      if (input.signal?.aborted) cancel();
      return cancel;
    } catch (error) {
      await finish({
        state: submitted ? "unknown" : "failed",
        error: submitted
          ? "Codex CLI 启动请求已发出，执行结果待核对"
          : "Codex CLI 启动请求未完成，请检查 CLI 版本与 DSH 模型配置",
      });
      throw error;
    }
  }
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
