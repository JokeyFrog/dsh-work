import type { Message, Reply, State } from "./types.js";
import { digest } from "./digest.js";
import { isTodoBlocked, isGroupMention, isBotMessage, todoReplyCounterpart, messageCutoff } from "./message-context.js";

export const replySnapshot = (s: State, chatId: string) => digest([
  s.messages.filter(m => m.chatId === chatId).map(m => [m.id,m.text,m.attachment?.key,m.attachment?.reading,...(m.quote ? [m.quote] : [])]),
  s.replies.filter(r => r.chatId === chatId && r.state !== "draft").map(r => [r.id,r.state,r.text,r.sentAt]),
  s.outgoingMessages?.filter(r => r.chatId === chatId) ?? [],
]);
export type ReplyEvidenceBinding = { kind: "todo" | "run" | "project"; id: string; version: string };
export function evidenceVersion(s: State, binding: Pick<ReplyEvidenceBinding,"kind"|"id">): string | undefined {
  if (binding.kind === "todo") {
    const t=s.todos.find(t=>t.id===binding.id);
    if (!t || t.autoAdvance===false || ["closed","dismissed"].includes(t.state) || isTodoBlocked(s,t)) return;
    const inputs: unknown[] = [t.projectId,t.controllerId,t.state,t.autoAdvance,t.feedbackOnly,t.action,t.messageIds,t.detail,t.acceptance,t.answers,t.progression,t.questions,t.needsClarification,t.questionResolutions];
    if (t.deploymentNotice) inputs.push(t.deploymentNotice);
    return digest(inputs);
  }
  if (binding.kind === "run") {
    const run=s.runs.find(r=>r.id===binding.id);
    return run?.state==="done" ? digest(run) : undefined;
  }
  const project=s.projects.find(p=>p.id===binding.id && !p.controller && p.profile?.available);
  return project?.activity ? digest([project.target,project.activity.version,project.activity.sources,project.activity.unavailable]) : undefined;
}

export const RECOMMENDATION_THRESHOLD = .9;
export const replyCutoff = (now = Date.now()) => now - 7 * 86400000;
export const replyContextCutoff = (s: Pick<State,"chats">, chatId: string) =>
  s.chats.some(c=>c.id===chatId && c.kind==="direct") ? messageCutoff() : replyCutoff();
export function latestReplySource(s: Pick<State,"messages">, chatId: string): Message | undefined {
  return s.messages.filter(m=>m.chatId===chatId).sort((a,b)=>a.seq-b.seq || a.time-b.time || a.id.localeCompare(b.id)).at(-1);
}

// The chat list can advance before the IM reader receives the new body.
export function directReplySyncPending(s: State, chatId: string) {
  const chat=s.chats.find(row=>row.id===chatId);
  return chat?.kind==="direct" && chat.latestSeq>(s.cursors[chatId]??0) &&
    !s.messages.some(m=>m.chatId===chatId && m.seq>=chat.latestSeq);
}

export function latestReplyRequest(s: State, chatId: string) {
  if (!s.chats.some(chat=>chat.id===chatId && chat.kind==="group")) return latestReplySource(s,chatId);
  return latestReplySource({messages:s.messages.filter(m=>m.chatId===chatId && isGroupMention(m,s.account?.username) && !isBotMessage(s,m))},chatId);
}

// Keep a peer request as the recipient anchor after the owner has answered.
// Group follow-ups still require an explicit mention of the owner.
export function latestRecommendationRequest(s: State, chatId: string) {
  const latest=latestReplyRequest(s,chatId);
  if (!latest?.own && latest?.senderId!==s.account?.username) return latest;
  return latestReplySource({messages:s.messages.filter(m=>m.chatId===chatId && !m.own &&
    m.senderId!==s.account?.username && !isBotMessage(s,m))},chatId);
}

// Routing refresh times and unrelated work are not evidence supplied to this reply.
export function replyContextTodos(s: State, chatId: string, sourceIds?: string[]) {
  const ids = new Set(sourceIds);
  const peer = sourceIds && s.messages.find(m => ids.has(m.id))?.senderId;
  const cutoff = Math.max(replyContextCutoff(s,chatId), s.chatResumedAt?.[chatId] ?? 0);
  let recent: Set<string> | undefined;
  const hasRecentSource = (messageIds: string[]) => {
    const recentIds = recent ??= new Set(s.messages.filter(m => m.time >= cutoff).map(m => m.id));
    return messageIds.some(id => recentIds.has(id));
  };
  return s.todos.filter(t=>t.chatId===chatId && !isTodoBlocked(s,t) && !["closed","dismissed"].includes(t.state) &&
    (!sourceIds || sourceIds.some(id=>t.messageIds.includes(id)) || t.autoAdvance!==false &&
      ["pending","tracking","failed","running"].includes(t.state) && todoReplyCounterpart(s,t)===peer &&
      hasRecentSource(t.messageIds)))
    .map(({routingCheckedAt,catalogReview,...todo})=>todo);
}
export function replyClarificationHistory(s: State, chatId: string) {
  return s.replies.filter(r=>r.chatId===chatId && r.clarification?.owner===s.account?.username)
    .map(({id,runId,state,text,sentAt,clarification})=>({id,runId,state,text,sentAt,clarification}));
}
export function replyClosedRequests(s: State, chatId: string) {
  return s.todos.filter(t=>t.chatId===chatId && ["closed","dismissed"].includes(t.state))
    .map(t=>({id:t.id,messageIds:t.messageIds,state:t.state,reason:t.closure?.reason}));
}
export function replyRequestClosed(s: State, chatId: string, ids: string[]) {
  const stopped=replyClosedRequests(s,chatId);
  return ids.length>0 && ids.every(id=>stopped.some(t=>t.messageIds.includes(id))) &&
    !replyContextTodos(s,chatId,ids).some(t=>t.messageIds.some(id=>ids.includes(id)));
}
export function replyContextVersion(s: State, chatId: string, sourceIds?: string[], legacyReviewClock = false) {
  const todos=replyContextTodos(s,chatId,sourceIds);
  const group=s.chats.find(chat=>chat.id===chatId && chat.kind==="group");
  const businessTodos = legacyReviewClock ? todos : todos.map(({review, catalogRetry, ...todo}) => {
    if (!review) return todo;
    const {checkedAt, nextCheckAt, eventId, ...conclusions} = review;
    return {...todo, review: conclusions};
  });
  const context:unknown[]=[s.messages.filter(m=>m.chatId===chatId),businessTodos,s.runs.filter(r=>todos.some(t=>r.todoIds.includes(t.id)))];
  const clarifications=replyClarificationHistory(s,chatId);
  if(clarifications.length)context.push(clarifications);
  const closed=replyClosedRequests(s,chatId);
  if(closed.length)context.push(closed);
  return digest(group ? [...context,[group.latestSeq,group.lastTime]] : context);
}

export const replySources = (r: Reply) => r.unanswered?.sourceIds ?? r.automatic?.sourceIds ?? r.recommendation?.sourceIds ?? [];
export const overlapsReply = (r: Reply, ids: string[]) => replySources(r).some(id => ids.includes(id));
export const unansweredSourceVersion = (s: Pick<State,"messages">, ids: string[]) =>
  digest(ids.map(id=>s.messages.find(m=>m.id===id)));
export const latestReplyMessage = (s: Pick<State,"messages">, chatId: string) =>
  latestReplySource(s,chatId)?.id;
export function currentUnansweredReply(s: State, r: Reply) {
  const recommendation = r.recommendation;
  const source = r.unanswered;
  if (!source && !recommendation) return true;
  if (directReplySyncPending(s,r.chatId)) return false;
  const snapshot = replySnapshot(s,r.chatId);
  if (recommendation && ((recommendation.confidence ?? 0) < RECOMMENDATION_THRESHOLD || recommendation.owner !== s.account?.username ||
      r.text !== recommendation.text || snapshot !== recommendation.snapshot ||
      recommendation.evidence?.some(binding => evidenceVersion(s,binding) !== binding.version))) return false;
  if (!source) return !!recommendation && recommendation.verifiedAt>=replyCutoff() &&
    !s.blockedChatIds?.includes(r.chatId) && !!recommendation.sourceIds.length &&
    recommendation.sourceIds.every(id=>s.messages.some(m=>m.id===id && m.chatId===r.chatId && m.time>=(s.chatResumedAt?.[r.chatId]??0)));
  const latest = latestReplyMessage(s,r.chatId);
  const request = source.kind==="followup" ? latestRecommendationRequest(s,r.chatId) : latestReplyRequest(s,r.chatId);
  return !!source.verifiedAt && !!latest && !!request && source.sourceIds.includes(request.id) && !s.blockedChatIds?.includes(r.chatId) && latest === source.latestMessageId &&
    snapshot === source.snapshot &&
    unansweredSourceVersion(s,source.sourceIds) === source.sourceVersion &&
    replyContextVersion(s,r.chatId,source.sourceIds) === source.contextVersion &&
    (s.outgoingMessages?.filter(m=>m.chatId===r.chatId).length ?? 0) === source.outgoingCount &&
    s.replies.filter(other=>other.chatId===r.chatId && other.state!=="draft").length === source.replyCount &&
    source.sourceIds.every(id=>s.messages.some(m=>m.id===id && m.chatId===r.chatId && !m.own && m.time>=Math.max(replyCutoff(),s.chatResumedAt?.[r.chatId]??0))) &&
    !s.replies.some(other=>other.id!==r.id && other.state!=="draft" &&
      (source.kind!=="followup" || other.state!=="sent") && overlapsReply(other,source.sourceIds));
}

// Keep delivery receipts and dedicated clarification records for reconciliation.
export function pruneReplyRecommendations(s: State) {
  const controller=s.projects.find(p=>p.controller)?.controller;
  if(!controller || !s.account)return false;
  const stale=s.replies.filter(r=>r.state==="draft" && !r.clarification && !r.automatic &&
    (r.unanswered || r.recommendation) && !currentUnansweredReply(s,r));
  if(!stale.length)return false;
  retireReplyDrafts(s,stale);
  return true;
}

export function retireReplyDrafts(s: State, drafts: Reply[]) {
  const controller = s.projects.find(p => p.controller)?.controller;
  const generated = drafts.filter(r => r.state === "draft" && !r.automatic && !r.clarification && (r.unanswered || r.recommendation));
  if (!controller || !generated.length) return;
  const retired = new Set(generated);
  const review = controller.replyReview ??= {checked: {}};
  review.manualSources = [...new Set([...(review.manualSources ?? []), ...generated.flatMap(replySources)])];
  s.replies = s.replies.filter(r => !retired.has(r));
}

// All manually held controller answers are available in the source conversation.
export function pendingReplies(s: State): Reply[] {
  const selected = new Map<string, Reply>();
  for (const r of s.replies) {
    if (r.state !== "draft" || !r.unanswered && !r.recommendation ||
      !currentUnansweredReply(s,r) ||
      s.blockedChatIds?.includes(r.chatId) || !s.chats.some(c=>c.id===r.chatId && ["direct","group"].includes(c.kind))) continue;
    const verified = (reply: Reply | undefined) => reply?.recommendation?.verifiedAt ?? reply?.unanswered?.verifiedAt ?? 0;
    if (verified(r) >= verified(selected.get(r.chatId))) selected.set(r.chatId,r);
  }
  return [...selected.values()];
}

export function replyHistory(s: State, chatIds: string[]) {
  return s.replies.filter(r => r.state!=="draft" && chatIds.includes(r.chatId) && !s.blockedChatIds?.includes(r.chatId))
    .map((reply, index) => ({reply,index})).sort((a,b) => (a.reply.sentAt ?? 0) - (b.reply.sentAt ?? 0) || a.index - b.index).map(row => row.reply)
    .slice(-30).map(({ id, runId, chatId, at, state, text, sentAt }) => ({ id, runId, chatId, at, state, text, sentAt }));
}
