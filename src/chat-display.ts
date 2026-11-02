import type { Chat, InboxItem, Message } from "./types.js";

export function chatDisplayName(
  chat: Chat,
  inbox: InboxItem[],
  messages: Message[],
) {
  if (chat.kind !== "direct") return chat.name;
  const received =
    inbox.find((i) => i.chatId === chat.id)?.senderName ||
    messages.find((m) => m.chatId === chat.id && !m.own && m.senderName)
      ?.senderName;
  if (received) return received;
  const ownNames = new Set(
    messages.filter((m) => m.own).map((m) => m.senderName),
  );
  const names = chat.name
    .split(/[,，、]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const others = names.filter((name) => !ownNames.has(name));
  return others.length === 1 ? others[0]! : "私聊";
}
