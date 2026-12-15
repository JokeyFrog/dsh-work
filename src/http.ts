import { hostPlatform } from "./host-platform.js";
import { memoryRoute } from "./memory-http.js";
import { gameLibraryRoute } from "./game-library.js";
import { gameCenterPlayableFrame, gameCenterRoute } from "./game-center-http.js";
import { studioDownload, studioExample, studioOperation, studioPlayableFrame } from "./game-studio-http.js";
import { unseenTodoCount } from "./work-progress.js";
import { navigationProjects } from "./navigation.js";
import { workSnapshot, createSnapshotResponder } from "./work-snapshot.js";
import { projectRoute } from "./project-http.js";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import type { Workbench } from "./workbench.js";
import { text } from "./validation.js";
import { IntegrationError } from "./integration-error.js";
import { emptyState } from "./store.js";
import type { PluginUpdates } from "./plugin-updates.js";
import type { CodexRuntime } from "./codex-runtime.js";

const ids = z.array(text).min(1).max(100);
async function body(req: IncomingMessage) {
  let value = "";
  for await (const chunk of req) {
    value += chunk;
    if (Buffer.byteLength(value) > 100000) throw new Error("请求内容过长");
  }
  return value ? JSON.parse(value) : {};
}
function sameOrigin(req: IncomingMessage) {
  try {
    if (
      !["localhost", "127.0.0.1", "[::1]", "app"].includes(
        new URL("http://" + req.headers.host).hostname,
      )
    )
      return false;
  } catch {
    return false;
  }
  const origin = req.headers.origin;
  if (!origin) return true;
  if (origin === "dsh-app://app") return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}
export type RequestAccess = (req: IncomingMessage) => 401 | 403 | undefined;
export function createHandler(workbench: Workbench, packageRoot: string, access?: RequestAccess, updates?: PluginUpdates, codexRuntime?: CodexRuntime) {
  const sendSnapshot = createSnapshotResponder();
  return async (req: IncomingMessage, res: ServerResponse) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname.replace(
      /^\/amr-test-work(?=\/|$)/,
      "/hikwork",
    );
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (access) {
      const rejection = access(req);
      if (rejection) {
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.writeHead(rejection);
        res.end(JSON.stringify({ error: rejection === 401 ? "DSH 登录已失效，请刷新页面重新连接。" : "当前 DSH 连接无权访问工作台。" }));
        return;
      }
    } else if (
      !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
        req.socket.remoteAddress ?? "",
      )
    ) {
      res.writeHead(403);
      res.end("Local desktop only");
      return;
    }
    if (!access && !sameOrigin(req)) {
      res.writeHead(403);
      res.end("Origin rejected");
      return;
    }
    if (req.method === 'GET' && path.startsWith('/hikwork/examples/') && await studioExample(path, packageRoot, res)) return;
    if (req.method === 'GET' && path.startsWith('/hikwork/playable/') && await gameCenterPlayableFrame(workbench, path, res)) return;
    if (req.method === 'GET' && path === '/hikwork/studio-playable' && await studioPlayableFrame(workbench, req.url ?? '/', res)) return;
    if (!path.startsWith("/hikwork/api/")) {
      const asset =
        path === "/hikwork/" || path === "/hikwork"
          ? "index.html"
          : path.slice("/hikwork/".length);
      if (!["index.html", "app.js", "app.css"].includes(asset)) {
        res.writeHead(404);
        res.end();
        return;
      }
      try {
        res.setHeader(
          "Content-Type",
          asset.endsWith(".js")
            ? "text/javascript"
            : asset.endsWith(".css")
              ? "text/css"
              : "text/html; charset=utf-8",
        );
        res.setHeader(
          "Content-Security-Policy",
          "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'self'; object-src 'none'",
        );
        res.end(await readFile(join(packageRoot, "dist", asset)));
      } catch {
        res.writeHead(404);
        res.end();
      }
      return;
    }
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    if (req.headers["x-hikwork-client"] !== "1") {
      res.writeHead(403);
      res.end(JSON.stringify({ error: "缺少本地客户端标识" }));
      return;
    }
    try {
      let result: unknown;
      const route = path.slice("/hikwork/api/".length);
      const read = req.method === "GET";
      if (!read && req.method !== "POST") throw new Error("不支持的操作");
      if (read && await studioDownload(workbench, packageRoot, route, res)) return;
      const readInput = () => body(req);
      if (route.startsWith("codex-runtime/")) {
        if (!codexRuntime) throw Error("请从 DSH 打开 Codex 运行设置");
        if (read && route === "codex-runtime/status") result = await codexRuntime.status();
        else if (read && route === "codex-runtime/settings") result = await codexRuntime.settingsStatus();
        else if (read && route === "codex-runtime/cli") result = await codexRuntime.cliStatus();
        else if (!read && route === "codex-runtime/terminals") {
          const { sessionId, observedId } = z.object({ sessionId: z.string().regex(/^[\w-]{1,256}$/), observedId: z.string().max(64).optional() }).strict().parse(await readInput());
          result = await codexRuntime.terminals.get(sessionId)?.list(observedId) ?? { rows: [], watching: false };
        } else if (!read && route === "codex-runtime/stop-terminal") {
          const { sessionId, id } = z.object({ sessionId: z.string().regex(/^[\w-]{1,256}$/), id: z.string().regex(/^codex:[0-9a-f-]{36}$/) }).strict().parse(await readInput());
          result = { stopped: await codexRuntime.terminals.get(sessionId)?.stop(id) ?? false };
        }
        else if (!read && route === "codex-runtime/detect") { z.object({}).strict().parse(await readInput()); result = await codexRuntime.status(true); }
        else if (!read && route === "codex-runtime/retry") result = await codexRuntime.configureRetry(await readInput());
        else if (!read && route === "codex-runtime/wait-status") result = { active: codexRuntime.hasWait(z.object({ id: z.string().uuid() }).strict().parse(await readInput()).id) };
        else if (!read && route === "codex-runtime/stop-wait") result = codexRuntime.stopWait(z.object({ id: z.string().uuid() }).strict().parse(await readInput()).id);
        else if (!read && route === "codex-runtime/install") { z.object({}).strict().parse(await readInput()); result = await codexRuntime.install(); }
        else if (!read && route === "codex-runtime/configure") result = await codexRuntime.configure(await readInput());
        else throw Error("不支持的 Codex 设置操作");
      } else if (route.startsWith("updates/")) {
        if (!updates) throw new Error("请从 DSH 打开插件更新");
        if (read && route === "updates/status") result = updates.snapshot();
        else if (!read && route === "updates/check") { z.object({}).strict().parse(await readInput()); await updates.check(true); result = updates.snapshot(); }
        else if (!read && route === "updates/install") result = updates.begin(z.object({ version: z.string().min(1).max(40).optional() }).strict().parse(await readInput()).version);
        else throw new Error("不支持的更新操作");
      } else if (read && route === "navigation") {
        result = {
          account: workbench.s.account ? { username: workbench.s.account.username } : undefined,
          newTodos: workbench.s.account ? unseenTodoCount(workbench.s) : 0,
          projects: navigationProjects(workbench.s),
          update: updates?.snapshot(),
        };
      } else if (read && route === "state") {
        result = {
          ...workSnapshot(workbench.s.account ? workbench.s : emptyState(), String(req.headers["x-hikwork-view"] ?? "todos"), run => workbench.workerWaits.isWaiting(run)),
          workerModelIssues: workbench.s.account ? workbench.workerModels.issues(workbench.s) : [],
          controllerWorkerCount: workbench.s.account && workbench.controller.project ? workbench.workerWaits.occupied(workbench.controller.project.id) : 0,
          handoff: workbench.s.account ? workbench.platformHandoff?.status : undefined,
          hostAvailable: workbench.host.available,
          cloudConnected: Boolean(workbench.cloud.base),
          mode: "live",
          platform: hostPlatform.platform,
          arch: hostPlatform.arch,
        };
      } else if (read && route === "catalog") {
        result = { projects: await workbench.localProjects(), models: await workbench.host.models() };
      } else {
        workbench.requireLogin();
        const advanced = route.startsWith("game-library/")
          ? await gameLibraryRoute(workbench, route, read, readInput)
          : route.startsWith("game-center/") ? await gameCenterRoute(workbench, packageRoot, route, read, readInput)
          : !read && route.startsWith("game-studio/") ? await studioOperation(workbench, packageRoot, route, readInput)
          : route.startsWith("memory/") || route === "platforms" ? await memoryRoute(workbench, route, read, read ? {} : await readInput())
          : await projectRoute(workbench, route, read, readInput);
        if (advanced !== undefined) result = advanced;
        else if (!read && route === "execute") {
          const v = z.object({ ids, targets: z.record(text, z.uuid()).optional() }).strict().parse(await readInput());
          await workbench.execute(v.ids, v.targets);
          result = { ok: true };
        } else if (!read && route === "dismiss") {
          const v = z.object({ ids }).strict().parse(await readInput());
          await workbench.dismiss(v.ids);
          result = { ok: true };
        } else if (!read && route === "cloud/connect") {
          const v = z.object({
            base: text,
            token: z.string().min(1).max(10000),
            auth: z.enum(["bearer", "cookie"]).default("bearer"),
          }).strict().parse(await readInput());
          result = await workbench.connectPlatform(v.base, v.token, v.auth);
        } else if (read && route === "cloud/catalog") {
          result = await workbench.cloud.catalog();
        } else {
          res.statusCode = 404;
          result = { error: "操作不存在" };
        }
      }
      if (read && ["state", "navigation"].includes(route)) sendSnapshot(req, res, result);
      else res.end(JSON.stringify(result));
    } catch (e) {
      res.statusCode =
        e instanceof IntegrationError
          ? e.kind === "auth"
            ? 401
            : e.kind === "permission"
              ? 403
              : 502
          : e instanceof z.ZodError
            ? 400
            : 409;
      res.end(
        JSON.stringify({
          error:
            e instanceof z.ZodError
              ? "输入内容不完整或格式无效"
              : e instanceof Error
                ? e.message
                : "操作失败",
        }),
      );
    }
  };
}
