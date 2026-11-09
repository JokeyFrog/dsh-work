import type { Reply, State } from "./types.js";

// Source clarifications and Bot deliveries keep their dedicated sending paths.
export function pendingReplies(s: Pick<State, "replies" | "chats" | "blockedChatIds">): Reply[] {
  return s.replies.filter(r => r.state === "draft" && !r.clarification &&
    !s.blockedChatIds?.includes(r.chatId) && s.chats.some(c => c.id === r.chatId && ["direct", "group"].includes(c.kind)));
}

export function replyHistory(s: State, chatIds: string[]) {
  return s.replies.filter(r => chatIds.includes(r.chatId) && !s.blockedChatIds?.includes(r.chatId))
    .map((reply, index) => ({reply,index})).sort((a,b) => (a.reply.sentAt ?? 0) - (b.reply.sentAt ?? 0) || a.index - b.index).map(row => row.reply)
    .slice(-30).map(({ id, runId, chatId, at, state, text, sentAt }) => ({ id, runId, chatId, at, state, text, sentAt }));
}
