import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { CodexModel } from "./dsh-codex-model.js";
import { once } from "node:events";

// Only host-issued dynamic tools reach the model. Codex built-ins never execute:
// their declarations are removed and an unsolicited call is refused before forwarding.
export async function codexRelay(
  model: CodexModel,
  toolNames: Set<string>,
  signal: AbortSignal,
) {
  const token = randomBytes(32).toString("hex");
  const controllers = new Set<AbortController>();
  const server = createServer(async (req, res) => {
    const auth = Buffer.from(req.headers.authorization ?? "");
    const expected = Buffer.from("Bearer " + token);
    if (
      req.method !== "POST" ||
      req.url !== "/v1/responses" ||
      auth.length !== expected.length ||
      !timingSafeEqual(auth, expected)
    ) {
      res.writeHead(403);
      res.end();
      return;
    }
    const abort = new AbortController();
    controllers.add(abort);
    const bounded = AbortSignal.any([signal, abort.signal]);
    res.on("close", () => abort.abort());
    try {
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 32 * 1024 * 1024) throw Error("Codex 请求超过额度");
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (body.model !== model.model || body.stream !== true)
        throw Error("Codex 模型或流协议不匹配");
      // Build the provider-facing tool set ourselves, including its exact schemas.
      body.tools = (body.tools ?? []).filter(
        (tool: any) => tool.type === "function" && toolNames.has(tool.name),
      );
      body.tool_choice = body.tools.length ? "auto" : "none";
      body.store = false;
      delete body.previous_response_id;
      delete body.service_tier;
      if (model.effort)
        body.reasoning = { ...body.reasoning, effort: model.effort };
      else delete body.reasoning;
      if (model.maxTokens) body.max_output_tokens = model.maxTokens;
      // Keep authentication in the host; neither the child nor its rollout sees it.
      const upstream = await fetch(model.baseURL + "/responses", {
        method: "POST",
        headers: {
          ...model.headers,
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify(body),
        redirect: "error",
        signal: bounded,
      });
      if (!upstream.ok || !upstream.body) {
        await upstream.body?.cancel();
        throw Error("DSH Responses API 返回 HTTP " + upstream.status);
      }
      if (!upstream.headers.get("content-type")?.includes("text/event-stream"))
        throw Error("DSH Responses API 未返回 SSE 流");
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
      });
      const decoder = new TextDecoder();
      let pending = "";
      for await (const chunk of upstream.body) {
        pending = (pending + decoder.decode(chunk, { stream: true })).replace(
          /\r\n/g,
          "\n",
        );
        if (pending.length > 32 * 1024 * 1024)
          throw Error("Responses 事件超过额度");
        let end: number;
        while ((end = pending.indexOf("\n\n")) >= 0) {
          const frame = pending.slice(0, end);
          pending = pending.slice(end + 2);
          const data = frame
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trimStart())
            .join("\n");
          if (data && data !== "[DONE]") {
            const event = JSON.parse(data);
            const items = [
              event.item,
              ...(event.response?.output ?? []),
            ].filter(Boolean);
            if (
              items.some(
                (item: any) =>
                  !["message", "reasoning", "function_call"].includes(
                    item.type,
                  ) ||
                  (item.type === "function_call" && !toolNames.has(item.name)),
              )
            )
              throw Error("Responses API 请求了未授权的 Codex 工具");
          }
          if (!res.write(frame + "\n\n"))
            await once(res, "drain", { signal: bounded });
        }
      }
      if (pending.trim()) throw Error("Responses API 流未完整结束");
      res.end();
    } catch (error) {
      // Upstream response bodies/headers and fetch diagnostics may contain credentials.
      if (!res.headersSent)
        res.writeHead(502, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          error: {
            message:
              error instanceof Error &&
              /^(DSH |Codex |Responses )/.test(error.message)
                ? error.message
                : "DSH Responses API 请求失败，请检查模型配置或连接",
            type: "server_error",
          },
        }),
      );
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
    close: () => {
      if (closed) return;
      closed = true;
      for (const controller of controllers) controller.abort();
      server.closeAllConnections();
      server.close();
    },
  };
}
