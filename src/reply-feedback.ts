import type { Message, Reply, State } from "./types.js";

export const replyCutoff = (now = Date.now()) => now - 7 * 86400000;
export function latestReplySource(s: Pick<State,"messages">, chatId: string): Message | undefined {
  return s.messages.filter(m=>m.chatId===chatId).sort((a,b)=>a.seq-b.seq || a.time-b.time || a.id.localeCompare(b.id)).at(-1);
}

export function replyContextVersion(s: Pick<State,"messages"> & Partial<Pick<State,"todos"|"runs">>, chatId: string) {
  const todos=s.todos?.filter(t=>t.chatId===chatId) ?? [];
  return JSON.stringify([s.messages.filter(m=>m.chatId===chatId),todos,s.runs?.filter(r=>todos.some(t=>r.todoIds.includes(t.id))) ?? []]);
}

export const replySources = (r: Reply) => r.unanswered?.sourceIds ?? r.automatic?.sourceIds ?? r.recommendation?.sourceIds ?? [];
export const overlapsReply = (r: Reply, ids: string[]) => replySources(r).some(id => ids.includes(id));
export const unansweredSourceVersion = (s: Pick<State,"messages">, ids: string[]) =>
  JSON.stringify(ids.map(id=>s.messages.find(m=>m.id===id)));
export const latestReplyMessage = (s: Pick<State,"messages">, chatId: string) =>
  latestReplySource(s,chatId)?.id;
export function currentUnansweredReply(s: Pick<State,"messages"|"outgoingMessages"|"replies"> & Partial<Pick<State,"blockedChatIds"|"chatResumedAt"|"todos"|"runs">>, r: Reply) {
  const source = r.unanswered;
  return !source || !!source.verifiedAt && source.sourceIds.includes(latestReplyMessage(s,r.chatId) ?? "") && !s.blockedChatIds?.includes(r.chatId) && latestReplyMessage(s,r.chatId) === source.latestMessageId &&
    unansweredSourceVersion(s,source.sourceIds) === source.sourceVersion &&
    replyContextVersion(s,r.chatId) === source.contextVersion &&
    (s.outgoingMessages?.filter(m=>m.chatId===r.chatId).length ?? 0) === source.outgoingCount &&
    s.replies.filter(other=>other.chatId===r.chatId && other.state!=="draft").length === source.replyCount &&
    source.sourceIds.every(id=>s.messages.some(m=>m.id===id && m.chatId===r.chatId && !m.own && m.time>=Math.max(replyCutoff(),s.chatResumedAt?.[r.chatId]??0))) &&
    !s.replies.some(other=>other.id!==r.id && other.state!=="draft" && overlapsReply(other,source.sourceIds));
}

// Source clarifications and Bot deliveries keep their dedicated sending paths.
export function pendingReplies(s: Pick<State, "replies" | "chats" | "blockedChatIds"> & Partial<Pick<State,"messages"|"outgoingMessages"|"todos"|"runs">>): Reply[] {
  const selected = new Map<string, Reply>();
  for (const r of s.replies) {
    if (r.state !== "draft" || r.clarification || !r.unanswered || !s.messages ||
      !currentUnansweredReply({...s,messages:s.messages},r) ||
      s.blockedChatIds?.includes(r.chatId) || !s.chats.some(c=>c.id===r.chatId && ["direct","group"].includes(c.kind))) continue;
    if ((r.unanswered.verifiedAt ?? 0) >= (selected.get(r.chatId)?.unanswered?.verifiedAt ?? 0)) selected.set(r.chatId,r);
  }
  return [...selected.values()];
}

export function replyHistory(s: State, chatIds: string[]) {
  return s.replies.filter(r => r.state!=="draft" && chatIds.includes(r.chatId) && !s.blockedChatIds?.includes(r.chatId))
    .map((reply, index) => ({reply,index})).sort((a,b) => (a.reply.sentAt ?? 0) - (b.reply.sentAt ?? 0) || a.index - b.index).map(row => row.reply)
    .slice(-30).map(({ id, runId, chatId, at, state, text, sentAt }) => ({ id, runId, chatId, at, state, text, sentAt }));
}
