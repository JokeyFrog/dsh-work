import { hostPlatform } from "./host-platform.js";
import { memoryRoute } from "./memory-http.js";
import { unseenTodoCount } from "./work-progress.js";
import { navigationProjects } from "./navigation.js";
import { workSnapshot, createSnapshotResponder } from "./work-snapshot.js";
import { documentSpaces, listDocuments } from "./documents.js";
import { binaryRoute, projectRoute } from "./project-http.js";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { Workbench } from "./workbench.js";
import { text, cloudBase } from "./validation.js";
import { IntegrationError, rows } from "./hiklink.js";
import { emptyState } from "./store.js";
import { CastError } from "./cast-package.js";
import { portableCastStatus } from "./cast-portable.js";
import type { PluginUpdates } from "./plugin-updates.js";
import type { CodexRuntime } from "./codex-runtime.js";

const network = z.enum([
  "blue",
  "red",
  "test-blue",
  "test-red",
  "moa",
  "moa-test",
]);
const ids = z.array(text).min(1).max(100);
const schedule = z
  .object({
    title: text,
    calendarNo: text,
    start: z.string().regex(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/),
    end: z.string().regex(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/),
    location: z.string().max(300),
    attendees: z.string().max(1000),
    description: z.string().max(5000),
  })
  .strict();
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
  const sendSnapshot=createSnapshotResponder();
  const previews = new Map<string, { args: string[]; expires: number }>();
  return async (req: IncomingMessage, res: ServerResponse) => {
    const requestUrl = new URL(req.url ?? "/", "http://localhost");
    const path = requestUrl.pathname.replace(
      /^\/amr-test-work(?=\/|$)/,
      "/hikwork",
    );
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (access) {
      const rejection = access(req);
      if (rejection) {
        res.setHeader("Content-Type","application/json; charset=utf-8");
        res.writeHead(rejection);
        res.end(JSON.stringify({error:rejection===401 ? "DSH 登录已失效，请刷新页面重新连接。" : "当前 DSH 连接无权访问工作台。"}));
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
      if (
        await binaryRoute(workbench, route, req, res, packageRoot, requestUrl)
      )
        return;
      const input = read ? {} : await body(req);
      if (route.startsWith("codex-runtime/")) {
        if (!codexRuntime) throw Error("请从 DSH 打开 Codex 运行设置");
        if (read && route === "codex-runtime/status") result = await codexRuntime.status();
        else if (!read && route === "codex-runtime/detect") { z.object({}).strict().parse(input); result = await codexRuntime.status(true); }
        else if (!read && route === "codex-runtime/retry") result = await codexRuntime.configureRetry(input);
        else if (!read && route === "codex-runtime/wait-status") result = { active: codexRuntime.hasWait(z.object({ id: z.string().uuid() }).strict().parse(input).id) };
        else if (!read && route === "codex-runtime/stop-wait") result = codexRuntime.stopWait(z.object({ id: z.string().uuid() }).strict().parse(input).id);
        else if (!read && route === "codex-runtime/install") { z.object({}).strict().parse(input); result = await codexRuntime.install(); }
        else if (!read && route === "codex-runtime/configure") result = await codexRuntime.configure(input);
        else throw Error("不支持的 Codex 设置操作");
      }
      else if (route.startsWith("updates/")) {
        if (!updates) throw new Error("请从 DSH 打开插件更新");
        if (read && route === "updates/status") result = updates.snapshot();
        else if (!read && route === "updates/check") { z.object({}).strict().parse(input); await updates.check(true); result = updates.snapshot(); }
        else if (!read && route === "updates/install") result = updates.begin(z.object({version:z.string().min(1).max(40).optional()}).strict().parse(input).version);
        else throw new Error("不支持的更新操作");
      }
      else if (read && route === "navigation")
        result = {
          account: workbench.s.account ? {username:workbench.s.account.username} : undefined,
          newTodos: workbench.s.account ? unseenTodoCount(workbench.s) : 0,
          botAuthenticated: Boolean(workbench.s.account && workbench.bots.authenticated(workbench.s.account.username)),
          projects: navigationProjects(workbench.s),
          update: updates?.snapshot(),
        };
      else if (read && route === "state")
        result = {
          ...workSnapshot(workbench.s.account ? workbench.s : emptyState(),String(req.headers["x-hikwork-view"] ?? "todos"), run => workbench.workerWaits.isWaiting(run)),
          controllerWorkerCount: workbench.s.account && workbench.controller.project ? workbench.workerWaits.occupied(workbench.controller.project.id) : 0,
          workProgress: workbench.progress,
          backgroundActivity: workbench.controller.backgroundActivity,
          controllerActivities: workbench.controller.currentActivities,
          // Only the messages overview renders the reply queue. Unscoped API callers retain the full status.
          replyActivity: !req.headers["x-hikwork-view"] || req.headers["x-hikwork-view"] === "messages"
            ? workbench.controller.unanswered.activity : undefined,
          bots: workbench.s.account
            ? workbench.s.bots.map(({ avatarUrl, ...b }) => ({
                ...b,
                avatarAvailable: Boolean(avatarUrl || b.avatarId),
              }))
            : [],
          handoff: workbench.s.account ? workbench.handoff?.status : undefined,
          hostAvailable: workbench.host.available,
          cloudConnected: Boolean(workbench.s.account && workbench.cloud.base),
          mode: "live",
          platform: hostPlatform.platform,
          arch: hostPlatform.arch,
          botAuthenticated: Boolean(
            workbench.s.account &&
              workbench.bots.authenticated(workbench.s.account.username),
          ),
          downloads: workbench.s.account
            ? await workbench.files.list(workbench.s.account.username, false)
            : [],
        };
      else if (read && route === "cast/portable-status")
        result = portableCastStatus();
      else if (read && route === "catalog")
        result = {
          projects: await workbench.localProjects(),
          models: await workbench.host.models(),
        };
      else if (!read && route === "login") {
        const v = z
          .object({
            username: text,
            password: z.string().max(500).default(""),
            network,
            token: z.string().max(10000).optional(),
            cloudBase: z.string().max(500).optional(),
            dshCredential: z.string().min(1).max(10000).optional(),
          })
          .strict()
          .parse(input);
        if (!v.password && !v.token) throw new Error("请输入 OA 密码");
        await workbench.login(
          v.username,
          v.password,
          v.network,
          v.token,
          v.cloudBase ? cloudBase(v.cloudBase) : undefined,
          v.dshCredential,
        );
        result = { ok: true };
      } else if (!read && route === "logout") {
        await workbench.logout();
        previews.clear();
        result = { ok: true };
      } else {
        workbench.requireLogin();
        const advanced = route.startsWith("memory/") || route === "platforms"
          ? await memoryRoute(workbench, route, read, input) : await projectRoute(workbench, route, read, input);
        if (advanced !== undefined) result = advanced;
        else if (!read && route === "sync") {
          void workbench.sync();
          result = { ok: true };
        } else if (!read && route === "pause") {
          const v = z.object({ paused: z.boolean() }).strict().parse(input);
          await workbench.setPaused(v.paused);
          result = { ok: true };
        } else if (!read && route === "unbind") {
          await workbench.unbind(
            z.object({ chatId: text }).parse(input).chatId,
          );
          result = { ok: true };
        } else if (!read && route === "history") {
          const v = z
            .object({
              chatId: text,
              aroundSeq: z.number().int().positive().optional(),
            })
            .strict()
            .parse(input);
          const messages = await workbench.history(v.chatId, v.aroundSeq, undefined, true);
          for (const m of messages)
            if (m.attachment)
              workbench.files.register(
                workbench.s.account!.username,
                m.attachment,
              );
          result = messages;
        } else if (!read && route === "execute") {
          const v = z.object({ ids, targets: z.record(text, z.uuid()).optional() }).strict().parse(input);
          await workbench.execute(v.ids, v.targets);
          result = { ok: true };
        } else if (!read && route === "dismiss") {
          const v = z.object({ ids }).strict().parse(input);
          await workbench.dismiss(v.ids);
          result = { ok: true };
        } else if (!read && route === "reply") {
          const v = z
            .object({ id: text, text: z.string().min(1).max(8000) })
            .strict()
            .parse(input);
          await workbench.send(v.id, v.text);
          result = { ok: true };
        } else if (!read && route === "cloud/connect") {
          const v = z
            .object({
              base: text,
              token: z.string().min(1).max(10000),
              auth: z.enum(["bearer", "cookie"]).default("bearer"),
            })
            .strict()
            .parse(input);
          result = await workbench.serial(async () => {
            workbench.requireLogin();
            const catalog = await workbench.cloud.connect(
              v.base,
              v.token,
              v.auth,
              workbench.s.account!.username,
            );
            await workbench.reconnectGateways();
            workbench.s.cloudUrl = workbench.cloud.base;
            await workbench.store.save();
            workbench.memory.associate();
            return catalog;
          });
        } else if (read && route === "cloud/catalog")
          result = await workbench.cloud.catalog();
        else if (!read && route === "office/list") {
          const v = z
            .object({
              kind: z.enum([
                "calendar",
                "meetings",
                "documents",
                "calendars",
                "free",
              ]),
              start: z.string().max(30).optional(),
              end: z.string().max(30).optional(),
              query: z.string().max(200).default(""),
              folder: z.string().max(200).default(""),
              space: z.enum(documentSpaces).default("my"),
              page: z.number().int().min(1).max(1000).default(1),
            })
            .strict()
            .parse(input);
          if (
            ["calendar", "meetings", "free"].includes(v.kind) &&
            (!v.start || !v.end)
          )
            throw new Error("请选择起止时间");
          if (v.kind === "documents") {
            result = await listDocuments(workbench, v);
          } else {
            const args =
              v.kind === "calendars"
                ? ["cal", "sync"]
                : v.kind === "free"
                  ? [
                      "cal",
                      "free",
                      "--user",
                      v.query,
                      "--start",
                      v.start!,
                      "--end",
                      v.end!,
                    ]
                  : [
                      ...(v.kind === "meetings"
                        ? ["meeting", "list"]
                        : ["cal", "list-all"]),
                      "--start",
                      v.start!,
                      "--end",
                      v.end!,
                    ];
            const payload = await workbench.cli.call(args);
            const items = rows(payload);
            result = {
              items,
              total:
                typeof payload.data?.total === "number"
                  ? payload.data.total
                  : undefined,
            };
          }
        } else if (!read && route === "office/preview") {
          const v = schedule.parse(input);
          if (
            Date.parse(v.start.replace(" ", "T") + "+08:00") >=
            Date.parse(v.end.replace(" ", "T") + "+08:00")
          )
            throw new Error("结束时间应晚于开始时间");
          const id = randomUUID();
          previews.set(id, {
            expires: Date.now() + 300000,
            args: [
              "cal",
              "add",
              "--title",
              v.title,
              "--calendar-no",
              v.calendarNo,
              "--start",
              v.start,
              "--end",
              v.end,
              "--location",
              v.location,
              "--attendees",
              v.attendees,
              "--description",
              v.description,
            ],
          });
          result = { id, summary: v };
        } else if (!read && route === "office/commit") {
          const { id } = z.object({ id: z.uuid() }).parse(input);
          result = await workbench.serial(async () => {
            workbench.requireLogin();
            const preview = previews.get(id);
            if (!preview || preview.expires < Date.now())
              throw new Error("预约预览已过期，请重新核对");
            previews.delete(id);
            return workbench.cli.call(preview.args);
          });
        } else if (read && route === "cast/status") {
          result = workbench.wondercast.status();
        } else if (!read && (route === "cast/start" || route === "cast/download-online")) {
          z.object({}).strict().parse(input);
          const user = {
            userName: workbench.s.account?.username || "用户",
            shortName: workbench.s.account?.username || "user",
          };
          result = route === "cast/download-online"
            ? await workbench.wondercast.downloadAndOpen(user)
            : await workbench.wondercast.openProjection(user);
        } else {
          res.statusCode = 404;
          result = { error: "操作不存在" };
        }
      }
      if(read && ["state","navigation"].includes(route))sendSnapshot(req,res,result);
      else res.end(JSON.stringify(result));
    } catch (e) {
      res.statusCode =
        e instanceof CastError
          ? e.code === "MISSING_PACKAGE" ? 422 : e.code === "UNSUPPORTED_PLATFORM" ? 400 : e.code === "GITLAB_AUTH" ? 403 : 409
          : e instanceof IntegrationError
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
          ...(e instanceof CastError ? { code: e.code, missingPackage: e.code === "MISSING_PACKAGE" } : {}),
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
