import { createCodexUpstreamPool } from "./codex-upstream-fetch.js";
import { serveNativeMemory, type NativeMemoryService } from './native-memory-mcp.js';
import { createServer } from "node:http";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { Readable } from "node:stream";
import type { AddressInfo } from "node:net";
import { once } from "node:events";
import type { CodexModel } from "./dsh-codex-model.js";
import { fetchWith503Wait, type Retry503Context } from "./codex-503.js";
import { codexDiagnostic } from "./codex-diagnostics.js";
import { responseMeter, type ResponseMetric } from "./codex-metrics.js";

/** Authentication/transport boundary. Codex owns the complete Responses payload. */
export async function codexRelay(model: CodexModel, signal: AbortSignal, metric?: (threadId: string | undefined, turnId: string | undefined, receipt: ResponseMetric) => void,
  retryContext?: (thread: string | undefined, turn: string | undefined, model: CodexModel) => Retry503Context | undefined, memory?: NativeMemoryService[],
  onRequestStatus?: (thread:string|undefined,turn:string|undefined,request:{stage:"responses"|"compact";status:number;bytes?:number;retryAfterSeconds?:number})=>void) {
  const parseRetryAfterSeconds = (header: string | null): number | undefined => {
    if (!header) return undefined;
    const trimmed = header.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const value = Math.ceil(Number(trimmed));
      return Number.isSafeInteger(value) && value > 0 ? value : undefined;
    }
    const parsed = Date.parse(trimmed);
    if (!Number.isFinite(parsed)) return undefined;
    const delta = Math.ceil((parsed - Date.now()) / 1000);
    return Number.isSafeInteger(delta) && delta > 0 ? delta : undefined;
  };
  // Requests only need the routing fields. Do not retain catalog, credentials loaders or controller closures.
  const snapshot = (value: CodexModel): CodexModel => ({
    baseURL:value.baseURL, timeoutMs:value.timeoutMs, provider:value.provider, model:value.model, headers:{...value.headers},
  });
  const sameRoute = (a: CodexModel, b: CodexModel) => a.baseURL === b.baseURL &&
    a.timeoutMs === b.timeoutMs && a.provider === b.provider && a.model === b.model &&
    Object.keys(a.headers).length === Object.keys(b.headers).length &&
    Object.entries(a.headers).every(([key,value]) => b.headers[key] === value);
  let route = snapshot(model);
  const threads = new Map<string, CodexModel>();
  const turns = new Map<string, CodexModel>();
  const turnKey = (thread: string, turn: string) => JSON.stringify([thread, turn]);
  const token = randomBytes(32).toString("hex");
  const memoryToken = memory?.length ? randomBytes(32).toString("hex") : undefined;
  const failedRequests = new Set<string>();
  const controllers = new Set<AbortController>();
  const upstreamPool = createCodexUpstreamPool();
  const server = createServer(async (req, res) => {
    if (req.url?.startsWith('/mcp/')) return serveNativeMemory(memory, req, res, signal, memoryToken);
    const auth = Buffer.from(req.headers.authorization ?? "");
    const expected = Buffer.from("Bearer " + token);
    if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
      res.writeHead(403).end();
      return;
    }
    let url: URL;
    try { url = new URL(req.url ?? "/", "http://localhost"); }
    catch { res.writeHead(400).end(); return; }
    const allowed = req.method === "POST"
      ? ["/v1/responses", "/v1/responses/compact"].includes(url.pathname)
      : req.method === "GET" && url.pathname === "/v1/models";
    if (!allowed) {
      res.writeHead(403).end();
      return;
    }
    const abort = new AbortController();
    controllers.add(abort);
    res.on("close", () => abort.abort());
    let reportFailure: ((status:number, retryAfterSeconds?: number)=>void) | undefined;
    try {
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (value === undefined || /^(?:authorization|host|connection|content-length|transfer-encoding|accept-encoding)$/i.test(key)) continue;
        headers.set(key, Array.isArray(value) ? value.join(", ") : value);
      }
      // Native thread/turn identity selects credentials; the Responses body stays opaque.
      const metadata = threads.size ? JSON.parse(String(req.headers["x-codex-turn-metadata"] ?? "{}")) : {};
      const identity = (value: unknown): string | undefined => {
        if (value === undefined) return;
        if (typeof value !== "string" || !/^[\w-]{1,256}$/.test(value)) throw Error("Invalid native routing identity");
        return value;
      };
      const thread = identity(req.headers["thread-id"] ?? metadata.thread_id);
      const turn = identity(metadata.turn_id);
      const parent = identity(metadata.parent_thread_id ?? req.headers["x-codex-parent-thread-id"]);
      const parentTurn = identity(metadata.parent_turn_id);
      const key = thread && turn ? turnKey(thread, turn) : undefined;
      const inherited = parent && parentTurn ? turns.get(turnKey(parent, parentTurn)) : undefined;
      const selected = (key && turns.get(key)) || (thread && threads.get(thread)) || inherited || (parent && threads.get(parent)) || (threads.size === 0 || req.method === "GET" ? route : undefined);
      if (!selected) throw Error("Unknown native routing identity");
      if (thread && !threads.has(thread)) threads.set(thread, selected);
      if (key && !turns.has(key)) turns.set(key, selected);
      for (const [key, value] of Object.entries(selected.headers)) headers.set(key, value);
      const options: RequestInit & { duplex?: "half" } = {
        method: req.method,
        headers,
        redirect: "error",
        signal: AbortSignal.any([signal, abort.signal]),
      };
      const retry = req.method === "POST" ? retryContext?.(thread, turn, selected) : undefined;
      if (retry?.idempotent) headers.set("Idempotency-Key", typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"] : randomUUID());
      const declared = req.headers["content-length"];
      let size = declared === undefined ? undefined : Number(declared);
      if (req.method === "POST") {
        if (!retry) {
          let body = Readable.toWeb(req) as ReadableStream<Uint8Array>;
          if (size === undefined && onRequestStatus) {
            let count = 0;
            body=body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
              transform(chunk,controller){count+=chunk.byteLength;controller.enqueue(chunk);},flush(){size=count;},
            }));
          }
          options.body=body;
        }
        options.duplex = "half";
      }
      if (req.method === "POST" && onRequestStatus) {
        reportFailure = (status: number, retryAfterSeconds?: number) => {
          const identity=JSON.stringify([thread,turn]);
          if (status<400 && !failedRequests.delete(identity)) return;
          if (status>=400) {
            failedRequests.add(identity);
            if (failedRequests.size>32) failedRequests.delete(failedRequests.values().next().value!);
          }
          const bytes = size;
          try { onRequestStatus(thread,turn,{stage:url.pathname.endsWith("/compact")?"compact":"responses",status,
            ...(Number.isSafeInteger(bytes) && bytes! >= 0 ? {bytes} : {}),
            ...(retryAfterSeconds !== undefined ? {retryAfterSeconds} : {})}); } catch {}
        };
      }
      const meter = metric && url.pathname === "/v1/responses" ? responseMeter(receipt => metric(thread, turn, receipt)) : undefined;
      const target = selected.baseURL + url.pathname.slice(3) + url.search;
      const connectTimeoutMs = Math.max(30_000, Math.min(selected.timeoutMs ?? 30_000, 300_000));
      const sendUpstream = (requestUrl: string, requestInit: RequestInit & { duplex?: "half" }) => upstreamPool.fetch(requestUrl, requestInit, connectTimeoutMs);
      const upstream = retry ? await fetchWith503Wait(target, options, req, { ...retry, send: retry.send ?? sendUpstream }, bytes => { size = bytes; }) : await sendUpstream(target, options);
      if (!upstream.ok || !upstream.body) {
        const retryAfterSeconds = upstream.status === 429 ? parseRetryAfterSeconds(upstream.headers.get("retry-after")) : undefined;
        reportFailure?.(upstream.status >= 400 ? upstream.status : 502, retryAfterSeconds);
        // Preserve native error codes/types and backoff/request identities. Bound an untrusted body.
        const chunks: Uint8Array[] = []; let length = 0;
        if (upstream.body) for await (const chunk of upstream.body) {
          chunks.push(chunk.subarray(0, Math.max(0, 65536 - length))); length += chunk.length;
          if (length >= 65536) break;
        }
        const text = codexDiagnostic(Buffer.concat(chunks).toString("utf8"), [token, ...Object.values(selected.headers)]);
        let body;
        try { body = JSON.parse(text); } catch { body = { error: { message: text || "Responses API 返回 HTTP " + upstream.status, type: "server_error" } }; }
        upstream.headers.forEach((value, key) => {
          if (/^(?:retry-after|x-request-id|request-id|x-ratelimit-[\w-]+)$/i.test(key)) res.setHeader(key, codexDiagnostic(value, [token, ...Object.values(selected.headers)]));
        });
        res.writeHead(upstream.status >= 400 ? upstream.status : 502, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
        return;
      }
      reportFailure?.(upstream.status);
      // fetch decodes bodies; preserve protocol/rate headers, not the old wire framing.
      upstream.headers.forEach((value, key) => {
        if (!/^(?:content-length|content-encoding|transfer-encoding|connection|set-cookie|authorization)$/i.test(key)) res.setHeader(key, value);
      });
      res.writeHead(upstream.status);
      for await (const chunk of upstream.body) {
        if (res.destroyed) break;
        if (upstream.headers.get("content-type")?.includes("text/event-stream")) { try { meter?.(chunk); } catch {} }
        if (!res.write(chunk)) await once(res, "drain", { signal: options.signal! });
      }
      res.end();
    } catch (error) {
      if (res.headersSent) { res.destroy(); return; }
      if (!signal.aborted && !abort.signal.aborted) reportFailure?.(502);
      const errCode = String((error as NodeJS.ErrnoException)?.code ?? (error as { cause?: NodeJS.ErrnoException })?.cause?.code ?? "");
      const detail = errCode === "UND_ERR_CONNECT_TIMEOUT" || errCode === "ETIMEDOUT"
        ? "DSH Responses API 连接超时，请检查模型服务地址或网络"
        : errCode === "ENOTFOUND" || errCode === "EAI_AGAIN"
          ? "DSH Responses API 域名解析失败，请检查模型服务地址"
          : errCode === "ECONNRESET" || errCode === "EPIPE" || errCode === "UND_ERR_SOCKET"
            ? "DSH Responses API 连接中断，请检查模型服务网络稳定性"
            : "DSH Responses API 请求失败，请检查模型配置或连接";
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: detail, type: "server_error" } }));
    } finally {
      abort.abort();
      controllers.delete(abort);
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  let closed = false;
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    token, memoryToken,
    updateModel(model: CodexModel, threadId?: string, services?: NativeMemoryService[]) {
      memory = services;
      if (!sameRoute(route, model)) route = snapshot(model);
      if (threadId) threads.set(threadId, route);
    },
    // Retire the whole idle process instead of evicting a single turn and accidentally
    // selecting a newer model for its late child. In-flight requests must drain first.
    get busy() { return controllers.size > 0; },
    get retireWhenIdle() { return turns.size >= 128 || threads.size >= 64; },
    close() {
      if (closed) return;
      closed = true;
      turns.clear();
      threads.clear();
      for (const controller of controllers) controller.abort();
      upstreamPool.close();
      server.closeAllConnections();
      server.close();
    },
  };
}
