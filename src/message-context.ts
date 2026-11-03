import type { Message, State } from "./types.js";

export const MESSAGE_WINDOW_DAYS = 15;
export const messageCutoff = (now = Date.now()) => now - MESSAGE_WINDOW_DAYS * 86400000;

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
