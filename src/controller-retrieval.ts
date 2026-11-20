import { controllerAssistant } from "./controller-models.js";
import { clarificationPolicy, clarificationHistory } from "./clarification-policy.js";
import { AbortableCalls } from "./abortable-calls.js";
import { checkOwnerAttention } from "./controller-attention.js";
import { applyFollowup, currentQuestionTarget } from "./controller-followup.js";
import { awaitsAssessmentDecision } from "./todo-tracking.js";
import { controllerAuthority } from "./controller-authority.js";
import { controllerAutoReplyEnabled } from "./controller-reply-policy.js";
import { replyHistory } from "./reply-feedback.js";
import { ZodError } from "zod";
import { readMergeDiff, readRemoteCommitEvidence, readDevelopMergeHistory } from "./project-evidence.js";
import { availableEvidence, currentMergeDiff, type MergeDiff, type ProjectActivity } from "./project-activity.js";
import type { LifecycleEvent } from "./controller-lifecycle.js";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Workbench } from "./workbench.js";
import type { Message, Run, State, Todo, WorkProject } from "./types.js";
import { controllerFormatFeedback, contextRequestSchema, controllerResultSchema, evidenceCoverageSchema, todoIdentityReviewSchema, type ContextRequest, type ControllerResult } from "./controller-schema.js";
import { ControllerArchive } from "./controller-archive.js";
import { ControllerSessions } from "./controller-sessions.js";
import { activeMemories, communicationStyle, contextState, digest, relevance } from "./controller-context.js";
import { controllerMessagePolicies, canCreateControllerTodo, groupMessageCutoff, isBotMessage, originalMessage, plainTurnText } from "./message-context.js";
import { availableProjects } from "./controller-progression.js";
import { readControllerImages } from "./controller-images.js";
import {projectActivityContext,projectEvidenceIndex,addProjectEvidence} from "./project-context.js";
import {validateTodoTransitions} from "./controller-closure.js";
import { controllerMemoryServices, readControllerMemoryEvidence, wikiDocumentEvidence, type MemoryEvidence } from "./controller-memory.js";

class EvidenceLookupError extends Error {}
const activeReaders = new WeakMap<Workbench, AbortableCalls>();
export const retrievalCancellationPending = (w: Workbench) => !!activeReaders.get(w)?.cancelling;

// Resolve the same identity during evidence acquisition and again at publication.
export function matchingTodo(todos: Todo[], item: ControllerResult["items"][number], source?: Message) {
  const sameRequester = (t: Todo) => !!source && t.chatId === source.chatId && t.senderId === source.senderId;
  const match = item.todoId ? todos.find(t => t.id === item.todoId)
    : todos.find(t => sameRequester(t) && t.topic === item.topic) ?? todos.find(t => sameRequester(t) && t.title === item.title);
  return match?.consolidatedInto ? todos.find(t=>t.id===match.consolidatedInto) : match;
}

export function controllerItemSource(s: State, controllerId: string, incoming: Message[], item: ControllerResult["items"][number], evidence: Map<string,Message>) {
  if (!item.todoId) {
    const byId = new Map(incoming.map(m => [m.id, m]));
    for (const id of item.messageIds) {
      const message = byId.get(id);
      if (message && canCreateControllerTodo(s, message, controllerId)) return message;
    }
  }
  return evidence.get(item.messageIds[0]!);
}

function directTodoPreview(todo: Todo) {
  return {id: todo.id, title: todo.title, state: todo.state, questions: todo.questions?.slice(0, 2).map(q => q.slice(0, 160))};
}

// This is an evidence reader, not a topic classifier. Only the model decides
// whether a source concerns an existing todo or several independent requests.
export async function retrieveControllerRound(w: Workbench, p: WorkProject, messages: Message[], signal: AbortSignal, event?: LifecycleEvent) {
  const focused=messages.some(m=>contextState(p).messagePriority?.includes(m.id)) || !!event &&
    (event.kind==="run_result" || event.investigationPriority || !!contextState(p).todoPriority?.includes(event.todoId));
  const minutes = 30;
  const deadline = AbortSignal.timeout(minutes*60000);
  const bounded=AbortSignal.any([signal,deadline]);
  let readers=activeReaders.get(w);
  if(!readers){readers=new AbortableCalls();activeReaders.set(w,readers);}
  const key=(event?'review:':'message:')+(event?event.todoId:messages[0]!.chatId);
  try { return await readers.run(key,bounded,()=>readRound(w, p, messages, bounded, signal, focused ? 12 : 4, event)); }
  catch (error) {
    if (deadline.aborted && !signal.aborted) throw new Error(`主控回合取证超过 ${minutes} 分钟，入口保留待处理`, { cause: error });
    throw error;
  }
}

async function readRound(w: Workbench, p: WorkProject, messages: Message[], signal: AbortSignal, commitSignal: AbortSignal, expansionLimit: number, event?: LifecycleEvent) {
  const todo = event ? w.s.todos.find(t => t.id === event.todoId && t.controllerId === p.id && !w.isTodoBlocked(t)) : undefined;
  if (event && !todo) throw new Error("事项不存在或不可访问");
  const chatId = todo?.chatId ?? messages[0]!.chatId;
  const assistant = controllerAssistant(p, event ? "review" : "messages");
  const owner = w.s.account!.username, controller = p.controller!, sessions = new ControllerSessions(w, p);
  // Pending IM entries saved by older versions contain only the flattened body.
  // Refresh this batch before binding evidence versions; keep the actual entry ID.
  const legacy = messages.filter(m => !m.imType && m.id === m.chatId + ":" + m.seq &&
    m.chatId === chatId && (w.s.cursors[chatId] ?? 0) >= m.seq);
  if (legacy.length) {
    const seq = legacy[0]!.seq;
    const end = Math.max(...legacy.map(m => m.seq)), start = Math.min(...legacy.map(m => m.seq));
    const fresh = end - start < 100
      ? await w.history(chatId, seq, {before: seq - start, after: end - seq})
      : (await Promise.all(legacy.map(m => w.history(chatId, m.seq, {before: 0, after: 0})))).flat();
    signal.throwIfAborted();
    if (w.s.account?.username !== owner || w.s.paused || w.s.blockedChatIds?.includes(chatId))
      throw new Error("消息来源已变化");
    for (const old of legacy) {
      const row = fresh.find(m => m.id === old.id && m.senderId === old.senderId && m.text === old.text);
      if (!row?.imType) continue;
      old.imType = row.imType;
      if (row.quote) Object.assign(old, {quote: row.quote, attachment: row.attachment});
    }
    await w.store.save();
  }
  const imageBudget = { remaining: 8, bytesLeft: 20 * 1024 * 1024 };
  const archive = new ControllerArchive(p.assistant.path), versions = new Map<string, string>();
  // Downloads measure image size and add OCR. Bind the original message and attachment identity.
  const messageVersions = new Map<string,string>();
  const messageVersion = (m?: Message) => digest(m ? originalMessage(m) : null);
  const observeMessages = (rows: Message[]) => {
    const live = new Map(w.s.messages.map(m => [m.id,m]));
    for (const m of rows) if (!messageVersions.has(m.id)) messageVersions.set(m.id,messageVersion(live.get(m.id)));
  };
  observeMessages(messages);
  const previewVersions = new Map<string,string>();
  let checkPreviews = false;
  const projectSnapshots=new Map<string,string>();
  const runSnapshots=new Map<string,string>();
  const activityVersion=(activity:ProjectActivity|undefined)=>digest(activity?[activity.version,activity.sources,activity.unavailable,activity.requests,activity.checkedRequestIds]:null);
  const instructions = (await Promise.all([
    readFile(join(w.packageRoot, event ? "agent/controller-lifecycle.md" : "agent/controller.md"), "utf8"),
    readFile(join(w.packageRoot, "agent/controller-evidence.md"), "utf8"),
  ])).join("\n\n") + "\n\n" + clarificationPolicy;
  const ceiling = await sessions.budget(assistant, signal) - sessions.count(instructions) - 512;
  const limit = Math.min(24000, ceiling);
  const input = {
    memoryServices: Object.entries(controllerMemoryServices).map(([service, value]) => ({ service, tools: ["tools/list", ...value.tools] })),
    memoryEvidence: [] as MemoryEvidence[],
    contactClarifications: todo ? clarificationHistory(w.s,todo.senderId) : messages[0] ? clarificationHistory(w.s,messages[0].senderId) : [],
    authority: controllerAuthority,
    replyDelivery: controllerAutoReplyEnabled(w.s) ? "automatic" : "recommendation",
    assessmentDecisionRequired: !!todo && awaitsAssessmentDecision(todo,w.s.runs),
    resolutionEvidence: undefined as {id:string;summary:string}|undefined,
    projectActivities: {} as Record<string, ProjectActivity>,
    projectEvidenceCandidates: [] as {projectId:string;total:number;nextOffset?:number;items:ReturnType<typeof projectEvidenceIndex>["items"]}[],
    runCandidates: [] as {id:string;todoIds:string[];state:Run["state"];createdAt:number;hasResult:boolean}[],
    mergeDiffs: [] as MergeDiff[],
    todoIdentityReviews: [] as {todoId?:string;key:string;sameTodo:boolean;reason:string}[],
    deploymentNoticeDelivery: todo?.deploymentNotice?.replyId ? w.s.replies.find(r => r.id === todo.deploymentNotice!.replyId)?.state : undefined,
    mode: event ? "lifecycle-event" : "message-turn", event, owner, now: Date.now(), preferences: controller.preferences,
    communicationStyle: communicationStyle(controller.memories),
    newMessages: messages, history: [] as Message[], conversation: [],
    replyHistory: replyHistory(w.s, [chatId]),
    messagePolicies: controllerMessagePolicies(w.s, messages, p.id),
    existingTodos: [] as Todo[], todoCandidates: [] as object[],
    projects: [] as { id: string; name: string; preview?: string; description?: string; sources?: string[]; linkedToChat?: boolean }[],
    omittedProjectCandidates: 0,
    memories: [] as object[], workHistory: [] as Run[], roundSummaries: [] as object[], styleSamples: [] as Message[],
    chats: w.s.chats.filter(c => c.id === chatId).map(({ id, name, kind }) => ({ id, name, kind })),
    ownerAttentionChecks: [] as { needed: boolean; withinScope: boolean; questionsSupported: boolean; reviewSupported:boolean; reason: string }[],
    validationFeedback: [] as string[],
    retrieval: { remainingRounds: expansionLimit, responses: [] as { id: string; request: ContextRequest; count: number; nextOffset?: number; projectIds?: string[]; issue?: string }[] },
  };
  const privateText = !event && input.chats[0]?.kind === "direct" && messages.every(plainTurnText);
  const linked = new Set(input.messagePolicies.flatMap(policy => policy.updateTodoIds));
  if (!event) {
    if (input.chats[0]?.kind === "direct") {
      const recent=w.s.todos.filter(t=>t.controllerId===p.id && t.chatId!==chatId && t.state==="pending" && !t.feedbackOnly &&
        t.autoAdvance!==false && ["answer","summarize"].includes(t.action) && !w.isTodoBlocked(t) &&
        t.createdAt>=Date.now()-7*86400000 && w.s.chats.some(c=>c.id===t.chatId && c.kind==="direct"));
      input.todoCandidates.push(...recent.sort((a,b)=>b.createdAt-a.createdAt).slice(0,16)
        .map(({id,title,chatId,senderName})=>({id,title,chatId,senderName})));
    }
    input.todoCandidates.push(...w.s.todos.filter(t => t.feedbackOnly && linked.has(t.id)).map(t =>
      ({ id: t.id, title: t.title, feedbackOnly: true })));
  }
  // A service name need not resemble its repository name. Give discovery a bounded
  // catalog; full project reads are still required before scoring or dispatch.
  const catalog = await availableProjects(w);
  catalog.sort((a, b) => Number(b.chatIds.includes(chatId)) - Number(a.chatIds.includes(chatId)));
  for (const project of catalog) {
    input.projects.push({id:project.id, name:project.name, preview:project.description.slice(0,700),
      linkedToChat:project.chatIds.includes(chatId) || undefined});
    if (sessions.count(input.projects) > Math.min(3000,Math.floor(limit*.15))) {
      input.projects.pop(); input.omittedProjectCandidates++;
    }
  }
  const includeProfile = (project: typeof catalog[number]) => {
    input.projects = [...input.projects.filter(row => row.id !== project.id), project];
  };
  const resumes = new Map<string, number | undefined>([[chatId, w.s.chatResumedAt?.[chatId]]]);
  const ownerAnchor = (m: Message) => m.chatId === `bot:${p.id}` && m.senderId === owner && messages.some(source => source.id === m.id);
  const allowed = (m: Message) => ownerAnchor(m) || !isBotMessage(w.s, m) && !w.s.blockedChatIds?.includes(m.chatId) &&
    w.s.chats.some(c => c.id === m.chatId && ["direct", "group"].includes(c.kind)) &&
    (!w.s.chats.some(c => c.id === m.chatId && c.kind === "group") ||
      (input.existingTodos.some(t => t.chatId === m.chatId) || m.time >= groupMessageCutoff() && (m.chatId === chatId || canCreateControllerTodo(w.s, m, p.id))));
  const assertCurrent = (cancellation=signal) => {
    cancellation.throwIfAborted();
    if (w.s.account?.username !== owner || w.s.paused || p.controller !== controller || !w.s.projects.includes(p) || !controller.enabled)
      throw new Error("主控取证已取消");
    if (digest(input.replyHistory) !== digest(replyHistory(w.s, [chatId])))
      throw new Error("回复发送状态已变化，请重新核对本轮会话");
    for (const [id, resumed] of resumes) if (w.s.blockedChatIds?.includes(id) || w.s.chatResumedAt?.[id] !== resumed)
      throw new Error("取证来源的屏蔽状态已变化");
    for (const diff of input.mergeDiffs) {
      const activity = w.s.projects.find(project => project.id === diff.projectId)?.activity;
      if (!currentMergeDiff(activity, diff) && !currentMergeDiff(input.projectActivities[diff.projectId],diff))
        throw Error("取证使用的合入线索已变化");
    }
    const live = new Map(w.s.messages.map(m => [m.id,m]));
    for (const [id,version] of messageVersions) if (messageVersion(live.get(id)) !== version)
      throw Error("已读取的消息已变化，请重新取证");
    for (const [id,version] of versions) if (digest(w.s.todos.find(t => t.id === id) ?? null) !== version)
      throw Error("取证后待办状态已变化，重新读取后再处理");
    if (checkPreviews) for (const [id,version] of previewVersions) {
      const current = w.s.todos.find(t => t.id === id);
      if (!current || digest(directTodoPreview(current)) !== version)
        throw Error("首轮判断使用的待办摘要已变化，请重新核对");
    }
    for(const [id,version] of projectSnapshots)if(activityVersion(w.s.projects.find(project=>project.id===id)?.activity)!==version)
      throw Error("已读取的项目记录已变化，请重新取证");
    for(const [id,version] of runSnapshots)if(digest(w.s.runs.find(run=>run.id===id)??null)!==version)
      throw Error("已读取的执行记录已变化，请重新取证");
  };
  const checkBudget = () => {
    const estimated = sessions.count(input);
    contextState(p).lastBudget = { unit: "tokens", limit, ceiling, complexity: "standard", estimated, omitted: {} };
    if (estimated > limit) throw new Error("单条消息取证超过上下文预算，保留待处理；请缩小取证范围");
  };
  const addMessages = async (rows: Message[]) => {
    const known = new Set([...messages.map(m => m.id), ...input.history.map(m => m.id)]);
    const added = rows.filter(m => allowed(m) && !known.has(m.id));
    observeMessages(added);
    for (const row of added) {
      if (!row.attachment) continue;
      const cached = w.s.messages.find(m => m.attachment?.key === row.attachment!.key)?.attachment?.reading;
      if (cached) row.attachment.reading = cached;
    }
    for (const row of added) resumes.set(row.chatId, w.s.chatResumedAt?.[row.chatId]);
    input.history.push(...added);
    input.history.sort((a, b) => a.time - b.time || a.seq - b.seq);
    checkBudget();
    // The aggregate history preserves the existing per-round image cap.
    await readControllerImages(w, assistant, owner, messages, input.history, signal, imageBudget);
    checkBudget();
    assertCurrent();
  };
  const readEvidence = async (q: ContextRequest) => {
    assertCurrent();
    let count = 0, nextOffset: number | undefined, issue: string | undefined, projectIds: string[] | undefined;
    if (q.kind === "memory") {
      const { kind, ...query } = q;
      let row: MemoryEvidence;
      try { row = await readControllerMemoryEvidence(w, query, signal); }
      catch { assertCurrent(); throw new EvidenceLookupError("记忆中心 MCP 查询未成功；保留知识缺口，可稍后重试，不能把未取得的知识当作事实"); }
      assertCurrent();
      if (JSON.stringify(row.result).length > 96000 || sessions.count({ ...input, memoryEvidence: [...input.memoryEvidence, row] }) > limit)
        throw new EvidenceLookupError("知识证据超过本轮预算；请缩小检索范围、条数或正文行范围后补读");
      input.memoryEvidence.push(row); count = 1;
    } else if (q.kind === "around") {
      const m = [...messages, ...input.history].find(m => m.id === q.messageId) ?? w.s.messages.find(m => m.id === q.messageId && m.chatId === chatId && allowed(m));
      if (!m || !allowed(m)) throw new EvidenceLookupError("前后文必须围绕本轮已读取且可访问的消息");
      const rows = ownerAnchor(m) ? messages : await w.history(m.chatId, m.seq, { before: q.before, after: q.after });
      assertCurrent();
      const selected = [...new Map([...w.s.messages, ...rows].filter(r => r.chatId === m.chatId && r.seq >= m.seq - q.before && r.seq <= m.seq + q.after).map(r => [r.id, r])).values()].sort((a, b) => a.seq - b.seq).slice(-(q.before + q.after + 1));
      count = selected.filter(allowed).length;
      await addMessages(selected);
    } else if (q.kind === "todo") {
      const todo = w.s.todos.find(t => t.id === q.id && !w.isTodoBlocked(t));
      if (!todo) throw new EvidenceLookupError("待办不存在或不可访问");
      resumes.set(todo.chatId, w.s.chatResumedAt?.[todo.chatId]);
      versions.set(todo.id, digest(todo));
      const {answers,...currentTodo}=structuredClone(todo);
      input.existingTodos = [...input.existingTodos.filter(t => t.id !== todo.id), {answers,...currentTodo}];
      if(!event && todo.chatId!==chatId && w.s.chats.some(c=>c.id===todo.chatId && c.kind==="direct")){
        const originals=new Set(todo.requestMessageIds??todo.messageIds);
        await addMessages(w.s.messages.filter(m=>m.chatId===todo.chatId && originals.has(m.id)).slice(0,8));
      }
      const runs=w.s.runs.filter(r=>r.todoIds.includes(todo.id)).sort((a,b)=>b.createdAt-a.createdAt);
      const current=runs.find(r=>r.id===todo.runId)??runs[0];
      if(current && !input.workHistory.some(r=>r.id===current.id)){
        input.workHistory.push(structuredClone(current));runSnapshots.set(current.id,digest(current));
      }
      input.runCandidates=[...input.runCandidates.filter(r=>!r.todoIds.includes(todo.id)),...runs.slice(0,20).map(r=>({id:r.id,todoIds:r.todoIds,state:r.state,createdAt:r.createdAt,hasResult:!!r.result}))];
      const activity=todo.projectId?input.projectActivities[todo.projectId]:undefined;
      const live=todo.projectId?w.s.projects.find(project=>project.id===todo.projectId)?.activity:undefined;
      if(activity && live){
        if(live.requests?.[todo.id])(activity.requests??={})[todo.id]=structuredClone(live.requests[todo.id]);
        if(live.checkedRequestIds?.includes(todo.id))activity.checkedRequestIds=[...new Set([...(activity.checkedRequestIds??[]),todo.id])];
      }
      // The event's own project is read with its activity below. A message that
      // reopens a todo needs its linked profile even without a separate request.
      if (todo.id !== event?.todoId && todo.projectId && todo.projectId !== p.id) {
        const linked = (await availableProjects(w)).find(project => project.id === todo.projectId);
        if (linked) includeProfile(linked);
      }
      count = 1;
    } else if (q.kind === "closureHistory") {
      if (!event || q.id!==todo?.id || !versions.has(q.id)) throw new EvidenceLookupError("关闭后文只读取本轮复核原事项");
      const originals=w.s.messages.filter(m=>todo!.messageIds.includes(m.id) && m.chatId===todo!.chatId);
      if (!originals.length) throw new EvidenceLookupError("原事项来源不完整");
      const since=Math.min(...originals.map(m=>m.time)),before=input.history.length;
      await addMessages(w.s.messages.filter(m=>todo!.messageIds.includes(m.id) || m.chatId===todo!.chatId && m.time>=since));
      count=input.history.length-before;
    } else if (q.kind === "project") {
      const project = (await availableProjects(w)).find(p => p.id === q.id);
      if (!project) throw new EvidenceLookupError("项目不存在或已关闭");
      includeProfile(project); count = 1;
      const activity=w.s.projects.find(p=>p.id===project.id)?.activity;
      if(activity){
        projectSnapshots.set(project.id,activityVersion(activity));
        input.projectActivities[project.id]??=projectActivityContext(activity,input.existingTodos.filter(t=>t.projectId===project.id).map(t=>t.id));
        const index=projectEvidenceIndex(activity,q.offset);
        input.projectEvidenceCandidates=input.projectEvidenceCandidates.filter(row=>row.projectId!==project.id);
        input.projectEvidenceCandidates.push({projectId:project.id,...index});
        nextOffset=index.nextOffset;
      }
    } else if(q.kind==="projectEvidence"){
      const project=w.s.projects.find(project=>project.id===q.projectId && !project.controller);
      if(!project?.activity || !input.projectActivities[project.id] || !input.projects.some(row=>row.id===project.id && row.description) || !(await availableProjects(w)).some(row=>row.id===project.id))
        throw new EvidenceLookupError("需先读取当前可访问项目的资料与记录目录");
      const candidate = availableEvidence(project.activity).find(row=>row.id===q.evidenceId);
      if (!candidate) throw new EvidenceLookupError('项目记录不存在或来源当前不可用');
      if((q.offset!==undefined || q.query!==undefined) && !q.file || q.file && !candidate.id.startsWith('origin:'))throw new EvidenceLookupError('文件片段需指定完整 origin 提交和文件路径');
      const check = todo?.resolutionCheck;
      const fixedWindow = !!check && q.evidenceId===check.evidenceId && q.file===check.file && q.query===check.query;
      let read = candidate;
      if (candidate.id.startsWith('origin:')) {
        try { read = await readRemoteCommitEvidence(project,candidate,signal,q.file?{file:q.file,offset:q.offset,query:q.query,checkDefaultBranch: fixedWindow}:undefined); }
        catch { signal.throwIfAborted(); throw new EvidenceLookupError('提交证据暂不可读：' + candidate.id + '；未取得的片段不能视为已核对代码，请保留具体缺口或选择其他来源'); }
      }
      if(fixedWindow)
        input.resolutionEvidence={id:read.id,summary:read.summary};
      const previous=availableEvidence(input.projectActivities[project.id]).find(row=>row.id===q.evidenceId);
      if(q.file && previous && previous.summary!==candidate.summary)read.summary=previous.summary+'\n'+read.summary;
      Object.assign(addProjectEvidence(input.projectActivities[project.id]!,project.activity,q.evidenceId),read);count=1;
    } else if(q.kind==="run"){
      const run=w.s.runs.find(run=>run.id===q.id && input.existingTodos.some(todo=>run.todoIds.includes(todo.id)));
      if(!run)throw new EvidenceLookupError("执行记录不存在或尚未读取关联事项");
      input.workHistory=[...input.workHistory.filter(row=>row.id!==run.id),structuredClone(run)];runSnapshots.set(run.id,digest(run));count=1;
    } else if (q.kind === "mergeHistory") {
      const activity = input.projectActivities[q.projectId];
      const project = w.s.projects.find(p=>p.id===q.projectId && !p.controller);
      if (!activity || !project || !input.projects.some(p=>p.id===project.id && p.description) || todo && todo.projectId!==project.id ||
          !(await availableProjects(w)).some(p=>p.id===project.id)) throw new EvidenceLookupError("需先读取关联项目资料");
      let page;
      try { page=await readDevelopMergeHistory(project,signal,q.offset,q.query); }
      catch { signal.throwIfAborted(); throw new EvidenceLookupError("develop 合入历史暂不可读或范围超限，保留缺口；可按事项关键词缩小查询"); }
      activity.unavailable=activity.unavailable.filter(source=>source!=="mergeCandidates");
      activity.sources.mergeCandidates=[...new Map([...(activity.sources.mergeCandidates??[]),...page.items].map(row=>[row.id,row])).values()];
      count=page.items.length; nextOffset=page.nextOffset;
    } else if (q.kind === "mergeDiff") {
      const activity = input.projectActivities[q.projectId];
      const candidate = availableEvidence(activity, "mergeCandidates").find(row => row.id === q.candidateId);
      const project = w.s.projects.find(p => p.id === q.projectId && !p.controller);
      if (!candidate || !project ||
          !input.projects.some(p => p.id === project.id && p.description) || todo && todo.projectId !== project.id ||
          !(await availableProjects(w)).some(p => p.id === project.id))
        throw new EvidenceLookupError("需先读取当前可访问项目的合入线索");
      if (input.mergeDiffs.length >= 3) issue = "本轮差异片段已满";
      else {
        try { input.mergeDiffs.push(await readMergeDiff(project,candidate,signal)); count = 1; }
        catch { signal.throwIfAborted(); issue = "合入差异不可读，可继续调查或使用其他证据"; }
      }
    } else {
      const offset = q.offset ?? 0;
      const page = <T>(rows: T[]) => { nextOffset = rows.length > offset + 5 ? offset + 5 : undefined; const selected = rows.slice(offset, offset + 5); count = selected.length; return selected; };
      const rank = <T>(rows: T[]) => rows.filter(r => relevance(JSON.stringify(r), q.query) > 0).sort((a, b) => relevance(JSON.stringify(b), q.query) - relevance(JSON.stringify(a), q.query));
      if (q.scope === "messages") {
        const recalled = await archive.searchMessages(q.query, new Set(), 120);
        const rows = rank([...new Map([...recalled, ...w.s.messages].filter(m => allowed(m) && (!q.chatId || m.chatId === q.chatId)).map(m => [m.id, m])).values()]);
        await addMessages(page(rows));
      } else if (q.scope === "todos") {
        const rows = rank(w.s.todos.filter(t => !w.isTodoBlocked(t) && (!q.chatId || t.chatId === q.chatId)).map(t => ({ id: t.id, title: t.title, topic: t.topic, state: t.state, chatId: t.chatId })));
        input.todoCandidates.push(...page(rows));
      } else if (q.scope === "projects") {
        const rows = page(rank(await availableProjects(w)));
        projectIds = rows.map(row => row.id);
        for (const row of rows) includeProfile(row);
      } else if (q.scope === "rounds") {
        const local = (await archive.searchRounds(q.query)).filter(r => (w.s.triaged.includes(r.sourceId) || contextState(p).lifecycle?.completed.includes(r.sourceId)) && !w.s.blockedChatIds?.includes(r.chatId) && (!q.chatId || r.chatId === q.chatId));
        const remote = (contextState(p).remoteRounds ?? []).filter(row=>relevance(row.summary,q.query)>0 &&
          !w.s.blockedChatIds?.includes(row.chatId) && row.time >= (w.s.chatResumedAt?.[row.chatId] ?? 0) && (!q.chatId || row.chatId===q.chatId));
        const rows=[...new Map([...remote,...local].map(row=>[row.sourceId,row])).values()].sort((a,b)=>relevance(b.summary,q.query)-relevance(a.summary,q.query) || b.time-a.time);
        for (const row of page(rows)) { resumes.set(row.chatId, w.s.chatResumedAt?.[row.chatId]); input.roundSummaries.push(row); }
      } else {
        input.memories.push(...page(rank(activeMemories(controller.memories).filter(m => !m.style))));
      }
    }
    assertCurrent();
    input.retrieval.responses.push({ id: "lookup:" + input.retrieval.responses.length, request: q, count, nextOffset, projectIds, issue });
    checkBudget();
  };
  const request = async (q: ContextRequest, replay = false) => {
    try { await readEvidence(q); }
    catch (error) {
      if (replay || !(error instanceof EvidenceLookupError)) throw error;
      assertCurrent();
      input.retrieval.responses.push({ id: "lookup:" + input.retrieval.responses.length, request: q, count: 0, issue: error.message });
      input.validationFeedback = [error.message + "；请从本轮实际消息和目录选择有效来源，无法读取时保留具体缺口。"];
      checkBudget();
    }
  };
  if (todo) {
    await request({ kind: "todo", id: todo.id });
    if(todo.projectId && catalog.some(project=>project.id===todo.projectId))
      await request({kind:"project",id:todo.projectId});
    if (todo.resolutionCheck) {
      const {projectId,evidenceId,file,query}=todo.resolutionCheck;
      await request({kind:"projectEvidence",projectId,evidenceId,file,query},true);
    }
    const original=w.s.messages.filter(m=>todo.messageIds.includes(m.id));
    const rootSources=new Set(todo.requestMessageIds??todo.messageIds);
    if(original.some(m=>m.chatId!==todo.chatId)) await addMessages(original.filter(m=>m.chatId===todo.chatId && rootSources.has(m.id)).slice(0,8));
    const latest=Math.max(0,...original.filter(m=>m.chatId===todo.chatId).map(m=>m.seq));
    const later=w.s.messages.filter(m=>m.chatId===todo.chatId && m.seq>latest && allowed(m)).sort((a,b)=>a.seq-b.seq);
    // Preserve both the immediate exchange and the latest corrections within the same budget.
    const supplements=later.length <= 15 ? later : [...later.slice(0,7),...later.slice(-8)];
    const noticeSource = w.s.messages.find(m => m.id === todo.deploymentNotice?.messageId && m.chatId === todo.chatId);
    await addMessages([...new Set([...original.sort((a,b)=>b.time-a.time).slice(0,8),...supplements,...(noticeSource ? [noticeSource] : [])])]);
  }
  if (!todo) {
    const quotedTodos = new Set(input.messagePolicies.flatMap(policy => policy.quotedTodoIds ?? []));
    for (const id of quotedTodos) await request({kind: "todo", id});
  }
  if (!todo) await addMessages(w.s.messages.filter(m => m.chatId === chatId && m.seq > Math.max(...messages.map(m => m.seq)) && m.time >= Math.max(...messages.map(m => m.time)) && allowed(m))
    .sort((a, b) => b.seq - a.seq).slice(0, 15).reverse());
  // Supply nearby speech before the first model decision. Stop at a rich
  // message so an answer to an image or quote cannot lose its referent.
  if (privateText) {
    const query = messages.map(m => m.text).join("\n");
    const candidates = w.s.todos.filter(t => t.controllerId === p.id && t.chatId === chatId && linked.has(t.id) && !t.feedbackOnly)
      .map(t => ({todo: t, score: relevance(t.title + "\n" + (t.topic ?? ""), query)}))
      .sort((a,b) => b.score - a.score || b.todo.createdAt - a.todo.createdAt).slice(0, 5);
    for (const {todo} of candidates) {
      const preview = directTodoPreview(todo);
      input.todoCandidates.push(preview);
      if (sessions.count(input) > limit - 512) { input.todoCandidates.pop(); break; }
      previewVersions.set(todo.id, digest(preview));
    }
    const preceding = w.s.messages.filter(m => m.chatId === chatId && m.seq < messages[0]!.seq && m.time >= (w.s.chatResumedAt?.[chatId] ?? 0) && allowed(m))
      .sort((a,b) => b.seq - a.seq).slice(0, 4);
    const nearby: Message[] = [];
    const historyLimit = Math.min(1000, limit - sessions.count(input) - 512);
    for (const m of preceding) {
      if (!plainTurnText(m) || m.time > messages[0]!.time || messages[0]!.time - m.time > 10 * 60000 || sessions.count([...nearby, m]) > historyLimit) break;
      nearby.push(m);
    }
    if (nearby.length) await addMessages(nearby);
  }
  const latestMessages = () => digest(w.s.messages.filter(m => m.chatId === chatId)
    .sort((a, b) => b.seq - a.seq).slice(0, 15).map(originalMessage));
  const tailVersion = latestMessages();
  assertCurrent(); checkBudget();
  await readControllerImages(w, assistant, owner, messages, [], signal, imageBudget);
  const requested = new Set<string>();
  // Store only read selectors. Re-resolve them through current access, token and image checks after interruption.
  const state = contextState(p);
  // A source outage can recreate an event after the original version returns.
  // Reuse only its selectors, then reread every body under current access checks.
  const planKey = digest([owner,p.id,chatId,w.s.chatResumedAt?.[chatId],event && [event.todoId,event.version],messages.map(m=>[m.id,m.text,m.attachment?.key])]);
  const plans = state.retrievalPlans ??= {};
  for (const [key,plan] of Object.entries(plans)) if (Date.now()-plan.at > 86400000) delete plans[key];
  const clearRetrieval = () => { delete plans[planKey]; };
  const entryIds = new Set(messages.map(m => m.id));
  const validateMessageDecisions = (result: ControllerResult, round: number) => {
    const work = [...result.items, ...result.memories, ...(result.todoTransitions ?? []), ...(result.automaticReply ? [result.automaticReply] : [])];
    const noWork = privateText && !work.length && !result.deferred;
    checkPreviews = noWork && round === 0;
    const decisions = result.messageDecisions ?? [];
    if (messages.length > 1 || noWork) {
      const decided = new Set(decisions.map(d => d.messageId));
      if (decisions.length !== messages.length || decided.size !== messages.length || decisions.some(d => !entryIds.has(d.messageId)))
        throw Error("连续私聊必须逐条说明处理结论");
      if (decisions.some(d => d.status === "deferred")) throw Error("连续私聊仍有未解决的消息，整轮保留待处理");
      const handled = new Set(work.flatMap(row => row.messageIds));
      if (decisions.some(d => d.status === "handled" && !handled.has(d.messageId))) throw Error("连续私聊处理结论缺少对应事项或记忆来源");
    }
    if (!privateText) return;
    for (const {messageId, status, noAction: basis} of decisions) {
      if (status !== "no_action") continue;
      if (!basis) throw Error("纯文字的无需动作结论须说明 noAction 依据，未兑现的请求应继续跟进");
      if (basis.kind === "resolved") {
        const matchesReceipt = (m: Message) => m.id === basis.messageId && m.chatId === chatId;
        const receipt = messages.find(matchesReceipt) ?? input.history.find(matchesReceipt);
        if (!receipt?.text.includes(basis.quote)) throw Error("已办妥的判断必须引用本会话实读消息中的结果原话");
      }
      if (basis.kind === "tracked" && (!versions.has(basis.todoId) ||
          !input.messagePolicies.find(m => m.messageId === messageId)?.updateTodoIds.includes(basis.todoId)))
        throw Error("仍待处理的请求须读取并引用与此入口关联的完整待办，或保存新的跟进事项");
    }
  };
  const previous = plans[planKey];
  const selectors: ContextRequest[] = [];
  const selectorLimit = expansionLimit * 3;
  if (previous) {
    try {
      for (const value of previous.requests.slice(0,selectorLimit)) {
        const q = contextRequestSchema.parse(value);
        await request(q, true);
        selectors.push(q);
        requested.add(JSON.stringify(q));
      }
    } catch (error) {
      clearRetrieval();
      throw error;
    }
  }
  const reviewIdentity = async (key: string, current: Todo | undefined, item: ControllerResult["items"][number],
    evidence: Iterable<Message>, entryMessageIds?: string[]) => {
    const cached = input.todoIdentityReviews.find(review => review.key === key);
    if (cached) return cached;
    if (!w.host.reviewTodoIdentity) throw Error("缺少独立事项关联复核，保留原待办与消息入口");
    const ids = new Set([...(current?.messageIds ?? []), ...item.messageIds]);
    const sources = new Map<string, Message>();
    for (const m of evidence) if (ids.has(m.id)) sources.set(m.id, m);
    const verdict = todoIdentityReviewSchema.parse(await w.host.reviewTodoIdentity(assistant,
      JSON.stringify({currentTodo: current, proposedItem: item, messages: [...sources.values()], entryMessageIds}), signal));
    assertCurrent();
    const review = {...(current && {todoId: current.id}), key, ...verdict};
    input.todoIdentityReviews.push(review);
    checkBudget();
    return review;
  };
  const identityRejected = new Set<string>();
  let correctedEvidence = false;
  let correctedFormat = false, correctedCoverage = false;
  for (let round = 0; round <= expansionLimit; round++) {
    assertCurrent(); checkBudget();
    const chats = new Set([chatId, ...input.existingTodos.map(t => t.chatId)]);
    const snapshot = digest(w.s.messages.filter(m => chats.has(m.chatId)));
    let result: ControllerResult;
    try {
      const reportOutput = w.controller.reportOutputFor(event?.todoId ?? "message:" + messages[0]!.id);
      reportOutput("");
      result = controllerResultSchema.parse(await w.processMessages(messages, () => w.host.control!(assistant, JSON.stringify(input), signal, instructions, reportOutput, "caller")));
      if (!result.contextRequests?.length && !result.coverage) controllerResultSchema.required({coverage:true}).parse(result);
    } catch (error) {
      if (!(error instanceof ZodError) && !(error instanceof SyntaxError) || round >= expansionLimit || correctedFormat) throw error;
      correctedFormat = true;
      input.validationFeedback = error instanceof ZodError ? controllerFormatFeedback(error) :
        ["上一份响应不是完整有效的 JSON；本轮尚未提交。请重新输出完整 JSON 对象，不带 Markdown、DSML/XML 或工具调用。需要补读时使用 contextRequests 数组，保留已读取证据和未解决问题。"];
      continue;
    }
    assertCurrent();
    if (!result.contextRequests?.length && !result.deferred && result.coverage) {
      const cited=new Set(Object.values(result.coverage).flatMap(check=>check.sourceIds));
      const unread=input.projects.filter(project=>cited.has(project.id) && !project.description);
      const unreadRuns=input.runCandidates.filter(run=>cited.has(run.id) && !input.workHistory.some(read=>read.id===run.id));
      // A cited record may be visible only in the index. Use the normal read
      // path so its selector is replayable after interruption.
      const projectReads: ContextRequest[] = [];
      const closureReads: ContextRequest[] = [];
      const closing=result.todoTransitions?.find(d=>d.todoId===todo?.id && d.kind==="close" && d.projectMerge);
      if (event && todo?.projectId && closing?.projectMerge) {
        const candidate=availableEvidence(input.projectActivities[todo.projectId],"mergeCandidates").find(row=>row.id===closing.projectMerge!.diffId);
        if (candidate && !input.mergeDiffs.some(diff=>diff.candidateId===candidate.id && diff.projectId===todo.projectId)) {
          const q:ContextRequest={kind:"mergeDiff",projectId:todo.projectId,candidateId:candidate.id};
          if (!requested.has(JSON.stringify(q))) closureReads.push(q);
        }
        const originals=w.s.messages.filter(m=>todo.messageIds.includes(m.id) && m.chatId===todo.chatId);
        const since=Math.min(...originals.map(m=>m.time));
        const history:ContextRequest={kind:"closureHistory",id:todo.id};
        if (w.s.messages.some(m=>(todo.messageIds.includes(m.id) || m.chatId===todo.chatId && m.time>=since) && !input.history.some(read=>read.id===m.id)) &&
            !requested.has(JSON.stringify(history))) closureReads.push(history);
      }
      const followup = result.lifecycleReview?.followup;
      if (todo?.projectId && followup?.projectEvidenceIds?.length) {
        const activity = input.projectActivities[todo.projectId];
        const available = availableEvidence(w.s.projects.find(project => project.id === todo.projectId)?.activity);
        const readIds = new Set(availableEvidence(activity).map(row => row.id));
        for (const id of new Set(followup.projectEvidenceIds)) {
          const lookup: ContextRequest = {kind: "projectEvidence", projectId: todo.projectId, evidenceId: id};
          if (activity && !readIds.has(id) && available.some(row => row.id === id) && !requested.has(JSON.stringify(lookup)))
            projectReads.push(lookup);
        }
      }
      if(unread.length)result={answer:"",items:[],memories:[],contextRequests:unread.slice(0,3).map(project=>({kind:"project",id:project.id}))};
      else if(unreadRuns.length)result={answer:"",items:[],memories:[],contextRequests:unreadRuns.slice(0,3).map(run=>({kind:"run",id:run.id}))};
      else if(closureReads.length && round<expansionLimit)
        result={answer:"",items:[],memories:[],contextRequests:closureReads.slice(0,3)};
      else if(projectReads.length && round < expansionLimit)
        result = {answer: "", items: [], memories: [], contextRequests: projectReads.slice(0, 3)};
      else if(catalog.length && result.coverage.projects.status!=="not_needed" &&
        (result.coverage.projects.status==="needs_clarification" || result.items.some(item=>item.needsClarification) || result.lifecycleReview?.needsAttention) &&
        !input.projects.some(project=>project.description) && !input.retrieval.responses.some(r=>r.request.kind==="search" && r.request.scope==="projects")) {
        const query=messages.map(m=>m.text || m.attachment?.name || "").join(" ").trim().slice(0,200);
        if(query.length>=2)result={answer:"",items:[],memories:[],contextRequests:[{kind:"search",scope:"projects",query}]};
      }
    }
    if (!event && !result.contextRequests?.length && !result.deferred) {
      // A new-looking item may resolve to an existing one. Read it and ask for a
      // fresh decision within the same expansion budget, before accepting any edits.
      const evidence = new Map([...input.history, ...messages].map(m => [m.id, m]));
      const missing = new Set<string>();
      for (const item of result.items) {
        const match = matchingTodo(w.s.todos, item, controllerItemSource(w.s,p.id,messages,item,evidence));
        if (match && !versions.has(match.id)) missing.add(match.id);
      }
      if (missing.size) result = {answer:"", items:[], memories:[],
        contextRequests:[...missing].slice(0,3).map(id => ({kind:"todo", id}))};
    }
    if (!result.contextRequests?.length) {
      const coverage = evidenceCoverageSchema.parse(result.coverage);
      // Store the canonical ID for a qualified reference to a style supplied
      // in this round. Unknown references still need an evidence correction.
      const styles = new Map(input.communicationStyle.map(style => ["communicationStyle:" + style.id, style.id]));
      coverage.preferences.sourceIds = coverage.preferences.sourceIds.map(id => styles.get(id) ?? id);
      result.coverage = coverage;
      const ids = new Set([...messages.map(m => m.id), ...input.history.map(m => m.id), ...input.existingTodos.flatMap(t => [t.id,...(t.answers ?? []).map(a=>a.id)]),
        ...input.projects.filter(p => p.description).map(p => p.id), ...input.communicationStyle.map(style=>style.id), ...input.replyHistory.map(r => r.id), ...input.retrieval.responses.map(r => r.id), "preferences", "communicationStyle", controllerAuthority.id, ...(event ? [event.id] : [])]);
      for (const row of [...input.memories, ...input.workHistory, ...input.roundSummaries, ...input.memoryEvidence]) {
        if ("id" in row && typeof row.id === "string") ids.add(row.id);
        if ("sourceId" in row && typeof row.sourceId === "string") ids.add(row.sourceId);
      }
      const projectIds = Object.values(input.projectActivities).flatMap(activity => availableEvidence(activity).map(row => row.id));
      for (const id of projectIds) ids.add(id);
      for (const diff of input.mergeDiffs) ids.add(diff.id);
      const invalid = Object.entries(coverage).flatMap(([aspect, check]) => {
        const unknown = check.sourceIds.filter(id => !ids.has(id));
        return unknown.length ? [`coverage.${aspect} 引用了未读取的来源：${JSON.stringify(unknown)}`]
          : check.status === "checked" && !check.sourceIds.length ? [`coverage.${aspect} 标为 checked 但没有来源；请引用本轮实际证据，不适用时说明理由并使用 not_needed`] : [];
      });
      for (const decision of result.todoTransitions ?? []) for (const criterion of decision.projectMerge?.criteria ?? []) {
        if (criterion.sourceIds.some(id=>!ids.has(id))) invalid.push("合入验收条件引用了未读取的来源");
      }
      if (catalog.length && coverage.projects.status !== "not_needed" &&
          (coverage.projects.status === "needs_clarification" || result.items.some(item => item.needsClarification) || result.lifecycleReview?.needsAttention) &&
          !input.projects.some(project => project.description) &&
          !input.retrieval.responses.some(r => r.request.kind === "search" && !r.request.offset && r.projectIds?.length === 0)) {
        invalid.push("请先读取相关项目的职责和来源；目录中没有合理候选时先搜索项目，再说明归属缺口。");
      }
      if (invalid.length) {
        // One correction stays inside the existing call, token and time budgets.
        // Never accept a fabricated citation or repeat the same opaque failure forever.
        if (round < expansionLimit && !correctedCoverage) {
          correctedCoverage = true;
          input.validationFeedback = invalid;
          continue;
        }
        throw new Error("取证覆盖检查缺少本轮有效来源：" + invalid.join("；"));
      }
      // Confirm that a proposed private card describes one deliverable, whether
      // it is new or adds evidence to existing work.
      let identityFeedback: string | undefined;
      for (const item of !event ? result.items : []) {
        const evidence = new Map([...w.s.messages,...input.history,...messages].map(message=>[message.id,message]));
        const matched = matchingTodo(w.s.todos,item,controllerItemSource(w.s,p.id,messages,item,evidence));
        if (!matched) {
          // Backfill may name the same work from a different participant or topic.
          // Shared source IDs select candidates, never decide their identity.
          const currentSources=[...input.history,...messages].filter(m=>m.chatId===chatId && item.messageIds.includes(m.id));
          const direct=w.s.chats.some(c=>c.id===chatId && c.kind==="direct");
          const overlaps = w.s.todos.filter(t => {
            if(t.controllerId!==p.id || w.isTodoBlocked(t) || ["closed","dismissed"].includes(t.state))return false;
            if(t.chatId===chatId)return (t.requestMessageIds??t.messageIds).some(id=>item.messageIds.includes(id));
            // An explicit requester named by the owner is a discovery hint. The
            // independent check below must still establish the common deliverable.
            return direct && input.todoCandidates.some(candidate=>"id" in candidate && candidate.id===t.id) &&
              currentSources.some(m=>m.own && m.senderId===owner && [t.senderName,t.senderId].some(name=>name && name!==owner && name.length>=2 && m.text.includes(name)));
          });
          for (const candidate of overlaps) {
            if (!versions.has(candidate.id)) await request({ kind: 'todo', id: candidate.id });
            const current = input.existingTodos.find(t => t.id === candidate.id)!;
            const review = await reviewIdentity(digest(['new-item', current, item]), current, item, evidence.values());
            if (review.sameTodo) {
              if (round >= expansionLimit) throw Error('新建事项与原待办重复，保留原事项等待正确接续');
              identityFeedback = `新建事项与原待办重复：${current.id}（${current.title}）。已补读完整原事项，请使用该 todoId 接续，保留原请求、验收条件和授权，不创建另一张卡片。`;
              break;
            }
          }
          if (identityFeedback) break;
        }
        const current = input.existingTodos.find(todo => todo.id === matched?.id);
        const foreign = current && current.chatId !== chatId && [current.chatId,chatId].every(id=>w.s.chats.some(c=>c.id===id && c.kind==="direct"));
        if (foreign) {
          if (current.coordinationMerges?.length && item.messageIds.every(id=>current.messageIds.includes(id))) continue;
          if (current.controllerId !== p.id || current.feedbackOnly || current.autoAdvance === false || current.state !== "pending" ||
              !["answer","summarize"].includes(current.action) || !["answer","summarize"].includes(item.action))
            throw Error("跨会话关联只能补充原私聊协调事项");
          const original = new Set(current.requestMessageIds ?? current.messageIds);
          if (!input.history.some(m=>m.chatId===current.chatId && original.has(m.id))) throw Error("跨会话关联未读原始需求");
        }
        const added = item.messageIds.filter(id => !current?.messageIds.includes(id));
        const privateProposal = privateText && (!current || current.chatId === chatId) && added.length > 0;
        if (current && privateProposal && added.some(id => !entryIds.has(id) && !w.s.triaged.includes(id))) {
          identityFeedback = "其他待整理消息只作为背景，其新增来源在各自回合核对。请按本轮入口与原待办核对同一交付，保留原统计口径，独立事项分别整理。";
          if (input.validationFeedback.includes(identityFeedback) || round >= expansionLimit) throw Error(identityFeedback);
          break;
        }
        const groupUpdate = current && input.chats[0]?.kind === "group";
        if (!messages.some(m => item.messageIds.includes(m.id) && canCreateControllerTodo(w.s, m, p.id) &&
            (foreign || privateProposal || (groupUpdate && added.includes(m.id))))) continue;
        const coordination = foreign ? [...input.history, ...messages] : undefined;
        if (coordination && !coordination.some(m => m.chatId === chatId && m.own && m.senderId === owner &&
            (current!.messageIds.includes(m.id) || item.messageIds.includes(m.id)))) {
          identityFeedback = "跨会话协调缺少当前会话中本人协调的原话；请读取前后文并引用相关本人消息，独立新诉求另行整理。";
          if (round >= expansionLimit) throw Error(identityFeedback);
          break;
        }
        const key = current ? digest([versions.get(current.id), item]) : digest(["create", item]);
        const {sameTodo, reason} = await reviewIdentity(key, current, item, coordination ?? evidence.values(),
          privateProposal ? messages.map(m => m.id) : undefined);
        if (!sameTodo) {
          const target = current?.id ?? digest(item.messageIds.toSorted());
          if (identityRejected.has(target) || round >= expansionLimit)
            throw Error((current ? "独立事项关联复核拒绝覆盖原待办：" : "拟建待办包含不同交付，保留消息：") + reason);
          identityRejected.add(target);
          identityFeedback = current
            ? `独立事项关联复核：${current.id} 原目标为“${current.title}”。${reason}。保留该原事项；为新独立事项省略 todoId 并使用新的 topic，不沿用原 topic。`
            : `拟建待办“${item.title}”包含不同交付。${reason}。请按各自可验收的结果分别建项，每项引用对应原话；已办妥的按回执说明。`;
          break;
        }
      }
      if (identityFeedback) { input.validationFeedback.push(identityFeedback); continue; }
      if (Object.values(coverage).some(c => c.status === "needs_clarification") && !result.deferred &&
          (!event ? !result.items.length || result.items.some(item => !item.needsClarification || !item.questions?.length) : !result.lifecycleReview?.needsAttention))
        throw new Error("取证缺口必须记录为待澄清事项或保留入口待处理");
      try {
        let reviewedTodo:Todo|undefined;
        if (event) {
          if (event.closureChecked && result.todoTransitions?.some(d => d.kind === "close" && !d.projectMerge))
            throw new Error("同一事项版本的关闭专项已决定保留，继续普通复核");
          if (result.todoTransitions?.some(d => d.todoId !== todo!.id) || (result.todoTransitions?.length && result.lifecycleReview?.followup))
            throw new Error("事项复核只能关闭当前事项，不能同时推进或修改其他事项");
          if (result.items.length || result.memories.length || result.communicationStyles?.length || result.messageDecisions?.length)
            throw new Error("事项复核只能提交当前事项的判断，不创建事项或改写授权");
          if (!result.deferred && result.lifecycleReview?.todoId !== todo!.id) throw new Error("事项复核缺少当前事项结论");
          if (result.lifecycleReview?.projectMatches?.some(match => !input.projects.some(p => p.id === match.projectId && p.description)))
            throw new Error("项目评分前必须读取项目资料");
          const followup=result.lifecycleReview?.followup;
          let assessmentError: string | undefined;
          if (input.assessmentDecisionRequired && !result.deferred && !result.todoTransitions?.length && !["implement","finish","wait","clarify"].includes(followup?.kind ?? ""))
            assessmentError = "评估复核须说明接续实施、完成或等待的具体原因";
          if (followup?.kind === "implement" && (!input.assessmentDecisionRequired ||
              !todo!.answers?.some(a => a.id === followup.approvalId && a.questions.length) || !followup.implementationCriteria?.length ||
              !followup.messageIds.some(id => (todo!.requestMessageIds ?? todo!.messageIds).includes(id) && input.history.some(m => m.id === id))))
            assessmentError = "实施接续须引用原需求消息、用户的方案确认 ID 和代码测试验收条件";
          if (assessmentError) {
            if (round >= expansionLimit || input.validationFeedback.length) throw new Error(assessmentError);
            input.validationFeedback = [assessmentError]; continue;
          }
          if (followup?.projectEvidenceIds?.length) {
            const records = new Set(availableEvidence(input.projectActivities[todo!.projectId ?? ""]).map(row => row.id));
            // A completed execution already cited in its proper field remains in
            // the archive and verifier input. It cannot become a repository finding.
            const executionIds = new Set(input.workHistory.filter(run =>
              run.state === "done" && run.projectId === todo!.projectId && run.todoIds.includes(todo!.id) &&
              coverage.execution.status === "checked" && coverage.execution.sourceIds.includes(run.id)
            ).map(run => run.id));
            followup.projectEvidenceIds = followup.projectEvidenceIds.filter(id => records.has(id) || !executionIds.has(id));
            const missing = followup.projectEvidenceIds.filter(id => !records.has(id));
            if (missing.length) throw new Error("推进引用了未读取的项目记录：" + JSON.stringify(missing) + "。请引用本事项项目本轮已读记录；执行回执放在 coverage.execution。");
          }
          const resolutionSources = new Set([...wikiDocumentEvidence(input.memoryEvidence).map(row=>row.id),controllerAuthority.id, ...(todo!.answers ?? []).map(a=>a.id), ...input.history.map(m => m.id),
            ...input.workHistory.filter(r => r.state === "done").map(r => r.id), ...projectIds]);
          if (todo!.confirmedProject && todo!.confirmedProject.id === todo!.projectId) resolutionSources.add(todo!.id);
          // Persist concrete evidence IDs, never temporary lookup handles. Failed
          // lookups and sources outside the existing resolution authority stay invalid.
          const lookupSources = new Map(input.retrieval.responses.flatMap(read => {
            const q=read.request;
            const source=q.kind==='projectEvidence'?q.evidenceId:q.kind==='run'||q.kind==='todo'?q.id:undefined;
            return read.count>0 && source && resolutionSources.has(source) ? [[read.id,source] as const] : [];
          }));
          for(const question of followup?.resolvedQuestions ?? [])
            question.sourceIds=[...new Set(question.sourceIds.map(id=>lookupSources.get(id)??id))];
          if (followup?.resolvedQuestions?.some(q => !currentQuestionTarget(todo!,q) || q.sourceIds.some(id => !resolutionSources.has(id))))
            throw new Error("问题消解必须引用当前问题和本轮已读取的事实或平台授权；已读本人补充可引用 answers.id：" + JSON.stringify((todo!.answers ?? []).map(a=>a.id)));
          const check=todo!.resolutionCheck;
          if(check && !followup?.resolvedQuestions?.some(q=>q.text===check.text && q.correctsAt===check.correctsAt && q.sourceIds.includes(check.evidenceId)))
            throw Error("已登记待核对的旧结论与固定版本正文，必须按原 text、correctsAt 和本轮证据逐项回应："+JSON.stringify(check));
          if(followup?.messageIds.some(id=>!input.history.some(m=>m.id===id)))throw new Error("推进引用了未读取的消息");
          if(result.automaticReply && result.todoTransitions?.length)throw new Error("进展答复与关闭事项分开复核");
          reviewedTodo=structuredClone(todo!);
          applyFollowup(w, reviewedTodo, followup, input.history, result.lifecycleReview?.nextStep, result.lifecycleReview?.summary, input.memoryEvidence);
          if(todo!.resolutionCheck && reviewedTodo.resolutionCheck)throw Error("待核对的原结论尚未按固定版本来源完成复核");
          if (result.todoTransitions?.some(d=>d.projectMerge)) {
            try { validateTodoTransitions(w,result,input.history,new Set(versions.keys()),Date.now(),undefined,input.mergeDiffs); }
            catch (error) {
              const ids=input.mergeDiffs.filter(diff=>diff.projectId===todo!.projectId).map(diff=>diff.id);
              throw Error((error instanceof Error?error.message:"合入关闭校验失败")+(ids.length?"；projectMerge.diffId 与 criteria.sourceIds 应引用已读差异的 id："+JSON.stringify(ids):"；先用 mergeDiff 读取合入线索，目录编号不能代替差异编号"));
            }
          }
        } else if (result.lifecycleReview) throw new Error("消息入口不能提交事项复核结果");
        validateMessageDecisions(result, round);
        for (const item of result.items) {
          if (item.todoId && !versions.has(item.todoId)) throw new Error("更新待办前必须读取其完整状态");
          if (item.projectMatches?.some(match => !input.projects.some(p => p.id === match.projectId && p.description))) throw new Error("项目评分前必须读取项目资料");
        }
        const attentionTodos = todo ? [todo] : input.existingTodos.filter(t => result.items.some(item => item.todoId === t.id));
        const originalIds = new Set(attentionTodos.flatMap(t => t.requestMessageIds ?? t.messageIds));
        const attentionCheck = await checkOwnerAttention(w, p, result, {
          currentTodo: todo ?? (attentionTodos.length === 1 ? attentionTodos[0] : undefined),
          proposedTodo: reviewedTodo && result.lifecycleReview ? {...reviewedTodo, review: {
            summary: result.lifecycleReview.summary, nextStep: result.lifecycleReview.nextStep, needsAttention: result.lifecycleReview.needsAttention,
          }} : undefined,
          existingTodos: event ? undefined : input.existingTodos, proposedItems: result.items,
          correctionTarget: todo?.resolutionCheck,
          originalMessages: [...messages, ...input.history].filter(m => originalIds.has(m.id)),
          messages: [...messages, ...input.history], review: result.lifecycleReview,
          memoryEvidence:input.memoryEvidence,projectActivities:input.projectActivities,workHistory:input.workHistory,resolutionEvidence:input.resolutionEvidence,
        }, signal, reviewedTodo?.questions);
        assertCurrent();
        if (attentionCheck) input.ownerAttentionChecks.push(attentionCheck);
        if (result.communicationStyles?.length) throw new Error("消息回合不采集历史表达样本");
        if (!event && result.todoTransitions?.some(d=>d.projectMerge)) throw Error("项目合入关闭须在原事项生命周期复核中提交");
        const summary = result.handoff ?? result.answer;
        if (!summary.trim() || summary.length > 1200 || sessions.count(summary) > 1200) throw new Error("本回合缺少有效交接摘要");
        return { result, input, history: input.history, versions, summary, clearRetrieval, assertCurrent: () => {
          assertCurrent(commitSignal);
          if (latestMessages() !== tailVersion) throw Error("提交前会话最新进展已变化，请重新核对");
          if (result.todoTransitions?.length && snapshot !== digest(w.s.messages.filter(m => chats.has(m.chatId))))
            throw new Error("关闭或重开期间会话已变化，重新核对");
        } };
      } catch (error) {
        if (round >= expansionLimit || correctedEvidence) throw error;
        correctedEvidence = true;
        input.validationFeedback = [error instanceof Error ? error.message : "当前输出未通过证据校验", "保留已读事实与未解决问题，引用本轮实际来源重新判断。"];
        continue;
      }
    }
    if (result.items.length || result.memories.length || result.communicationStyles?.length || result.lifecycleReview || result.todoTransitions?.length || result.automaticReply || result.deferred) throw new Error("取证请求不能同时提交工作结果");
    if (round === expansionLimit) throw new Error("本回合取证次数已达上限，消息保留待处理；" + (input.retrieval.responses.find(row => row.issue)?.issue ?? "请补充新的有效证据"));
    input.retrieval.remainingRounds--;
    for (const q of result.contextRequests) {
      const key = JSON.stringify(q);
      if (requested.has(key)) {
        input.retrieval.responses.push({ id: "lookup:" + input.retrieval.responses.length, request: q, count: 0, issue: "重复取证未增加证据；该查询已执行，请选择其他来源或记录缺口" });
        continue;
      }
      if (selectors.length >= selectorLimit) {
        clearRetrieval();
        throw new Error("取证记录已达上限，下轮重新选择证据");
      }
      requested.add(key);
      await request(q);
      if (!input.retrieval.responses.at(-1)?.issue) selectors.push(q);
      if (selectors.length) plans[planKey] = {at:Date.now(), requests:selectors.slice()};
      else clearRetrieval();
      const keys = Object.keys(plans);
      if (keys.length > 16) delete plans[keys.sort((a,b)=>plans[a]!.at-plans[b]!.at)[0]!];
      await w.store.save();
    }
  }
  throw new Error("主控取证未完成");
}
