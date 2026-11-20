import { messageCutoff, isBotMessage, isGroupMention, isClarificationReply } from "./message-context.js";
import type { State, Message } from "./types.js";
import { pendingReplies } from "./reply-feedback.js";
import { isPendingTodo, isRunningTodo } from "./todo-tracking.js";

// The queue and the overview share eligibility; counts must not include messages
// the configured assistant would never receive.
export function pendingMessages(s: State, scope: { controllerId: string; since: number } | { chatId: string; since: number }): Message[] {
  const cutoff = Math.max(scope.since, messageCutoff());
  const triaged = new Set(s.triaged);
  const chats = new Map(s.chats.map(c => [c.id, c.kind]));
  const generation = "controllerId" in scope ? s.projects.find(p => p.id === scope.controllerId)?.bot?.generation : undefined;
  return s.messages.filter(m => {
    const admitted = "controllerId" in scope && m.chatId === `bot:${scope.controllerId}` &&
      !!m.controllerInput && m.senderId === s.account?.username && !m.own;
    if ("controllerId" in scope && m.chatId === `bot:${scope.controllerId}` && m.hikbotGeneration &&
        generation !== m.hikbotGeneration) return false;
    if ((!admitted && isBotMessage(s, m)) || s.blockedChatIds?.includes(m.chatId) || m.time < (s.chatResumedAt?.[m.chatId] ?? 0)) return false;
    if (chats.get(m.chatId) === "group" && !isGroupMention(m, s.account?.username) && !("controllerId" in scope && isClarificationReply(s, m))) return false;
    const unreadImage = "controllerId" in scope && m.attachment?.kind === "image" && m.attachment.reading?.state !== "read";
    if ((triaged.has(m.id) && !unreadImage) || !admitted &&
        (m.time < cutoff || m.text.includes("[HikWork ·") || m.text.includes("[amr-test-work ·"))) return false;
    if ("controllerId" in scope) {
      // Queue admission needs only the channel and mention, not todo provenance.
      // Resolve linked todos later for the bounded model batch.
      return (m.chatId === `bot:${scope.controllerId}` || chats.get(m.chatId) === "direct" || chats.get(m.chatId) === "group") && Boolean(m.text || m.attachment);
    }
    return m.chatId === scope.chatId && !m.own && Boolean(m.senderId && m.text);
  });
}

export function unseenTodoCount(s: State) {
  const seen = new Set(s.seenTodoIds);
  return s.todos.filter(t => !seen.has(t.id)).length;
}

export function workProgress(s: State, processing: Iterable<string> = []) {
  const controller = s.projects.find(p => p.controller);
  const candidates = controller?.controller?.enabled
    ? pendingMessages(s, { controllerId: controller.id, since: controller.controller.since })
    : s.bindings.filter(b => s.projects.some(p => p.id === b.projectId))
        .flatMap(b => pendingMessages(s, b));
  const present = new Set(s.messages.map(m => m.id));
  const active = new Set([...processing].filter(id => present.has(id)));
  const waiting = new Set(candidates.filter(m => !active.has(m.id)).map(m => m.id));
  const pendingReplyIds = pendingReplies(s).map(reply => reply.id);
  return {
    totalMessages: present.size,
    syncAdded: s.lastSyncAdded,
    processingMessages: active.size,
    waitingMessages: waiting.size,
    newTodos: unseenTodoCount(s),
    pendingTodos: s.todos.filter(isPendingTodo).length,
    runningTodos: s.todos.filter(isRunningTodo).length,
    failedTodos: s.todos.filter(t => t.state === "failed").length,
    draftReplies: pendingReplyIds.length,
    pendingReplyIds,
  };
}
export type WorkProgress = ReturnType<typeof workProgress>;
