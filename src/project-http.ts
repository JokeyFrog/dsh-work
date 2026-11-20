import { browseMemory, memoryQuery } from "./controller-memory-browser.js";
import { canLinkMemory, matchProjectMemories, projectKey } from "./project-memory-match.js";
import { inspectProjectRepositories } from "./project-repository.js";
import { canClarifyTodo, canResumeInvestigation, settledInvestigation } from "./todo-tracking.js";
import { randomUUID } from "node:crypto";
import { readRemoteCommitEvidence } from "./project-evidence.js";
import { availableEvidence } from "./project-activity.js";
import { consolidateCoordination } from "./todo-coordination.js";
import { recordTodoAnswer } from "./todo-answers.js";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { MAX_CONTROLLER_CONCURRENCY } from "./controller-concurrency.js";
import type { Workbench } from "./workbench.js";
import { targetSchema, text } from "./validation.js";
import { dispatchRuleSchema } from "./controller-schema.js";
import { controllerTranscript, controllerSegments } from "./controller-transcript.js";
import { assertTodoTransition, applyTodoTransition } from "./controller-closure.js";
import { portableCastContent, PORTABLE_CAST } from "./cast-portable.js";
import { projectSnapshot } from "./work-snapshot.js";

export async function projectRoute(
  w: Workbench,
  route: string,
  read: boolean,
  input: unknown,
) {
  // Decode a request only after matching a route. Removed binary endpoints must
  // not enter the JSON parser, even when called with their original payloads.
  const readInput = typeof input === "function" ? input as () => Promise<unknown> : () => input;
  if (!read && route==="controller/link-memory") {
    w.requireLogin();
    const {targetId,key}=z.object({targetId:text,key:z.string().max(1024)}).strict().parse(await readInput());
    return w.serial(async()=>{
      const cloud=w.platformHandoff, target=w.s.projects.find(p=>p.id===targetId && !p.controller && p.target.kind==="local");
      const row = cloud?.view?.projects.find(p => p.key === key);
      if (!cloud || cloud.status.phase !== "standby" || !target || !row) throw Error("请在主控停止时选择云端记忆和本地项目");
      await inspectProjectRepositories([target], true);
      if (cloud !== w.platformHandoff || cloud.status.phase !== "standby" || cloud.view?.projects.find(p => p.key === key) !== row)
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
    const { owner, query } = z.object({ owner: text, query: memoryQuery }).strict().parse(await readInput());
    const handoff = w.platformHandoff;
    if (!handoff) throw Error("当前工作台未连接主控协调服务");
    if (w.s.account?.username !== owner) throw Error("工作台用户已变化");
    const scope = w.memoryOwner;
    if (query.part === "index" || !handoff.view) await handoff.refresh();
    if (w.s.account?.username !== owner || handoff !== w.platformHandoff || scope !== w.memoryOwner) throw Error("工作台用户或平台身份已变化");
    return handoff.view ? browseMemory(handoff.view, query, handoff.status.revision) : null;
  }
  if (!read && ["controller/start","controller/stop","controller/cloud-memory"].includes(route)) {
    w.requireLogin();
    z.object({}).strict().parse(await readInput());
    const handoff = w.platformHandoff;
    if (!handoff) throw Error("当前工作台未连接主控协调服务");
    const scope = w.memoryOwner;
    if (route === "controller/cloud-memory") {
      await handoff.refresh();
      if (handoff !== w.platformHandoff || scope !== w.memoryOwner) throw Error("平台身份已变化");
      const data=handoff.view;
      if(!data) return null;
      return {preferences:data.preferences,memories:data.memories,projects:data.projects,rounds:data.rounds,
        completed:data.triaged.length,partial:data.partial && {offset:data.partial.offset,total:data.partial.total}};
    }
    if (route === "controller/start") await handoff.start();
    else await handoff.stop();
    if (handoff !== w.platformHandoff || scope !== w.memoryOwner) throw Error("平台身份已变化");
    return handoff.status;
  }
  if (!read && route === "sessions/harness") {
    const { sessionId } = z.object({ sessionId: z.string().regex(/^[\w-]{1,256}$/) }).strict().parse(await readInput());
    return { selection: await w.host.conversationHarness?.(sessionId) ?? null };
  }
  if (!read && route === "sessions/harness/files") {
    const file = z.object({ attachmentId: z.string().regex(/^sha256:[a-f0-9]{64}$/), bytes: z.number().int().nonnegative(),
      name: z.string().min(1).max(255).regex(/^[^/\\\x00-\x1f]+$/).refine(name => name !== "." && name !== "..") });
    const { sessionId, files } = z.object({ sessionId: z.string().regex(/^[\w-]{1,256}$/), files: z.array(file).max(100) }).strict().parse(await readInput());
    return { paths: await w.host.codexFilePaths?.(sessionId, files) ?? [] };
  }
  if (!read && route === "sessions/harness/select") {
    const { sessionId, harness } = z.object({ sessionId: z.string().regex(/^[\w-]{1,256}$/), harness: z.enum(["dsh", "codex"]) }).strict().parse(await readInput());
    if (!w.host.selectConversationHarness) throw Error("当前宿主不支持对话 CLI 切换");
    return { selection: await w.host.selectConversationHarness(sessionId, harness) };
  }
  if(!read && route==="controller/segments")return controllerSegments(w,z.object({before:text.optional()}).strict().parse(await readInput()).before);
  if (!read && route === "controller/transcript") return controllerTranscript(w,z.object({
    before:z.object({sessionId:text,entryId:text.optional()}).strict().optional(),excludeSessionId:text.optional(),
  }).strict().parse(await readInput()));
  if (read) return;
  if (route === "todos/consolidate-coordination") return consolidateCoordination(w, await readInput());
  if (route === "todos/check-resolution") {
    const {id,...check}=z.object({id:text,text:text.max(1000),correctsAt:z.number().int().positive(),projectId:text,
      evidenceId:z.string().regex(/^origin:[0-9a-f]{40}$/),file:text.max(500),query:text.max(80)}).strict().parse(await readInput());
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
    const {id} = z.object({id:text}).strict().parse(await readInput());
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
    const {id,requestId,...target}=z.object({id:text,requestId:z.uuid(),projectId:text,url:text,branch:text,targetBranch:text,commit:z.string().regex(/^[a-f0-9]{40,64}$/i)}).strict().parse(await readInput());
    await w.merges.approve(id,requestId,target);
    return {ok:true};
  }
  if (route === "todos/retry-merge-validation") {
    const {id,commit}=z.object({id:text,commit:z.string().regex(/^[a-f0-9]{40,64}$/i)}).strict().parse(await readInput());
    await w.merges.retryVerification(id,commit);
    return {ok:true};
  }
  if (route === "todos/transition") {
    const v = z.object({ id: text, kind: z.enum(["close", "reopen"]), reason: text.max(1000).optional() }).strict().parse(await readInput());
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
  if (route === "todos/auto-progress") {
    const v = z.object({ ids:z.array(text).min(1).max(100), enabled:z.boolean() }).strict().parse(await readInput());
    await w.setTodoAutoProgress(v.ids, v.enabled);
    return {ok:true};
  }
  if (route === "todos/seen") {
    const { ids, owner } = z.object({ ids: z.array(text).max(1000), owner: text }).strict().parse(await readInput());
    return w.serial(async () => {
      w.requireLogin();
      if (w.s.account!.username !== owner) throw new Error("账号已变化，请刷新后重试");
      const present = new Set(w.s.todos.map(t => t.id));
      w.s.seenTodoIds = [...new Set([...(w.s.seenTodoIds ?? []), ...ids])].filter(id => present.has(id));
      await w.store.save();
      return { ok: true };
    });
  }
  if (route === "controller/todo-priority") {
    const {ids}=z.object({ids:z.array(text).min(1).max(8)}).strict().parse(await readInput());
    await w.controller.prioritizeTodos(ids);
    return {ok:true,todoIds:ids};
  }
  if (route === "controller/configure") {
    const model = z.object({ provider: text, model: text, reasoningEffort: text.optional() }).strict();
    const input = z.object({
      ...model.shape,
      workModels: z.object({ messages: model.optional(), review: model.optional(), replies: model.optional() }).strict().optional(),
      enabled: z.boolean(),
      autoReplyEnabled: z.boolean().optional(),
      autoProgress: z.enum(["off", "investigate", "execute"]).optional(),
      intervalSeconds: z.number().int().min(30).max(3600),
      maxWorkers: z.number().int().min(1).max(10).default(3),
      messageConcurrency: z.number().int().min(1).max(MAX_CONTROLLER_CONCURRENCY).optional(),
      reviewConcurrency: z.number().int().min(1).max(MAX_CONTROLLER_CONCURRENCY).optional(),
      replyConcurrency: z.number().int().min(1).max(MAX_CONTROLLER_CONCURRENCY).optional(),
      preferences: z.string().max(10000),
      rules: z.array(dispatchRuleSchema).max(30),
    }).strict().parse(await readInput());
    // Old clients may still send these keys; they cannot re-enable messaging.
    const { messageConcurrency, replyConcurrency, workModels, ...settings } = input;
    const review = workModels?.review ?? w.controller.project?.controller?.workModels?.review;
    const project = await w.controller.configure({
      ...settings,
      autoReplyEnabled: false,
      rules: [],
      workModels: review ? { review } : {},
    });
    void w.controller.initialize().catch(e => {
      w.event("triage", "主控启动失败", e.message);
      void w.store.save();
    });
    return projectSnapshot(project);
  }
  if (route === "controller/clarify") {
    const v = z.object({ id: text, answer: text.max(8000), requestId: z.uuid().optional(),
      questions: z.array(z.string()).max(8).optional() }).strict().parse(await readInput());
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
      .parse(await readInput());
    if (route === "controller/associate") await w.associateControllerTodo(v.id, v.targetProjectId);
    else await w.dispatchController(v.id, v.targetProjectId);
    return { ok: true };
  }
  const idSchema = z.object({ id: z.uuid() }).strict();
  if (route === "projects/remove") {
    await w.removeProject(idSchema.parse(await readInput()).id);
    return { ok: true };
  }
  if (route === "projects/create") {
    const v = z.object({
      id: z.uuid(),
      target: targetSchema,
      provider: text,
      model: text,
      reasoningEffort: text.optional(),
      harness: z.enum(["dsh", "codex"]).optional(),
    }).strict().parse(await readInput());
    return projectSnapshot(await w.createProject({ ...v, chatIds: [] }));
  }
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
      .parse(await readInput());
    await w.updateAssistant(v.id, v.name, v.provider, v.model, v.reasoningEffort, v.harness);
    return { ok: true };
  }
}
export async function binaryRoute(
  w: Workbench,
  route: string,
  req: IncomingMessage,
  res: ServerResponse,
  root: string,
) {
  if (route === "cast/portable-download" && req.method === "GET") {
    const bytes=await portableCastContent(w.store.root,join(root,"dist",PORTABLE_CAST.fileName));
    res.setHeader("Content-Type","application/octet-stream");
    res.setHeader("Content-Length",bytes.length);
    res.setHeader("Content-Disposition",'attachment; filename="'+PORTABLE_CAST.fileName+'"');
    res.end(bytes);
    return true;
  }
  return false;
}
