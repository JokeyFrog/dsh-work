import type { Message, State } from "./types.js";

export const MESSAGE_WINDOW_DAYS = 15;
export const groupMessageCutoff = (now = Date.now()) => now - 7 * 86400000;
export const isGroupMention = (m: Message, owner: string | undefined) =>
  !m.own && Boolean(owner && (m.mentions?.includes(owner) || m.mentions?.includes("all"))) && m.time >= groupMessageCutoff();
export const messageCutoff = (now = Date.now()) => now - MESSAGE_WINDOW_DAYS * 86400000;

export function isClarificationReply(s: State, m: Message): boolean {
  if (m.time < groupMessageCutoff() || isBotMessage(s, m)) return false;
  return s.todos.some(t => t.autoAdvance === true && t.controllerId && t.state === "pending" && t.progression?.phase === "waiting" &&
    t.chatId === m.chatId && (m.senderId === t.senderId || m.senderId === s.account?.username) &&
    m.time > (s.replies.filter(r => r.clarification?.todoId === t.id && r.sentAt).at(-1)?.sentAt ?? s.runs.find(r => r.id === t.runId)?.createdAt ?? Date.now()));
}

// Group follow-ups are evidence for existing work, not permission to create work.
export function controllerMessagePolicy(s: State, m: Message, controllerId: string) {
  const chat = s.chats.find(c => c.id === m.chatId);
  const canCreate = m.chatId === `bot:${controllerId}` || chat?.kind === "direct" ||
    (chat?.kind === "group" && isGroupMention(m, s.account?.username));
  const updateTodoIds = s.todos.filter(t => t.state === "pending" &&
    (t.chatId === m.chatId || t.messageIds.some(id => s.messages.some(source => source.id === id && source.chatId === m.chatId))) &&
    !s.blockedChatIds?.includes(t.chatId) && !t.messageIds.some(id => s.messages.some(source => source.id === id && s.blockedChatIds?.includes(source.chatId))))
    .map(t => t.id);
  return { messageId: m.id, canCreate, updateTodoIds };
}

// Context is supporting evidence only; the caller still validates new-message sources.
export function conversationHistory(messages: Message[], batch: Message[]): Message[] {
  const chats = new Set(batch.map(m => m.chatId));
  const ids = new Set(batch.map(m => m.id));
  const cutoff = messageCutoff();
  return messages.filter(m => chats.has(m.chatId) && !ids.has(m.id) && m.time >= cutoff)
    .sort((a, b) => a.time - b.time).slice(-200);
}

// Bot channels have their own platform relay. Never feed mirrored output back
// through ordinary HikLink listening, including messages cached before binding.
export function isBotChat(s: State, chatId: string): boolean {
  return s.chats.some(c => c.id === chatId && c.kind === "service") || isBotIdentity(s, chatId);
}
function isBotIdentity(s: State, id: string): boolean {
  return /^hiklinkrobot\d+$/i.test(id) || s.bots.some(b => b.appId === id || b.id === id) ||
    s.projects.some(p => p.bot?.appId === id || p.bot?.channelId === id);
}
export function isBotMessage(s: State, m: Message): boolean {
  return isBotChat(s, m.chatId) || isBotIdentity(s, m.senderId);
}
