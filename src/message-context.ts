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
  let peer = anchor.own ? undefined : anchor.senderId;
  const canExtend = (first: number, last: number, side: "before" | "after") => {
    const before = side === "before";
    const m = timeline[before ? first : last]!;
    const gap = before ? timeline[first + 1]!.time - m.time : m.time - timeline[last - 1]!.time;
    if (!eligible.has(m.id)) return false;
    if (plain) {
      if (gap < 0 || gap > 90000 || !plainTurnText(m) || m.own !== (m.senderId === owner)) return false;
      if (!m.own && peer && m.senderId !== peer) return false;
      if (timeline[last]!.time - timeline[first]!.time > 180000) return false;
    } else if (m.own || m.senderId !== anchor.senderId || Math.abs(gap) > 20000) return false;
    if ((plain || !before) && (last - first >= 8 || count(timeline.slice(first, last + 1)) > 6000)) return false;
    if (!m.own) peer = m.senderId;
    return true;
  };
  // Legacy speech starts from the earliest consecutive incoming line. Native
  // text keeps the selected anchor inside a time-, size- and speaker-bound turn.
  let first = index;
  while (first > 0 && canExtend(first - 1, index, "before")) first--;
  let last = first;
  while (last + 1 < timeline.length && canExtend(first, last + 1, "after")) last++;
  if (last === timeline.length - 1 && now - timeline[last]!.time < 3000) return [];
  return timeline.slice(first, last + 1);
}

export function isClarificationReply(s: State, m: Message): boolean {
  if (m.time < groupMessageCutoff() || isBotMessage(s, m)) return false;
  return s.todos.some(t => t.chatId === m.chatId && (m.senderId === t.senderId || m.senderId === s.account?.username) &&
    t.autoAdvance !== false && t.controllerId && (["pending","running"].includes(t.state) || canResumeInvestigation(t,s.runs) || t.state === "closed" && m.time > (t.closure?.at ?? Infinity)) &&
    m.time > (t.closure?.at ?? s.replies.filter(r => r.clarification?.todoId === t.id && r.sentAt).at(-1)?.sentAt ?? s.runs.find(r => r.id === t.runId)?.createdAt ?? Date.now()));
}

export function isTodoBlocked(s: State, todo: Todo) {
  if (s.account?.network === "local") return false;
  return !!s.blockedChatIds?.some(id => id === todo.chatId ||
    s.messages.some(m => m.chatId === id && todo.messageIds.includes(m.id)));
}

export function canCreateControllerTodo(s: State, m: Message, controllerId: string) {
  const chat = s.chats.find(c => c.id === m.chatId);
  return m.chatId === `bot:${controllerId}` || chat?.kind === "direct" ||
    (chat?.kind === "group" && isGroupMention(m, s.account?.username));
}

// The batch shares one synchronous view of chat membership and blocked sources.
// Each message still has its own mention, closure time and quoted source.
export function controllerMessagePolicies(s: State, messages: Message[], controllerId: string) {
  if (!messages.length) return [];
  const sourcesByChat = new Map(messages.map(m => [m.chatId, new Set<string>()]));
  const blockedChats = new Set(s.blockedChatIds);
  const blockedSources = new Set<string>();
  for (const source of s.messages) {
    sourcesByChat.get(source.chatId)?.add(source.id);
    if (blockedChats.has(source.chatId)) blockedSources.add(source.id);
  }
  const visible = s.todos.filter(t => !blockedChats.has(t.chatId) && !t.messageIds.some(id => blockedSources.has(id)));
  const related = new Map([...sourcesByChat].map(([chatId, sources]) =>
    [chatId, visible.filter(t => t.chatId === chatId || t.messageIds.some(id => sources.has(id)))]));
  return messages.map(m => {
    const updateTodoIds = related.get(m.chatId)!.filter(t => t.state === "pending" || t.state === "running" ||
      canResumeInvestigation(t, s.runs) || (t.state === "closed" && m.time > (t.closure?.at ?? Infinity))).map(t => t.id);
    const quote = m.quote?.sourceId;
    return {messageId: m.id, canCreate: canCreateControllerTodo(s, m, controllerId), updateTodoIds,
      ...(quote && {quotedTodoIds: visible.filter(t => t.messageIds.includes(quote)).map(t => t.id)})};
  });
}

export function controllerMessagePolicy(s: State, message: Message, controllerId: string) {
  return controllerMessagePolicies(s, [message], controllerId)[0]!;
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
