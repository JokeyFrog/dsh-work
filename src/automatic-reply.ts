import { controllerAssistant } from "./controller-models.js";
import { controllerAutoReplyEnabled, recommendControllerReply } from "./controller-reply-policy.js";
import type { Workbench } from "./workbench.js";
import type { Message, Reply, Run, Todo, WorkerImage } from "./types.js";
import { availableEvidence, currentMergeDiff, fullRevision, type MergeDiff, type ProjectActivity } from "./project-activity.js";
import { automaticReplySchema, replyVerificationSchema } from "./controller-schema.js";
import { digest } from "./controller-context.js";
import { isBotMessage, todoReplyCounterpart } from "./message-context.js";
import { noticeDeployment, verifyNoticeDeployment } from "./deployment-notice.js";
import { RECOMMENDATION_THRESHOLD, directReplySyncPending, evidenceVersion, replySnapshot, replyHistory, type ReplyEvidenceBinding, overlapsReply, latestReplyMessage, latestReplyRequest, latestRecommendationRequest, replyCutoff, replyContextVersion, unansweredSourceVersion, replyClarificationHistory, replyClosedRequests } from "./reply-feedback.js";
import { memoryEvidenceId, type MemoryEvidence } from "./controller-memory.js";
import { clarificationHistory, clarificationTextIssue, clarificationWaiting } from "./clarification-policy.js";
import { clarificationVoice, clarificationVoiceKey, plainClarification } from "./clarification-voice.js";

export const ASSISTANT_LABEL = "【工作台助理】";
export const AUTO_REPLY_THRESHOLD = .99;
export class InvalidReplyProposal extends Error {}
export class ReplyVerificationFailure extends Error {}
export class ReplyVerificationTimeout extends ReplyVerificationFailure {}
export interface AutomaticReplySources {
  memoryEvidence?: MemoryEvidence[];
  existingTodos: Todo[];
  workHistory: Run[];
  sourceClarifications?: ReturnType<typeof replyClarificationHistory>;
  closedRequests?: ReturnType<typeof replyClosedRequests>;
  reviewRequestIds?: string[];
  reviewFocus?: {todoId?:string;kind:"request"|"progress"|"clarification";messages:Message[];runId?:string;questions?:string[];sourceQuestions?:string[];result?:string;noReplyAfterResult?:boolean};
  projectActivities: Record<string, ProjectActivity>;
  mergeDiffs?: MergeDiff[];
  followupTodoId?: string;
  deploymentNotice?: Todo["deploymentNotice"];
  recommendationReview?: { kind: "refine" | "followup"; existingDraft?: {text:string} };
}
// Preparation and publication validate the same evidence for both delivery paths.
export function currentPreparedReply(w: Workbench, r: Reply) {
  const a=r.automatic ?? r.recommendation, p=w.controller.project;
  return !!a && !w.s.paused && w.s.account?.username===a.owner && p?.id===a.controllerId && p.controller?.enabled &&
    (a.purpose !== "clarification" || a.styleKey===clarificationVoiceKey(w,r.chatId) && !clarificationWaiting(w.s,r.chatId,r.at[0]!,r.id)) &&
    !w.s.blockedChatIds?.includes(r.chatId) && !directReplySyncPending(w.s,r.chatId) && r.text===a.text &&
    Date.now()-a.verifiedAt<10*60000 && replySnapshot(w.s,r.chatId)===a.snapshot &&
    (a.evidence ?? []).every(b=>evidenceVersion(w.s,b)===b.version) &&
    a.sourceIds.length>0 && r.at.length===1 &&
    a.sourceIds.every(id=>w.s.messages.some(m=>m.id===id && m.chatId===r.chatId && m.senderId===r.at[0] && !m.own && !isBotMessage(w.s,m) &&
      m.time >= (w.s.chatResumedAt?.[r.chatId]??0)));
}
export function currentAutomaticReply(w: Workbench, r: Reply) {
  return controllerAutoReplyEnabled(w.s) && !!r.automatic && r.automatic.confidence>=AUTO_REPLY_THRESHOLD && w.controller.project?.controller?.autoProgress!=="off" && currentPreparedReply(w,r);
}

// Called only inside the state transaction after checking the read versions.
export function recordPreparedReply(w:Workbench, reply:Reply, followup=false, focusTodoId?:string) {
  if (!controllerAutoReplyEnabled(w.s)) recommendControllerReply(w.s,reply);
  const prepared=(reply.automatic ?? reply.recommendation)!;
  prepared.snapshot=replySnapshot(w.s,reply.chatId);
  for (const binding of prepared.evidence ?? []) if (binding.kind==="todo") {
    binding.version=evidenceVersion(w.s,binding) ?? binding.version;
  }
  const request=followup ? latestRecommendationRequest(w.s,reply.chatId) : latestReplyRequest(w.s,reply.chatId);
  if(reply.recommendation && prepared.sourceIds.includes(request?.id ?? "") &&
    prepared.sourceIds.every(id=>w.s.messages.some(m=>m.id===id && m.time>=replyCutoff()))) {
    reply.unanswered={...(followup ? {kind:"followup" as const} : {}),...(focusTodoId?{focusTodoId}:{}),verifiedAt:prepared.verifiedAt,contextVersion:replyContextVersion(w.s,reply.chatId,prepared.sourceIds),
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
  todo: Todo | undefined, context?: AutomaticReplySources, clarification = false, reviewDraft = false) {
  const known = new Map<string, unknown>(history.filter(m => m.chatId === source.chatId).map(m => [m.id, m]));
  const bindings: ReplyEvidenceBinding[] = [];
  for (const row of context?.memoryEvidence ?? []) {
    if (claimIds.includes(row.id) && row.id === memoryEvidenceId(row)) known.set(row.id, row);
  }
  function bind(kind: ReplyEvidenceBinding["kind"], id: string) {
    if (bindings.some(binding => binding.kind === kind && binding.id === id)) return;
    const version = evidenceVersion(w.s, { kind, id });
    if (!version) throw Error("答复的项目、事项或执行证据已失效");
    bindings.push({ kind, id, version });
  }

  for (const related of context?.existingTodos ?? []) {
    if (related.chatId !== source.chatId || todoReplyCounterpart(w.s,related) !== source.senderId || todo && related.id !== todo.id) continue;
    if (reviewDraft && claimIds.includes(related.id)) {
      known.set(related.id,related);
      bind("todo",related.id);
    }
    for (const run of context?.workHistory ?? []) {
      if (run.state !== "done" || !run.todoIds.includes(related.id) || run.projectId !== related.projectId || !claimIds.includes(run.id)) continue;
      if (digest(w.s.runs.find(r => r.id === run.id) ?? null) !== digest(run)) throw Error("答复的执行证据已变化");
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
    if (rows.length && (!current || current.version!==activity.version || rows.some(row=>{
      const live=availableEvidence(current).find(live=>live.id===row.id);
      if(!live)return true;
      if(digest(live)===digest(row))return false;
      const pinned=row.id.startsWith('origin:') && fullRevision(row.id.slice(7));
      const expanded=row.summary.startsWith(live.summary+'\n\n提交差异片段') || row.summary.startsWith(live.summary+'\n\n固定提交文件片段');
      return !pinned || !expanded || digest({...row,summary:live.summary})!==digest(live);
    }))) throw Error("答复的项目证据已变化");
    for (const diff of diffs) known.set(diff.id, diff);
    for (const row of rows) known.set(row.id, { projectId, ...row });
    bind("project", projectId);
  }
  if (todo) {
    if (!clarification && !bindings.some(binding => binding.kind === "project" || binding.kind === "run")) throw new InvalidReplyProposal("进展答复缺少已读取的项目或执行证据");
    bind("todo", todo.id);
  }
  return { known, bindings };
}

export async function prepareAutomaticReply(w: Workbench, candidate: unknown, messages: Message[], evidence: Message[], signal: AbortSignal, context?: AutomaticReplySources, reviewDraft = false) {
  const proposal = automaticReplySchema.parse(candidate);
  if(proposal.textOnly && (!reviewDraft || proposal.delivery!=="draft"))
    throw new InvalidReplyProposal("仅依据文字的核对仅供人工推荐");
  const clarification = proposal.purpose === "clarification";
  if(clarification){
    proposal.text=plainClarification(proposal.text);
    if(!proposal.text)throw new InvalidReplyProposal("澄清缺少可发送的正文");
  }
  if (clarification && proposal.deploymentEvidenceId) throw new InvalidReplyProposal("事实澄清不能兼作上线通知");
  const p = w.controller.project!, owner = w.s.account!.username;
  const sources = proposal.messageIds.map(id => {
    const message = messages.find(m => m.id === id);
    if (!message || message.own || isBotMessage(w.s, message)) throw new InvalidReplyProposal("自动答复来源无效");
    return message;
  });
  const source = sources[0]!;
  if (clarification) {
    const issue = clarificationTextIssue(proposal.text);
    if (issue) return {suppressed:false, reason:issue};
    const waiting = clarificationWaiting(w.s,source.chatId,source.senderId);
    if (waiting) return {suppressed:true, reason:waiting};
  }
  const followup=reviewDraft && context?.recommendationReview?.kind==="followup";
  if (sources.some(m => m.chatId !== source.chatId || m.senderId !== source.senderId)) throw new InvalidReplyProposal("自动答复来源无效");
  const chat = w.s.chats.find(c => c.id === source.chatId);
  if (!chat || !["direct", "group"].includes(chat.kind)) throw new InvalidReplyProposal("自动答复会话无效");
  const todo = context?.existingTodos.find(t => t.id === context.followupTodoId);
  if (context?.followupTodoId && (!todo || todo.controllerId !== p.id || todo.chatId !== source.chatId || todoReplyCounterpart(w.s,todo) !== source.senderId ||
      !evidence.some(m => m.senderId === source.senderId && todo.messageIds.includes(m.id))))
    throw new InvalidReplyProposal("进展答复必须关联原事项和有效对话对方");
  if (clarification && todo && w.s.replies.some(reply => reply.clarification?.todoId === todo.id &&
      (["sending", "unknown"].includes(reply.state) || reply.clarification.review?.approved !== false && reply.clarification.questions.some(question => todo.questions?.includes(question)))))
    return { suppressed: true, reason: "相同事实问题已有专用澄清记录，沿用原发送状态" };
  if (clarification && w.s.replies.some(reply => {
    const previous = reply.automatic ?? reply.recommendation;
    return reply.state !== "draft" && previous?.purpose === "clarification" &&
      (overlapsReply(reply, proposal.messageIds) || !!todo && todo.id === previous.todoId && ["sending", "unknown"].includes(reply.state));
  }))
    return { suppressed: true, reason: "该事实澄清已发送或发送结果待核对" };
  const claimIds = [...new Set(proposal.claims.flatMap(claim => claim.sourceIds))];
  const { known, bindings } = collectReplyEvidence(w, source, evidence, claimIds, todo, context, clarification, reviewDraft);
  const ids = [...new Set([...proposal.messageIds, ...claimIds, ...(reviewDraft?context?.reviewRequestIds??[]:[])])];
  if (ids.some(id => !known.has(id))) throw new InvalidReplyProposal("自动答复引用了未读取的证据");
  if(reviewDraft && w.s.replies.some(reply=>["sending","unknown"].includes(reply.state) && reply.chatId===source.chatId &&
    (overlapsReply(reply,ids) || reply.clarification?.owner===owner && context?.existingTodos.some(t=>t.id===reply.clarification?.todoId &&
      (ids.includes(t.id) || t.messageIds.some(id=>ids.includes(id)) || context.workHistory.some(r=>r.todoIds.includes(t.id) && ids.includes(r.id)))))))
    return {suppressed:true,reason:"相关事项的答复或澄清发送结果待核对，不换入口重复准备"};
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
  } else if (clarification) {
    // Evidence refreshes cannot resend the same factual request on its original sources.
    id = "answer:clarification:" + digest([owner, todo?.id, source.chatId, messageIds]);
  } else if (todo) {
    if (notice && messageIds.every(id => id === notice.messageId) && claimIds.some(id => noticeDeployment(activity, todo, id)))
      throw Error("请将上线通知单独关联 deploymentEvidenceId，技术答复引用对应的技术证据");
    const claims = [...claimIds].sort().map(id => [id, known.get(id)]);
    id = "answer:update:" + digest([owner, todo.id, source.chatId, messageIds, claims]);
  } else if (followup) {
    id="answer:followup:"+digest([owner,source.chatId,messageIds,replySnapshot(w.s,source.chatId),replyContextVersion(w.s,source.chatId,messageIds)]);
  } else {
    id = "answer:" + digest([owner, source.chatId, messageIds]);
  }
  if (w.s.replies.some(reply => reply.id === id && reply.state !== "draft"))
    return { suppressed: true, reason: evidenceId ? "该上线通知已有发送记录" : "该问题或同一进展已尝试答复" };
  if (!todo && w.s.replies.some(reply => reply.state !== "draft" && (!followup || reply.state!=="sent") && overlapsReply(reply,proposal.messageIds)))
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

  const snapshot = replySnapshot(w.s, source.chatId);
  const voice=clarification ? clarificationVoice(w,source.chatId) : undefined;
  const latest = reviewDraft ? evidence : w.s.messages.filter(m => m.chatId === source.chatId).sort((a,b) => a.seq - b.seq).slice(-40);
  const manualReview=reviewDraft && (proposal.delivery==="draft" || !!context?.recommendationReview || proposal.confidence<AUTO_REPLY_THRESHOLD || sources.some(m=>Date.now()-m.time>24*3600000));
  if(manualReview && !proposal.textOnly && ids.some(id=>evidence.find(m=>m.id===id)?.attachment?.kind==="image") &&
    await w.host.replyImageSupport?.(controllerAssistant(p,"replies"),signal)===false){
    proposal.textOnly=true;proposal.delivery="draft";
  }
  const images: WorkerImage[] = [];
  let remaining = 20 * 1024 * 1024;
  for (const id of ids) {
    const attachment = evidence.find(m => m.id === id)?.attachment;
    if(proposal.textOnly)continue;
    if (attachment?.kind === "file") return { suppressed: false, reason: "引用的文件正文尚未读取" };
    if (attachment?.kind !== "image") continue;
    if (attachment.reading?.state !== "read" || images.length === 8) return { suppressed: false, reason: "原图证据不完整" };
    const image = await w.files.preview(owner, attachment.key, Math.min(remaining, 10 * 1024 * 1024));
    remaining -= image.bytes.length;
    images.push({ ...image, name: attachment.name, sourceId: id });
  }
  const focus=context?.reviewFocus;
  const focusClaimed=focus && claimIds.some(id=>id===focus.todoId || id===focus.runId || focus.messages.some(m=>m.id===id));
  const semanticIds=context?.reviewRequestIds?.length ? context.reviewRequestIds : focusClaimed ?
    focus.messages.filter(m=>claimIds.includes(m.id)).map(m=>m.id) : [];
  if(focusClaimed && !semanticIds.length){const original=focus.messages.toReversed().find(m=>m.text.trim()&&!m.attachment)??focus.messages.at(-1);if(original)semanticIds.push(original.id);}
  const verification = {
    proposal:reviewDraft && semanticIds.length?{...proposal,messageIds:semanticIds}:proposal,
    entryMessageIds:reviewDraft?proposal.messageIds:undefined,
    purpose:reviewDraft ? "latest-recommendation" : "automatic-reply", preferences: p.controller?.preferences,
    ...(voice ?? {}),
    context: proposal.textOnly ? latest.map(m=>({...m,attachment:m.attachment && {...m.attachment,reading:undefined}})) : latest,
    todo, deploymentNotice: notice, verifiedMerges,
    previousReplies: replyHistory(w.s, [source.chatId]).slice(reviewDraft ? -30 : -10),
    contactClarifications: clarificationHistory(w.s,source.senderId),
    memoryEvidence: reviewDraft ? context?.memoryEvidence : undefined,
    existingTodos: reviewDraft ? context?.existingTodos : undefined,
    workHistory: reviewDraft ? context?.workHistory : undefined,
    sourceClarifications: reviewDraft ? context?.sourceClarifications : undefined,
    closedRequests: reviewDraft ? context?.closedRequests : undefined,
    reviewRequestIds: reviewDraft ? context?.reviewRequestIds : undefined,
    reviewFocus: reviewDraft && context?.reviewFocus ? {...context.reviewFocus,messages:proposal.textOnly ?
      context.reviewFocus.messages.map(m=>({...m,attachment:m.attachment && {...m.attachment,reading:undefined}})) : context.reviewFocus.messages} : undefined,
    recommendationReview: reviewDraft ? context?.recommendationReview : undefined,
    // Weekly verification already contains the complete messages and linked runs.
    evidence: reviewDraft ? undefined : ids.map(id => known.get(id)),
  };
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(180000)]);
  let check;
  try {
    const verified = await w.host.verifyReply(controllerAssistant(p, "replies"), JSON.stringify(verification), images, deadline);
    deadline.throwIfAborted();
    check = replyVerificationSchema.parse(verified);
  } catch (error) {
    signal.throwIfAborted();
    if (deadline.aborted) throw new ReplyVerificationTimeout("回复独立复核超时，未生成或发送该回复", {cause:error});
    throw new ReplyVerificationFailure("回复独立复核未完成，未生成或发送该回复："+(error instanceof Error ? error.message.slice(0,700) : "未取得有效结果"),{cause:error});
  }
  signal.throwIfAborted();
  if (clarification && check.clarificationOnly !== true)
    return { suppressed: false, reason: "独立复核未确认这是仅原发起人可回答、无业务取舍或授权请求的事实澄清" };
  if (clarification && check.clarificationAppropriate !== true)
    return { suppressed:false, reason:"澄清需收敛当前必要缺口，并说明来源和询问目的："+check.reason };
  if (check.alreadyAnswered || check.waitRequested)
    return { suppressed: !reviewDraft || check.confidence >= RECOMMENDATION_THRESHOLD, reason: check.reason };
  if(reviewDraft && (replySnapshot(w.s,source.chatId)!==snapshot || bindings.some(b=>evidenceVersion(w.s,b)!==b.version)))
    throw Error("推荐回复核对期间来源或执行证据已变化");
  const confidence = Math.min(check.confidence, proposal.confidence);
  const recommendable = check.supported && check.lowRisk && check.recipientClear && confidence >= RECOMMENDATION_THRESHOLD;
  if (reviewDraft && (!recommendable || p.controller?.autoProgress==="off" || check.confidence < AUTO_REPLY_THRESHOLD || proposal.confidence < AUTO_REPLY_THRESHOLD || !todo && sources.some(m=>Date.now()-m.time>24*3600000)))
    return {suppressed:false, recommendable, repairable:manualReview && check.supported && check.lowRisk && check.recipientClear && confidence<RECOMMENDATION_THRESHOLD, reason:check.reason};
  if (!recommendable)
    return { suppressed: false, reason: `候选及独立复核须达到 0.9，并核实事实、风险与收件人。${check.reason}` };

  const text = clarification ? proposal.text : ASSISTANT_LABEL + "\n" + proposal.text.replace(/^【工作台助理】\s*/, "");
  const prior = w.s.replies.find(r => r.id === id);
  const manual = !controllerAutoReplyEnabled(w.s) || proposal.delivery === "draft" || clarification && sources.every(m => m.time < replyCutoff()) ||
    !!context?.recommendationReview || p.controller?.replyReview?.manualSources?.some(id=>messageIds.includes(id)) || confidence < AUTO_REPLY_THRESHOLD || !!prior?.recommendation ||
    reviewDraft && w.s.replies.some(r => r.state === "draft" && (r.unanswered || r.recommendation) && overlapsReply(r,messageIds));
  const prepared = {owner, controllerId:p.id, sourceIds:proposal.messageIds, snapshot, text, verifiedAt:Date.now(), evidence:bindings,
    ...(clarification ? { purpose: "clarification" as const, styleKey:digest(voice), ...(todo ? { todoId: todo.id } : {}) } : {})};
  const reason = manual ? `待本人确认：${check.reason}（候选 ${proposal.confidence}，复核 ${check.confidence}）` : check.reason;
  const reply: Reply = {
    id, runId:id, chatId:source.chatId, at:[source.senderId], text, state:"draft",
    ...(manual ? {recommendation:{...prepared,confidence,reason}} : {automatic:{...prepared,confidence}}),
  };
  if (!currentPreparedReply(w,reply) || !manual && !currentAutomaticReply(w,reply))
    throw Error("答复复核期间会话、账号或项目证据发生变化，请重新判断");
  return { suppressed:false, reason, reply };
}
