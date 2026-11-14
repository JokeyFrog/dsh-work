import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { Readable } from "node:stream";
import type { AddressInfo } from "node:net";
import { once } from "node:events";
import type { CodexModel } from "./dsh-codex-model.js";

/** Authentication/transport boundary. Codex owns the complete Responses payload. */
export async function codexRelay(model: CodexModel, signal: AbortSignal) {
  let route = model;
  const token = randomBytes(32).toString("hex");
  const controllers = new Set<AbortController>();
  const server = createServer(async (req, res) => {
    const auth = Buffer.from(req.headers.authorization ?? "");
    const expected = Buffer.from("Bearer " + token);
    const url = new URL(req.url ?? "/", "http://localhost");
    const allowed = req.method === "POST"
      ? ["/v1/responses", "/v1/responses/compact"].includes(url.pathname)
      : req.method === "GET" && url.pathname === "/v1/models";
    if (!allowed || auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
      res.writeHead(403).end();
      return;
    }
    const abort = new AbortController();
    controllers.add(abort);
    res.on("close", () => abort.abort());
    try {
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (value === undefined || /^(?:authorization|host|connection|content-length|transfer-encoding|accept-encoding)$/i.test(key)) continue;
        headers.set(key, Array.isArray(value) ? value.join(", ") : value);
      }
      const selected = route;
      for (const [key, value] of Object.entries(selected.headers)) headers.set(key, value);
      const options: RequestInit & { duplex?: "half" } = {
        method: req.method,
        headers,
        redirect: "error",
        signal: AbortSignal.any([signal, abort.signal]),
      };
      if (req.method === "POST") {
        options.body = Readable.toWeb(req) as ReadableStream<Uint8Array>;
        options.duplex = "half";
      }
      const upstream = await fetch(selected.baseURL + url.pathname.slice(3) + url.search, options);
      if (!upstream.ok || !upstream.body) {
        await upstream.body?.cancel();
        res.writeHead(upstream.status >= 400 ? upstream.status : 502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "DSH Responses API 返回 HTTP " + upstream.status, type: "server_error" } }));
        return;
      }
      // fetch decodes bodies; preserve protocol/rate headers, not the old wire framing.
      upstream.headers.forEach((value, key) => {
        if (!/^(?:content-length|content-encoding|transfer-encoding|connection|set-cookie|authorization)$/i.test(key)) res.setHeader(key, value);
      });
      res.writeHead(upstream.status);
      for await (const chunk of upstream.body) {
        if (res.destroyed) break;
        if (!res.write(chunk)) await once(res, "drain", { signal: options.signal! });
      }
      res.end();
    } catch {
      if (!res.headersSent) res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "DSH Responses API 请求失败，请检查模型配置或连接", type: "server_error" } }));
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
    token,
    updateModel(model: CodexModel) { route = model; },
    close() {
      if (closed) return;
      closed = true;
      for (const controller of controllers) controller.abort();
      server.closeAllConnections();
      server.close();
    },
  };
}
