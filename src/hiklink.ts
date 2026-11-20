import type { Attachment, Chat, Message, QuotedMessage } from "./types.js";
import { IntegrationError } from "./integration-error.js";
export { IntegrationError } from "./integration-error.js";

export function rows(payload: any): any[] {
  const data = payload?.data ?? payload;
  if (Array.isArray(data)) return data;
  for (const key of ["items", "list", "records", "syncList", "nodes"])
    if (Array.isArray(data?.[key])) return data[key];
  throw new IntegrationError("接口未返回预期列表；同步游标未推进");
}
export function timeValue(value: unknown): number {
  if (typeof value === "number") return value < 1e12 ? value * 1000 : value;
  if (typeof value === "string" && /^\d+$/.test(value))
    return timeValue(Number(value));
  const text = String(value ?? "");
  return (
    Date.parse(
      /^\d{4}-\d\d-\d\d \d\d:/.test(text)
        ? text.replace(" ", "T") + "+08:00"
        : text,
    ) || 0
  );
}
function contentObject(value: unknown): Record<string, any> | undefined {
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { return; }
  }
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, any>;
}

function messageText(value: unknown): string {
  const v = contentObject(value);
  if (!v) return typeof value === "string" ? value : "";
  if (typeof v.text === "string") return v.text;
  if (typeof v.content === "string") return v.content;
  if (typeof v.name === "string") return v.name;
  if (v.emoticonDesc) return "[表情] " + String(v.emoticonDesc);
  if (Array.isArray(v.members))
    return "群成员更新：" + v.members.map((m: any) => m?.username ?? m?.uid ?? "").filter(Boolean).join("、");
  return "[系统消息]";
}

function imAttachment(kind: unknown, content: unknown, key: string): Attachment | undefined {
  if (kind !== "image" && kind !== "file") return;
  const c = contentObject(content);
  const fileId = c?.fileId ?? c?.fileid;
  if (!c || typeof fileId !== "string" || !fileId) return;
  const size = Number(c.size ?? c.imageSize);
  return {key, source: "im", kind, fileId, name: String(c.name ?? c.imageName ?? (kind === "image" ? "图片.png" : "附件")),
    size: Number.isFinite(size) && size > 0 ? size : 0, flag: String(c.flag).toUpperCase() === "RED" ? "RED" : "BLUE"};
}

// A snapshot remains useful even when the original is outside the history window.
export function quotedEvidence(raw: unknown, key: string, conversation?: {chatId: string; seq: number}):
  {quote: QuotedMessage; attachment?: Attachment} {
  const r = contentObject(raw);
  const quote: QuotedMessage = {kind: "unavailable"};
  if (!r || (conversation && r.chatNo != null && String(r.chatNo) !== conversation.chatId)) return {quote};
  const seq = Number(r.seqId);
  if (Number.isSafeInteger(seq) && seq > 0) {
    if (conversation && seq >= conversation.seq) return {quote};
    quote.seq = seq;
    if (conversation) quote.sourceId = conversation.chatId + ":" + seq;
  }
  if (typeof r.messageId === "string") quote.messageId = r.messageId;
  if (typeof r.senderUid === "string") quote.senderId = r.senderUid;
  quote.senderName = typeof r.senderName === "string" ? r.senderName : quote.senderId;
  quote.time = timeValue(r.gmtSend ?? r.gmtCreated) || undefined;
  if (r.removeStatus === true || r.removeStatus === "Y" || (r.status && r.status !== "ENABLE")) return {quote};
  if (r.msgType === "image") {
    const attachment = imAttachment("image", r.content, key);
    if (attachment) return {quote: {...quote, kind: "image"}, attachment};
  }
  if (r.msgType === "text" || r.msgType === "quote_message") {
    const text = messageText(r.content);
    if (text && text !== "[系统消息]") return {quote: {...quote, kind: "text", text}};
  }
  return {quote};
}
export function normalizeChats(payload: unknown): Chat[] {
  return rows(payload)
    .filter((r) => r.chatNo != null)
    .map((r) => ({
      id: String(r.chatNo),
      name: String(r.chatName || r.chatNo),
      kind:
        r.chatType === "GROUP"
          ? "group"
          : r.chatType === "FILE_HELPER"
            ? "file-helper"
            : r.chatType === "SINGLE"
              ? "direct"
              : "service",
      lastTime: timeValue(r.lastChatTime ?? r.lastMessageTime ?? r.gmtModified),
      latestSeq: Number(r.msgCurrSeq ?? r.maxId ?? 0),
      preview: messageText(
        r.lastMsgContent ?? r.lastMessage?.content ?? r.content ?? "",
      ),
      unread: Number(r.unreadCount ?? 0),
    }));
}
export function normalizeMessages(
  payload: unknown,
  chatId: string,
  username: string,
): Message[] {
  return rows(payload)
    .filter((r) => r.removeStatus !== true && r.removeStatus !== "Y")
    .map((r) => {
      const seq = Number(r.seqId);
      if (!Number.isSafeInteger(seq) || seq < 1)
        throw new IntegrationError("消息序号无效，未推进同步游标");
      const senderId = String(
        r.senderUid ?? r.senderUsername ?? r.createUid ?? "",
      );
      const key = `im:${chatId}:${seq}`;
      const reply = r.msgType === "quote_message" ? contentObject(r.content) : undefined;
      const evidence = r.msgType === "quote_message"
        ? quotedEvidence(reply?.quoteMessage, key + ":quote", {chatId, seq}) : undefined;
      const attachment = evidence?.attachment ?? imAttachment(r.msgType, r.content, key);
      return {
        id: `${chatId}:${seq}`,
        chatId,
        seq,
        imType: typeof r.msgType === "string" ? r.msgType : undefined,
        senderId,
        senderName: String(r.senderName ?? senderId),
        text: evidence ? (typeof reply?.text === "string" ? reply.text : (reply ? "" : messageText(r.content))) : attachment ? "" : messageText(r.content),
        ...(evidence && {quote: evidence.quote}),
        time: timeValue(r.gmtCreated ?? r.sendTime ?? r.createTime),
        own: senderId === username,
        mentions:
          typeof r.atWho === "string"
            ? r.atWho
                .split(",")
                .map((u: string) => u.trim())
                .filter(Boolean)
            : [],
        ...(attachment ? { attachment } : {}),
      };
    });
}
export interface HiklinkPort {
  call(args: string[], env?: Record<string, string>): Promise<any>;
  login(username: string, password: string, network: string): Promise<void>;
  importToken(username: string, token: string, network: string): Promise<void>;
  logout(): Promise<void>;
}
