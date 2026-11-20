import { browseMemory, memoryQuery } from "./controller-memory-browser.js";
import { canLinkMemory, matchProjectMemories, projectKey } from "./project-memory-match.js";
import { inspectProjectRepositories } from "./project-repository.js";
import { canClarifyTodo, canResumeInvestigation, settledInvestigation } from "./todo-tracking.js";
import { randomUUID } from "node:crypto";
import { readRemoteCommitEvidence } from "./project-evidence.js";
import { availableEvidence } from "./project-activity.js";
import { consolidateCoordination } from "./todo-coordination.js";
import { recordTodoAnswer } from "./todo-answers.js";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import mime from "mime";
import { MAX_CONTROLLER_CONCURRENCY } from "./controller-concurrency.js";
import type { Workbench } from "./workbench.js";
import { targetSchema, text, cloudBase, policySchema } from "./validation.js";
import { dispatchRuleSchema } from "./controller-schema.js";
import { rows } from "./hiklink.js";
import { controllerTranscript, controllerSegments } from "./controller-transcript.js";
import { assertTodoTransition, applyTodoTransition } from "./controller-closure.js";
import { portableCastContent, PORTABLE_CAST } from "./cast-portable.js";

export async function projectRoute(
  w: Workbench,
  route: string,
  read: boolean,
  input: unknown,
) {
  if (!read && route==="controller/link-memory") {
    w.requireLogin();
    const {targetId,key}=z.object({targetId:text,key:z.string().max(1024)}).strict().parse(input);
    return w.serial(async()=>{
      const cloud=w.handoff, target=w.s.projects.find(p=>p.id===targetId && !p.controller && p.target.kind==="local");
      const row = cloud?.view?.projects.find(p => p.key === key);
      if (!cloud || cloud.status.phase !== "standby" || !target || !row) throw Error("请在主控停止时选择云端记忆和本地项目");
      await inspectProjectRepositories([target], true);
      if (cloud.status.phase !== "standby" || cloud.view?.projects.find(p => p.key === key) !== row)
        throw Error("云端主控或记忆已变化，请刷新后重试");
      if (!canLinkMemory(target, row)) throw Error("仓库或项目子目录不一致，无法关联这份记忆");
      const { matches } = matchProjectMemories(w.s.projects, cloud.view.projects);
      if (w.s.projects.some(p => !p.controller && p !== target && (projectKey(p) === key || matches.get(p.id)?.key === key))) throw Error("这份记忆已关联其他项目");
      target.memorySourceKey = key;
      target.memoryRestorePending = true;
      await w.store.save();
      return {ok:true};
    });
  }
  if (!read && route === "controller/memory-browse") {
    w.requireLogin();
    const { owner, query } = z.object({ owner: text, query: memoryQuery }).strict().parse(input);
    const handoff = w.handoff;
    if (!handoff) throw Error("当前工作台未连接主控协调服务");
    if (w.s.account?.username !== owner) throw Error("登录账号已切换");
    if (query.part === "index" || !handoff.view) await handoff.refresh();
    if (w.s.account?.username !== owner || handoff !== w.handoff) throw Error("登录账号已切换");
    return handoff.view ? browseMemory(handoff.view, query, handoff.status.revision) : null;
  }
  if (!read && ["controller/start","controller/stop","controller/cloud-memory"].includes(route)) {
    w.requireLogin();
    z.object({}).strict().parse(input);
    if (!w.handoff) throw Error("当前工作台未连接主控协调服务");
    if (route === "controller/cloud-memory") {
      await w.handoff.refresh();
      const data=w.handoff.view;
      if(!data) return null;
      return {preferences:data.preferences,memories:data.memories,projects:data.projects,rounds:data.rounds,
        completed:data.triaged.length,partial:data.partial && {offset:data.partial.offset,total:data.partial.total}};
    }
    if (route === "controller/start") await w.handoff.start();
    else await w.handoff.stop();
    return w.handoff.status;
  }
  if (!read && route === "sessions/harness") {
    const { sessionId } = z.object({ sessionId: z.string().regex(/^[\w-]{1,256}$/) }).strict().parse(input);
    return { selection: await w.host.conversationHarness?.(sessionId) ?? null };
  }
  if (!read && route === "sessions/harness/files") {
    const file = z.object({ attachmentId: z.string().regex(/^sha256:[a-f0-9]{64}$/), bytes: z.number().int().nonnegative(),
      name: z.string().min(1).max(255).regex(/^[^/\\\x00-\x1f]+$/).refine(name => name !== "." && name !== "..") });
    const { sessionId, files } = z.object({ sessionId: z.string().regex(/^[\w-]{1,256}$/), files: z.array(file).max(100) }).strict().parse(input);
    return { paths: await w.host.codexFilePaths?.(sessionId, files) ?? [] };
  }
  if (!read && route === "sessions/harness/select") {
    const { sessionId, harness } = z.object({ sessionId: z.string().regex(/^[\w-]{1,256}$/), harness: z.enum(["dsh", "codex"]) }).strict().parse(input);
    if (!w.host.selectConversationHarness) throw Error("当前宿主不支持对话 CLI 切换");
    return { selection: await w.host.selectConversationHarness(sessionId, harness) };
  }
  if(!read && route==="controller/segments")return controllerSegments(w,z.object({before:text.optional()}).strict().parse(input).before);
  if (!read && route === "controller/transcript") return controllerTranscript(w,z.object({
    before:z.object({sessionId:text,entryId:text.optional()}).strict().optional(),excludeSessionId:text.optional(),
  }).strict().parse(input));
  if (read) return;
  if (route === "todos/consolidate-coordination") return consolidateCoordination(w,input);
  if (route === "todos/check-resolution") {
    const {id,...check}=z.object({id:text,text:text.max(1000),correctsAt:z.number().int().positive(),projectId:text,
      evidenceId:z.string().regex(/^origin:[0-9a-f]{40}$/),file:text.max(500),query:text.max(80)}).strict().parse(input);
    const current=()=>{
      w.requireLogin();
      const todo=w.s.todos.find(t=>t.id===id);const project=w.s.projects.find(p=>p.id===check.projectId);
      const row=availableEvidence(project?.activity,"remote").find(row=>row.id===check.evidenceId);
      if(!todo || !project || !row || todo.projectId!==project.id || todo.controllerId!==w.controller.project?.id || !w.controller.project?.controller?.enabled ||
        todo.autoAdvance===false || w.s.paused || w.isTodoBlocked(todo) || !canClarifyTodo(todo,w.s.runs) ||
        !todo.questionResolutions?.some(q=>q.text===check.text && q.at===check.correctsAt)) throw Error("原结论、活动事项或登记项目证据已变化");
      return {todo,project,row};
    };
    const {project,row}=current();
    await readRemoteCommitEvidence(project,row,w.controllerSignal,{file:check.file,query:check.query});
    return w.serial(async()=>{
      const {todo}=current();
      todo.resolutionCheck=check;
      await w.store.save();
      return {ok:true};
    });
  }
  if (route === "todos/track-resolution") {
    const {id} = z.object({id:text}).strict().parse(input);
    return w.serial(async () => {
      w.requireLogin();
      const t = w.s.todos.find(t => t.id === id), c = w.controller.project;
      if (!t || !c?.controller?.enabled || c.controller.autoProgress === "off" || t.controllerId !== c.id ||
          w.s.paused || w.isTodoBlocked(t) || t.autoAdvance === false ||
          !w.s.projects.some(p => p.id === t.projectId && p.target.kind === "local"))
        throw Error("事项或目标项目状态已变化，请刷新");
      if (t.state === "tracking") return {ok:true};
      if (!settledInvestigation(t)) throw Error("仅已完成的项目调查可以跟踪后续修复");
      t.state = "tracking";
      w.event("triage","原调查继续跟踪项目修复",t.title,t.projectId);
      await w.store.save();
      return {ok:true};
    });
  }
  if (route === "todos/confirm-merge") {
    const {id,requestId,...target}=z.object({id:text,requestId:z.uuid(),projectId:text,url:text,branch:text,targetBranch:text,commit:z.string().regex(/^[a-f0-9]{40,64}$/i)}).strict().parse(input);
    await w.merges.approve(id,requestId,target);
    return {ok:true};
  }
  if (route === "todos/retry-merge-validation") {
    const {id,commit}=z.object({id:text,commit:z.string().regex(/^[a-f0-9]{40,64}$/i)}).strict().parse(input);
    await w.merges.retryVerification(id,commit);
    return {ok:true};
  }
  if (route === "todos/transition") {
    const v = z.object({ id: text, kind: z.enum(["close", "reopen"]), reason: text.max(1000).optional() }).strict().parse(input);
    return w.serial(async () => {
      w.requireLogin();
      const t = w.s.todos.find(t => t.id === v.id);
      if (!t) throw new Error("事项不存在");
      assertTodoTransition(w.s, t, v.kind);
      applyTodoTransition(t, { kind: v.kind, reason: v.reason ?? (v.kind === "close" ? "用户关闭事项，必要时可重开" : "用户重开事项，继续核对"), messageIds: [] }, "user");
      w.event("triage", v.kind === "close" ? "已关闭事项" : "已重开事项", t.title, t.projectId);
      await w.store.save();
      return { ok: true };
    });
  }
  if (route === "chats/block") {
    const v = z.object({ chatId: text, blocked: z.boolean() }).strict().parse(input);
    await w.setChatBlocked(v.chatId, v.blocked);
    return { ok: true };
  }
  if (route === "todos/auto-progress") {
    const v = z.object({ ids:z.array(text).min(1).max(100), enabled:z.boolean() }).strict().parse(input);
    await w.setTodoAutoProgress(v.ids, v.enabled);
    return {ok:true};
  }
  if (route === "todos/seen") {
    const { ids, owner } = z.object({ ids: z.array(text).max(1000), owner: text }).strict().parse(input);
    return w.serial(async () => {
      w.requireLogin();
      if (w.s.account!.username !== owner) throw new Error("账号已变化，请刷新后重试");
      const present = new Set(w.s.todos.map(t => t.id));
      w.s.seenTodoIds = [...new Set([...(w.s.seenTodoIds ?? []), ...ids])].filter(id => present.has(id));
      await w.store.save();
      return { ok: true };
    });
  }
  if (route === "messages/send") {
    const v = z.object({chatId:text, requestId:z.uuid(), content:z.string().trim().min(1).max(8000),
      quote:z.object({chatId:text,seq:z.number().int().positive()}).strict().optional(),
      reply:z.object({id:text, text:z.string().max(8000)}).strict().optional()}).strict().parse(input);
    return w.sendMessage(w.s.account!.username, v.chatId, v.requestId, {text:v.content, reply:v.reply, quote:v.quote});
  }
  if (route === "controller/message-priority") {
    const {ids}=z.object({ids:z.array(text).min(1).max(8)}).strict().parse(input);
    await w.controller.prioritizeMessages(ids);
    return {ok:true,messageIds:ids};
  }
  if (route === "controller/todo-priority") {
    const {ids}=z.object({ids:z.array(text).min(1).max(8)}).strict().parse(input);
    await w.controller.prioritizeTodos(ids);
    return {ok:true,todoIds:ids};
  }
  if (route === "controller/configure") {
    const project = await w.controller.configure(
      z
        .object({
          provider: text,
          model: text,
          reasoningEffort: text.optional(),
          workModels: z.object({
            messages: z.object({provider:text,model:text,reasoningEffort:text.optional()}).strict().optional(),
            review: z.object({provider:text,model:text,reasoningEffort:text.optional()}).strict().optional(),
            replies: z.object({provider:text,model:text,reasoningEffort:text.optional()}).strict().optional(),
          }).strict().optional(),
          enabled: z.boolean(),
          autoReplyEnabled: z.boolean().optional(),
          autoProgress: z.enum(["off", "investigate", "execute"]).optional(),
          intervalSeconds: z.number().int().min(30).max(3600),
          maxWorkers: z.number().int().min(1).max(10).default(3),
          messageConcurrency: z.number().int().min(1).max(MAX_CONTROLLER_CONCURRENCY).optional(),
          reviewConcurrency: z.number().int().min(1).max(MAX_CONTROLLER_CONCURRENCY).optional(),
          replyConcurrency:z.number().int().min(1).max(MAX_CONTROLLER_CONCURRENCY).optional(),
          preferences: z.string().max(10000),
          rules: z.array(dispatchRuleSchema).max(30),
        })
        .strict()
        .parse(input),
    );
    void w.controller.initialize().then(() => w.sync()).catch(e => {
      w.event("triage", "主控启动失败", e.message);
      void w.store.save();
    });
    return project;
  }
  if (route === "controller/clarify") {
    const v = z.object({ id: text, answer: text.max(8000), requestId: z.uuid().optional(),
      questions: z.array(z.string()).max(8).optional() }).strict().parse(input);
    return w.serial(async () => {
      w.requireLogin();
      const controller = w.controller.project;
      const item = w.s.todos.find(t => t.id === v.id);
      if (!controller || !item || (item.controllerId && item.controllerId !== controller.id))
        throw new Error("主控不可用或待办状态已变化，请刷新后重试");
      const prior = item.answers?.find(a => a.id === v.requestId);
      if (prior) {
        if (prior.text !== v.answer) throw new Error("本次补充编号已用于其他回答");
        await w.store.save();
        return {ok:true};
      }
      if (!canClarifyTodo(item,w.s.runs))
        throw new Error("事项仍有执行需核对或状态已变化，请刷新后重试");
      if (v.questions && JSON.stringify(v.questions) !== JSON.stringify(item.questions ?? []))
        throw new Error("待回答的问题已更新，请核对后再提交");
      item.controllerId = controller.id;
      item.requestMessageIds ??= [...item.messageIds];
      item.requestAction ??= item.action;
      const resume = canResumeInvestigation(item,w.s.runs);
      recordTodoAnswer(item,v.requestId ?? randomUUID(),v.answer,Date.now());
      if (resume) {item.state = "pending";if(item.progression)delete item.progression.errorKind;}
      await w.store.save();
      if (controller.controller?.enabled && !w.s.paused && item.autoAdvance !== false)
        void w.controller.advance().catch(() => {}); // The periodic supervisor retries from the saved answer.
      return {ok:true};
    });
  }
  if (route === "controller/dispatch" || route === "controller/associate") {
    const v = z
      .object({ id: text, targetProjectId: z.uuid() })
      .strict()
      .parse(input);
    if (route === "controller/associate") await w.associateControllerTodo(v.id, v.targetProjectId);
    else await w.dispatchController(v.id, v.targetProjectId);
    return { ok: true };
  }
  const idSchema = z.object({ id: z.uuid() }).strict();
  if (route === "projects/remove") {
    await w.removeProject(idSchema.parse(input).id);
    return { ok: true };
  }
  if (route === "projects/create")
    return w.createProject(
      z
        .object({
          id: z.uuid(),
          target: targetSchema,
          chatIds: z.array(text).max(100),
          provider: text,
          model: text,
          reasoningEffort: text.optional(),
          harness: z.enum(["dsh", "codex"]).optional(),
        })
        .strict()
        .parse(input),
    );
  if (route === "projects/assistant") {
    const v = z
      .object({
        id: z.uuid(),
        name: text.max(120),
        provider: text,
        model: text,
        reasoningEffort: text.optional(),
        harness: z.enum(["dsh", "codex"]).optional(),
      })
      .strict()
      .parse(input);
    await w.updateAssistant(v.id, v.name, v.provider, v.model, v.reasoningEffort, v.harness);
    return { ok: true };
  }
  if (route === "projects/policies") {
    const v = z
      .object({ id: z.uuid(), policies: z.array(policySchema).max(30) })
      .strict()
      .parse(input);
    await w.updatePolicies(v.id, v.policies);
    return { ok: true };
  }
  if (route === "projects/associate") {
    const v = z
      .object({ id: z.uuid(), chatIds: z.array(text).min(1).max(100) })
      .strict()
      .parse(input);
    await w.associateProject(v.id, v.chatIds);
    return { ok: true };
  }
  if (route === "projects/bot") {
    const v = z
      .object({
        id: z.uuid(),
        channelId: text,
        rebind: z.boolean().default(false),
      })
      .strict()
      .parse(input);
    return w.bindBot(v.id, v.channelId, v.rebind);
  }
  if (route === "projects/unbind-bot") {
    await w.unbindBot(idSchema.parse(input).id);
    return { ok: true };
  }
  if (route === "bots/sync") return { items: await w.syncBots() };
  if (route === "bots/create")
    return {
      item: await w.createBot(
        z
          .object({ name: text.max(128) })
          .strict()
          .parse(input).name,
      ),
    };
  if (route === "bots/cloud-sync") {
    // MOA authentication for the platform is session-scoped. The local client never sends its MOA token to the platform.
    z.object({}).strict().parse(input);
    const result = await w.bots.cloudSync();
    await w.syncBots();
    return result;
  }
  if (route === "files/download")
    return w.files.download(
      w.s.account!.username,
      z.object({ key: text }).strict().parse(input).key,
    );
  if (route === "files/open") {
    const v = z
      .object({ key: text, folder: z.boolean().default(false) })
      .strict()
      .parse(input);
    return w.files.reveal(w.s.account!.username, v.key, v.folder);
  }
  if (route === "office/root") {
    const v = z
      .object({ token: text.max(200), name: text.max(100) })
      .strict()
      .parse(input);
    rows(
      await w.bots.documentCommand(w.s.account!.username, w.cli, [
        "doc",
        "list",
        "--folder-token",
        v.token,
      ]),
    );
    w.s.documentRoot = v;
    await w.store.save();
    return { ok: true };
  }
}
export async function binaryRoute(
  w: Workbench,
  route: string,
  req: IncomingMessage,
  res: ServerResponse,
  root: string,
  url: URL,
) {
  if (route === "cast/portable-download" && req.method === "GET") {
    const bytes=await portableCastContent(w.store.root,join(root,"dist",PORTABLE_CAST.fileName));
    res.setHeader("Content-Type","application/octet-stream");
    res.setHeader("Content-Length",bytes.length);
    res.setHeader("Content-Disposition",'attachment; filename="'+PORTABLE_CAST.fileName+'"');
    res.end(bytes);
    return true;
  }
  if (route === "files/content" && req.method === "GET") {
    w.requireLogin();
    const owner = w.s.account!.username;
    const result = await w.files.content(owner, text.parse(url.searchParams.get("key")));
    if (w.s.account?.username !== owner) throw new Error("账号已变化，请重新下载");
    res.setHeader("Content-Type", mime.getType(result.name) ?? "application/octet-stream");
    res.setHeader("Content-Length", result.bytes.length);
    res.setHeader("Content-Disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(result.name).replaceAll("'", "%27"));
    res.end(result.bytes);
    return true;
  }
  if (route === "messages/send-file" && req.method === "POST") {
    w.requireLogin();
    const owner = w.s.account!.username;
    const chatId = text.parse(url.searchParams.get("chatId"));
    const requestId = z.uuid().parse(url.searchParams.get("requestId"));
    const name = text.max(200).parse(url.searchParams.get("name"));
    const kind = z.enum(["file", "image"]).parse(url.searchParams.get("kind") ?? "file");
    w.requireSendableChat(chatId);
    const result = await w.files.withLocalCopy(req, owner, name,
      (path,digest) => w.sendMessage(owner,chatId,requestId,{path,digest,kind}));
    res.end(JSON.stringify(result));
    return true;
  }
  if (route === "files/upload" && req.method === "POST") {
    w.requireLogin();
    const folder = text.max(200).parse(url.searchParams.get("folder"));
    const name = text.max(200).parse(url.searchParams.get("name"));
    res.end(
      JSON.stringify(
        await w.files.upload(req, w.s.account!.username, folder, name),
      ),
    );
    return true;
  }
  if (route === "files/preview" && req.method === "GET") {
    w.requireLogin();
    const result = await w.files.preview(
      w.s.account!.username,
      text.parse(url.searchParams.get("key")),
    );
    res.setHeader("Content-Type", result.mime);
    res.end(result.bytes);
    return true;
  }
  if (route === "bots/avatar" && req.method === "GET") {
    w.requireLogin();
    const bot = w.s.bots.find(
      (b) => b.id === text.parse(url.searchParams.get("id")),
    );
    if (!bot) throw new Error("Bot 不存在");
    if (bot.avatarUrl) {
      const u = new URL(bot.avatarUrl);
      if (
        u.protocol !== "https:" ||
        !/(^|\.)hikvision\.com(?:\.cn)?$/.test(u.hostname)
      )
        throw new Error("头像地址不受支持");
      const response = await fetch(u, {
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error("头像读取失败");
      const mime = response.headers.get("content-type")?.split(";")[0];
      if (
        !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(
          mime ?? "",
        )
      )
        throw new Error("头像格式不受支持");
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const part of response.body as any) {
        size += part.length;
        if (size > 2 * 1024 * 1024) throw new Error("头像过大");
        chunks.push(part);
      }
      const bytes = Buffer.concat(chunks);
      res.setHeader("Content-Type", mime!);
      res.end(bytes);
      return true;
    }
    if (!bot.avatarId || bot.avatarId < 1 || bot.avatarId > 20) {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: "接口未提供头像" }));
      return true;
    }
    const avatar = bot.avatarId;
    res.setHeader("Content-Type", "image/png");
    res.end(await readFile(join(root, "assets/bot-avatars", avatar + ".png")));
    return true;
  }
  return false;
}
