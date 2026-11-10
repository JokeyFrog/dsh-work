import type { Workbench } from "./workbench.js";
import type { Message, Reply, Run, Todo, WorkerImage } from "./types.js";
import { availableEvidence, currentMergeDiff, type MergeDiff, type ProjectActivity } from "./project-activity.js";
import { automaticReplySchema, replyVerificationSchema } from "./controller-schema.js";
import { digest } from "./controller-context.js";
import { isBotMessage } from "./message-context.js";
import { noticeDeployment, verifyNoticeDeployment } from "./deployment-notice.js";
import { overlapsReply, latestReplyMessage, replyCutoff, replyContextVersion, unansweredSourceVersion } from "./reply-feedback.js";

export const ASSISTANT_LABEL = "【工作台助理】";
export const AUTO_REPLY_THRESHOLD = .99;
export const replySnapshot = (w: Workbench, chatId: string) => digest([
  w.s.messages.filter(m => m.chatId === chatId).map(m => [m.id,m.text,m.attachment?.key,m.attachment?.reading]),
  w.s.replies.filter(r => r.chatId === chatId && r.state !== "draft").map(r => [r.id,r.state,r.text,r.sentAt]),
  w.s.outgoingMessages?.filter(r => r.chatId === chatId) ?? [],
]);
export interface AutomaticReplySources {
  existingTodos: Todo[];
  workHistory: Run[];
  projectActivities: Record<string, ProjectActivity>;
  mergeDiffs?: MergeDiff[];
  followupTodoId?: string;
  deploymentNotice?: Todo["deploymentNotice"];
}
export type ReplyEvidenceBinding = { kind: "todo" | "run" | "project"; id: string; version: string };
function evidenceVersion(w: Workbench, binding: Pick<ReplyEvidenceBinding,"kind"|"id">): string | undefined {
  if (binding.kind === "todo") {
    const t=w.s.todos.find(t=>t.id===binding.id);
    if (!t || t.autoAdvance===false || ["closed","dismissed"].includes(t.state) || w.isTodoBlocked(t)) return;
    const inputs: unknown[] = [t.projectId,t.controllerId,t.state,t.autoAdvance,t.feedbackOnly,t.action,t.messageIds,t.detail,t.acceptance,t.answers,t.progression,t.questions,t.needsClarification,t.questionResolutions];
    if (t.deploymentNotice) inputs.push(t.deploymentNotice);
    return digest(inputs);
  }
  if (binding.kind === "run") {
    const run=w.s.runs.find(r=>r.id===binding.id);
    return run?.state==="done" ? digest(run) : undefined;
  }
  const project=w.s.projects.find(p=>p.id===binding.id && !p.controller && p.profile?.available);
  return project?.activity ? digest([project.target,project.activity.version,project.activity.sources,project.activity.unavailable]) : undefined;
}
// Preparation and publication validate the same evidence for both delivery paths.
export function currentPreparedReply(w: Workbench, r: Reply) {
  const a=r.automatic ?? r.recommendation, p=w.controller.project;
  return !!a && !w.s.paused && w.s.account?.username===a.owner && p?.id===a.controllerId && p.controller?.enabled &&
    !w.s.blockedChatIds?.includes(r.chatId) && r.text===a.text &&
    Date.now()-a.verifiedAt<10*60000 && replySnapshot(w,r.chatId)===a.snapshot &&
    (a.evidence ?? []).every(b=>evidenceVersion(w,b)===b.version) &&
    a.sourceIds.length>0 && r.at.length===1 &&
    a.sourceIds.every(id=>w.s.messages.some(m=>m.id===id && m.chatId===r.chatId && m.senderId===r.at[0] && !m.own && !isBotMessage(w.s,m) &&
      m.time >= (w.s.chatResumedAt?.[r.chatId]??0)));
}
export function currentAutomaticReply(w: Workbench, r: Reply) {
  return !!r.automatic && r.automatic.confidence>=AUTO_REPLY_THRESHOLD && w.controller.project?.controller?.autoProgress!=="off" && currentPreparedReply(w,r);
}

// Called only inside the state transaction after checking the read versions.
export function recordPreparedReply(w:Workbench, reply:Reply) {
  const prepared=(reply.automatic ?? reply.recommendation)!;
  prepared.snapshot=replySnapshot(w,reply.chatId);
  for (const binding of prepared.evidence ?? []) if (binding.kind==="todo") {
    binding.version=evidenceVersion(w,binding) ?? binding.version;
  }
  if(reply.recommendation && prepared.sourceIds.includes(latestReplyMessage(w.s,reply.chatId) ?? "") &&
    prepared.sourceIds.every(id=>w.s.messages.some(m=>m.id===id && m.time>=replyCutoff()))) {
    reply.unanswered={verifiedAt:prepared.verifiedAt,contextVersion:replyContextVersion(w.s,reply.chatId),
      sourceIds:prepared.sourceIds,sourceVersion:unansweredSourceVersion(w.s,prepared.sourceIds),snapshot:prepared.snapshot,
      latestMessageId:latestReplyMessage(w.s,reply.chatId),outgoingCount:w.s.outgoingMessages?.filter(m=>m.chatId===reply.chatId).length??0,
      replyCount:w.s.replies.filter(r=>r.chatId===reply.chatId && r.state!=="draft").length};
  }
  const old=w.s.replies.find(r=>r.id===reply.id);
  // An immediate answer supersedes a manual recommendation for the same sources.
  w.s.replies = w.s.replies.filter(r=>r.id===reply.id || r.state!=="draft" || !r.unanswered || !overlapsReply(r,prepared.sourceIds));
  if (!old) w.s.replies.push(reply);
  else if (old.state==="draft") {
    delete old.unanswered;
    delete old.automatic;
    delete old.recommendation;
    Object.assign(old,reply);
  }
}

function collectReplyEvidence(w: Workbench, source: Message, history: Message[], claimIds: string[],
  todo: Todo | undefined, context?: AutomaticReplySources) {
  const known = new Map<string, unknown>(history.filter(m => m.chatId === source.chatId).map(m => [m.id, m]));
  const bindings: ReplyEvidenceBinding[] = [];
  function bind(kind: ReplyEvidenceBinding["kind"], id: string) {
    if (bindings.some(binding => binding.kind === kind && binding.id === id)) return;
    const version = evidenceVersion(w, { kind, id });
    if (!version) throw Error("答复的项目、事项或执行证据已失效");
    bindings.push({ kind, id, version });
  }

  for (const related of context?.existingTodos ?? []) {
    if (related.chatId !== source.chatId || related.senderId !== source.senderId || todo && related.id !== todo.id) continue;
    for (const run of context?.workHistory ?? []) {
      if (run.state !== "done" || !run.todoIds.includes(related.id) || run.projectId !== related.projectId || !claimIds.includes(run.id)) continue;
      if (digest(w.s.runs.find(r => r.id === run.id)) !== digest(run)) throw Error("答复的执行证据已变化");
      known.set(run.id, run);
      bind("run", run.id);
      bind("todo", related.id);
    }
  }
  for (const [projectId, activity] of Object.entries(context?.projectActivities ?? {})) {
    if (todo && todo.projectId !== projectId) continue;
    const current = w.s.projects.find(project => project.id === projectId)?.activity;
    const rows = availableEvidence(activity).filter(row => claimIds.includes(row.id));
    const diffs = context?.mergeDiffs?.filter(diff => diff.projectId === projectId && claimIds.includes(diff.id)) ?? [];
    if (!rows.length && !diffs.length) continue;

    if (diffs.some(diff => !currentMergeDiff(current, diff))) throw Error("合入差异来源已变化");
    if (rows.length && (!current || current.version!==activity.version || rows.some(row=>
        !availableEvidence(current).some(live=>live.id===row.id && digest(live)===digest(row))))) throw Error("答复的项目证据已变化");
    for (const diff of diffs) known.set(diff.id, diff);
    for (const row of rows) known.set(row.id, { projectId, ...row });
    bind("project", projectId);
  }
  if (todo) {
    if (!claimIds.some(id => known.has(id) && !history.some(m => m.id === id))) throw Error("进展答复缺少已读取的项目或执行证据");
    bind("todo", todo.id);
  }
  return { known, bindings };
}

export async function prepareAutomaticReply(w: Workbench, candidate: unknown, messages: Message[], evidence: Message[], signal: AbortSignal, context?: AutomaticReplySources, reviewDraft = false) {
  const proposal = automaticReplySchema.parse(candidate);
  const p = w.controller.project!, owner = w.s.account!.username;
  const sources = proposal.messageIds.map(id => {
    const message = messages.find(m => m.id === id);
    if (!message || message.own || isBotMessage(w.s, message)) throw Error("自动答复来源无效");
    return message;
  });
  const source = sources[0]!;
  if (sources.some(m => m.chatId !== source.chatId || m.senderId !== source.senderId)) throw Error("自动答复来源无效");
  const chat = w.s.chats.find(c => c.id === source.chatId);
  if (!chat || !["direct", "group"].includes(chat.kind)) throw Error("自动答复会话无效");
  const todo = context?.existingTodos.find(t => t.id === context.followupTodoId);
  if (context?.followupTodoId && (!todo || todo.controllerId !== p.id || todo.chatId !== source.chatId || todo.senderId !== source.senderId ||
      !evidence.some(m => m.senderId === source.senderId && todo.messageIds.includes(m.id))))
    throw Error("进展答复必须关联原事项和原发起人");
  const claimIds = [...new Set(proposal.claims.flatMap(claim => claim.sourceIds))];
  const { known, bindings } = collectReplyEvidence(w, source, evidence, claimIds, todo, context);
  const ids = [...new Set([...proposal.messageIds, ...claimIds])];
  if (ids.some(id => !known.has(id))) throw Error("自动答复引用了未读取的证据");
  const notice = context?.deploymentNotice ?? todo?.deploymentNotice;
  const evidenceId = proposal.deploymentEvidenceId;
  const activity = todo?.projectId ? context?.projectActivities[todo.projectId] : undefined;
  const messageIds = [...proposal.messageIds].sort();
  let id: string;
  if (evidenceId) {
    if (!todo?.projectId || !notice || !messageIds.includes(notice.messageId) || !claimIds.includes(evidenceId))
      throw Error("上线通知缺少原请求和本事项项目的有效部署证据");
    if (notice.manualReceipt || notice.withdrawn) return { suppressed: true, reason: "该上线通知已履行或已撤回" };
    id = "answer:deployment:" + digest([owner, todo.id, source.chatId, notice.messageId]);
  } else if (todo) {
    if (notice && messageIds.every(id => id === notice.messageId) && claimIds.some(id => noticeDeployment(activity, todo, id)))
      throw Error("请将上线通知单独关联 deploymentEvidenceId，技术答复引用对应的技术证据");
    const claims = [...claimIds].sort().map(id => [id, known.get(id)]);
    id = "answer:update:" + digest([owner, todo.id, source.chatId, messageIds, claims]);
  } else {
    id = "answer:" + digest([owner, source.chatId, messageIds]);
  }
  if (w.s.replies.some(reply => reply.id === id && reply.state !== "draft"))
    return { suppressed: true, reason: evidenceId ? "该上线通知已有发送记录" : "该问题或同一进展已尝试答复" };
  if (!todo && w.s.replies.some(reply => reply.state !== "draft" && overlapsReply(reply,proposal.messageIds)))
    return { suppressed: true, reason: "这些消息已有答复或发送结果待核对" };
  if (!todo && w.s.outgoingMessages?.some(receipt=>receipt.chatId===source.chatId && receipt.createdAt>=Math.min(...sources.map(m=>m.time)) &&
    (receipt.state!=="sent" || !w.s.messages.some(m=>m.chatId===source.chatId && m.own && m.time>=receipt.createdAt))))
    return { suppressed: true, reason: "本人消息仍待同步或发送结果待核对" };
  let verifiedMerges: string[] = [];
  if (evidenceId && todo) {
    const project = w.s.projects.find(project => project.id === todo.projectId);
    if (!project) throw Error("上线通知的项目已移除");
    verifiedMerges = await verifyNoticeDeployment(todo, project, {
      id: evidenceId, activity, claimIds, mergeDiffs: context?.mergeDiffs, citesCompletedRun: bindings.some(b => b.kind === "run"),
    }, signal);
  }
  if (!reviewDraft && !todo && sources.some(m => Date.now() - m.time > 24 * 3600000))
    return { suppressed:true, reason:"历史问题不补发自动答复" };
  if (!w.host.verifyReply)
    return {suppressed:false,reason:"缺少独立证据复核"};

  const snapshot = replySnapshot(w, source.chatId);
  const latest = (reviewDraft ? evidence : w.s.messages).filter(m => m.chatId === source.chatId).sort((a,b) => a.seq - b.seq).slice(-40);
  const images: WorkerImage[] = [];
  let remaining = 20 * 1024 * 1024;
  for (const id of ids) {
    const attachment = evidence.find(m => m.id === id)?.attachment;
    if (attachment?.kind !== "image") continue;
    if (attachment.reading?.state !== "read" || images.length === 8) return { suppressed: false, reason: "原图证据不完整" };
    const image = await w.files.preview(owner, attachment.key, Math.min(remaining, 10 * 1024 * 1024));
    remaining -= image.bytes.length;
    images.push({ ...image, name: attachment.name, sourceId: id });
  }
  const verification = {
    proposal, purpose:reviewDraft ? "latest-recommendation" : "automatic-reply", preferences: p.controller?.preferences, context: latest, todo, deploymentNotice: notice, verifiedMerges,
    previousReplies: w.s.replies.filter(r => r.chatId === source.chatId && r.state !== "draft").slice(-10),
    evidence: ids.map(id => known.get(id)),
  };
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(180000)]);
  const check = replyVerificationSchema.parse(await w.host.verifyReply(p.assistant, JSON.stringify(verification), images, deadline));
  signal.throwIfAborted();
  if (check.alreadyAnswered || check.waitRequested) return { suppressed: true, reason: check.reason };
  if(reviewDraft && (replySnapshot(w,source.chatId)!==snapshot || bindings.some(b=>evidenceVersion(w,b)!==b.version)))
    throw Error("推荐回复核对期间来源或执行证据已变化");
  const recommendable = check.supported && check.lowRisk && check.recipientClear && check.confidence >= .9 && proposal.confidence >= .9;
  if (reviewDraft && (!recommendable || p.controller?.autoProgress==="off" || check.confidence < AUTO_REPLY_THRESHOLD || proposal.confidence < AUTO_REPLY_THRESHOLD || !todo && sources.some(m=>Date.now()-m.time>24*3600000)))
    return {suppressed:false, recommendable, reason:check.reason};
  if (!check.supported || !check.lowRisk || !check.recipientClear)
    return { suppressed: false, reason: `独立复核置信度 ${check.confidence}，要求 ${AUTO_REPLY_THRESHOLD}；${check.reason}` };

  const text = ASSISTANT_LABEL + "\n" + proposal.text.replace(/^【工作台助理】\s*/, "");
  const confidence = Math.min(check.confidence, proposal.confidence);
  const manual = proposal.delivery === "draft" || confidence < AUTO_REPLY_THRESHOLD || !!w.s.replies.find(r=>r.id===id)?.recommendation;
  const prepared = {owner, controllerId:p.id, sourceIds:proposal.messageIds, snapshot, text, verifiedAt:Date.now(), evidence:bindings};
  const reason = manual ? `待本人确认：${check.reason}（候选 ${proposal.confidence}，复核 ${check.confidence}）` : check.reason;
  const reply: Reply = {
    id, runId:id, chatId:source.chatId, at:[source.senderId], text, state:"draft",
    ...(manual ? {recommendation:{...prepared,reason}} : {automatic:{...prepared,confidence}}),
  };
  if (!currentPreparedReply(w,reply) || !manual && !currentAutomaticReply(w,reply))
    throw Error("答复复核期间会话、账号或项目证据发生变化，请重新判断");
  return { suppressed:false, reason, reply };
}
