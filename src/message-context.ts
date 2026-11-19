import { canResumeInvestigation } from "./todo-tracking.js";
import type { Message, State, Todo } from "./types.js";

export const MESSAGE_WINDOW_DAYS = 15;
export const groupMessageCutoff = (now = Date.now()) => now - 7 * 86400000;
export const isGroupMention = (m: Message, owner: string | undefined) =>
  !m.own && Boolean(owner && (m.mentions?.includes(owner) || m.mentions?.includes("all"))) && m.time >= groupMessageCutoff();
export const messageCutoff = (now = Date.now()) => now - MESSAGE_WINDOW_DAYS * 86400000;

// Exclude download measurements and generated readings from source comparisons.
export const originalMessage = (m: Message): Message => ({...m,
  attachment: m.attachment && {...m.attachment, size: 0, reading: undefined}});

export function todoReplyCounterpart(s:State,t:Todo):string|undefined {
  const owner=s.account?.username;
  if(t.senderId!==owner)return t.senderId;
  const original=new Set(t.requestMessageIds ?? t.messageIds);
  if(!owner || !s.chats.some(c=>c.id===t.chatId && c.kind==='direct') ||
    !s.messages.some(m=>original.has(m.id) && m.chatId===t.chatId && m.senderId===owner))return;
  const linked=new Set(t.messageIds);
  const peers=new Set(s.messages.filter(m=>linked.has(m.id) && m.chatId===t.chatId && !m.own && m.senderId && m.senderId!==owner).map(m=>m.senderId));
  return peers.size===1?[...peers][0]:undefined;
}

export function todoEvidenceParticipants(s:State,t:Todo):Set<string> {
  const original=new Set(t.requestMessageIds ?? t.messageIds),owner=s.account?.username,counterpart=todoReplyCounterpart(s,t);
  return new Set([t.senderId,...(owner?[owner]:[]),...s.messages.filter(m=>original.has(m.id) && m.chatId===t.chatId).map(m=>m.senderId),...(counterpart?[counterpart]:[])]);
}

// Only native text records can cross speaker boundaries. Older records, quotes
// and attachments keep the short same-speaker turn and its evidence rules.
export const plainTurnText = (m: Message) =>
  m.imType === "text" && !!m.senderId && !!m.text.trim() && !m.attachment && !m.quote && !m.controllerInput;

export function messageTurn(s: State, anchor: Message, eligible: Set<string>, count: (value: unknown) => number, now = Date.now()) {
  if (!s.chats.some(c => c.id === anchor.chatId && c.kind === "direct")) return [anchor];
  const owner = s.account?.username;
  const plain = plainTurnText(anchor);
  if (plain && (!owner || anchor.own !== (anchor.senderId === owner))) return [anchor];
  if (!plain && (anchor.own || anchor.senderId === owner)) return [anchor];
  const timeline = s.messages.filter(m => m.chatId === anchor.chatId).sort((a, b) => a.seq - b.seq || a.time - b.time || a.id.localeCompare(b.id));
  const index = timeline.findIndex(m => m.id === anchor.id);
  if (index < 0 || !eligible.has(anchor.id)) return [];
  let peer = anchor.senderId === owner ? undefined : anchor.senderId;
  const adjacent = (m: Message, previous: Message) => {
    if (!eligible.has(m.id) || Math.abs(m.time - previous.time) > (plain ? 90000 : 20000)) return false;
    if (!plain) return !m.own && m.senderId === anchor.senderId;
    if (!plainTurnText(m) || m.own !== (m.senderId === owner)) return false;
    if (m.own) return true;
    peer ??= m.senderId;
    return peer === m.senderId;
  };
  let first = index;
  while (first > 0) {
    const previous = timeline[first - 1]!;
    if (plain && (index - first + 2 > 8 || anchor.time - previous.time > 180000 ||
        previous.time > timeline[first]!.time || count(timeline.slice(first - 1, index + 1)) > 6000)) break;
    if (!adjacent(previous, timeline[first]!)) break;
    first--;
  }
  let last = first;
  while (last + 1 < timeline.length && last - first + 1 < 8) {
    const next = timeline[last + 1]!;
    if (plain && (next.time < timeline[last]!.time || next.time - timeline[first]!.time > 180000) ||
        !adjacent(next, timeline[last]!) || count(timeline.slice(first, last + 2)) > 6000) break;
    last++;
  }
  if (last === timeline.length - 1 && now - timeline[last]!.time < 3000) return [];
  return timeline.slice(first, last + 1);
}

export function isClarificationReply(s: State, m: Message): boolean {
  if (m.time < groupMessageCutoff() || isBotMessage(s, m)) return false;
  return s.todos.some(t => t.autoAdvance !== false && t.controllerId && (["pending","running"].includes(t.state) || canResumeInvestigation(t,s.runs) || t.state === "closed" && m.time > (t.closure?.at ?? Infinity)) &&
    t.chatId === m.chatId && (m.senderId === t.senderId || m.senderId === s.account?.username) &&
    m.time > (t.closure?.at ?? s.replies.filter(r => r.clarification?.todoId === t.id && r.sentAt).at(-1)?.sentAt ?? s.runs.find(r => r.id === t.runId)?.createdAt ?? Date.now()));
}

export function isTodoBlocked(s: State, todo: Todo) {
  return !!s.blockedChatIds?.some(id => id === todo.chatId ||
    s.messages.some(m => m.chatId === id && todo.messageIds.includes(m.id)));
}

export function canCreateControllerTodo(s: State, m: Message, controllerId: string) {
  const chat = s.chats.find(c => c.id === m.chatId);
  return m.chatId === `bot:${controllerId}` || chat?.kind === "direct" ||
    (chat?.kind === "group" && isGroupMention(m, s.account?.username));
}

// Group follow-ups are evidence for existing work, not permission to create work.
export function controllerMessagePolicy(s: State, m: Message, controllerId: string) {
  const canCreate = canCreateControllerTodo(s, m, controllerId);
  const sources = new Set<string>(), blockedSources = new Set<string>();
  const blockedChats = new Set(s.blockedChatIds);
  // Derive lookups for this synchronous decision; state can change between calls.
  for (const source of s.messages) {
    if (source.chatId === m.chatId) sources.add(source.id);
    if (blockedChats.has(source.chatId)) blockedSources.add(source.id);
  }
  const blocked = (t: Todo) => blockedChats.has(t.chatId) || t.messageIds.some(id => blockedSources.has(id));
  const updateTodoIds = s.todos.filter(t => (["pending","running"].includes(t.state) || canResumeInvestigation(t,s.runs) || t.state === "closed" && m.time > (t.closure?.at ?? Infinity)) &&
    (t.chatId === m.chatId || t.messageIds.some(id => sources.has(id))) && !blocked(t))
    .map(t => t.id);
  const quotedSource = m.quote?.sourceId;
  const quotedTodoIds = quotedSource ? s.todos.filter(t => t.messageIds.includes(quotedSource) && !blocked(t)).map(t => t.id) : [];
  return { messageId: m.id, canCreate, updateTodoIds, ...(quotedSource && {quotedTodoIds}) };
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
  return m.text.startsWith("【工作台助理】") || isBotChat(s, m.chatId) || isBotIdentity(s, m.senderId) ||
    !!s.account && m.senderId===s.account.username && s.replies.some(r=>r.state!=="draft" && !r.userEdited &&
      r.chatId===m.chatId && r.text.trim()===m.text.trim() && (r.clarification?.owner===s.account!.username ||
        (r.automatic ?? r.recommendation)?.purpose==="clarification" && (r.automatic ?? r.recommendation)?.owner===s.account!.username));
}
