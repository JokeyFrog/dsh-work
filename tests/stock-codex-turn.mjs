import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

// Compare the actual Responses request against an independent, unmodified CLI process.
export async function stockCodexTurn({ executable, cwd, home, baseURL, key, model, prompt, effort, sandbox = "workspace-write" }) {
  const provider = '{ name = "fixture", base_url = ' + JSON.stringify(baseURL) +
    ', wire_api = "responses", env_key = "FIXTURE_BASELINE_KEY", requires_openai_auth = false, supports_websockets = false }';
  const script = /\.(?:m?js|cjs)$/i.test(executable);
  const child = spawn(script ? process.execPath : executable, [...(script ? [executable] : []), "app-server", "--listen", "stdio://", "-c", 'model_provider="amr_dsh"',
    "-c", "model=" + JSON.stringify(model), "-c", "model_context_window=131072", "-c", "model_providers.amr_dsh=" + provider],
    { cwd, env: { ...process.env, CODEX_HOME: home, FIXTURE_BASELINE_KEY: key }, stdio: "pipe" });
  const pending = new Map();
  const done = Promise.withResolvers(), failure = Promise.withResolvers();
  let id = 0;
  const exited = new Promise(resolve => child.once("close", resolve));
  const send = message => child.stdin.write(JSON.stringify(message) + "\n");
  const request = (method, params) => {
    const reply = Promise.withResolvers();
    pending.set(++id, reply);
    send({ id, method, params });
    return reply.promise;
  };
  child.stderr.resume();
  child.once("error", failure.reject);
  child.once("exit", () => failure.reject(Error("Stock app-server exited")));
  child.stdin.on("error", failure.reject);
  createInterface({ input: child.stdout }).on("line", line => {
    const message = JSON.parse(line), reply = pending.get(message.id);
    if (!message.method && reply) {
      pending.delete(message.id);
      if (message.error) reply.reject(Error(JSON.stringify(message.error)));
      else reply.resolve(message.result);
    } else if (message.method === "turn/completed") {
      if (message.params.turn.status === "completed") done.resolve();
      else done.reject(Error(JSON.stringify(message.params.turn.error)));
    } else if (message.id !== undefined && message.method) {
      send(message.method === "currentTime/read" ? { id: message.id, result: { currentTimeAt: Math.floor(Date.now()/1000) } }
        : { id: message.id, error: { code: -32601, message: "Unsupported" } });
    }
  });
  const timer = setTimeout(() => failure.reject(Error("Stock app-server timed out")), 30000);
  try {
    await Promise.race([failure.promise, (async () => {
      await request("initialize", { clientInfo: { name: "fixture_baseline", version: "1" }, capabilities: { experimentalApi: true } });
      send({ method: "initialized", params: {} });
      const { thread } = await request("thread/start", { cwd, model, modelProvider: "amr_dsh", sandbox, approvalPolicy: "on-request" });
      await request("turn/start", { threadId: thread.id, model, effort, input: [{ type: "text", text: prompt, text_elements: [] }] });
      await done.promise;
    })()]);
  } finally {
    clearTimeout(timer);
    child.stdin.end();
    child.kill();
    await exited;
  }
}
