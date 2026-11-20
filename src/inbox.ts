import { messageCutoff, isBotChat, isBotMessage, groupMessageCutoff, isGroupMention } from "./message-context.js";
import { normalizeMessages, type HiklinkPort } from "./hiklink.js";
import type { State, Message, Chat, InboxItem } from "./types.js";
export function attention(
  chat: Chat,
  m: Message,
  username: string,
): InboxItem | undefined {
  if (m.own || !m.senderId) return;
  const kind =
    chat.kind === "direct"
      ? "direct"
      : chat.kind === "group" &&
          isGroupMention(m, username)
        ? "mention"
        : undefined;
  if (!kind) return;
  return {
    chatId: chat.id,
    messageId: m.id,
    seq: m.seq,
    time: m.time,
    senderName: m.senderName,
    preview:
      m.text ||
      (m.attachment?.kind === "image"
        ? "[图片] "
        : m.attachment
          ? "[文件] "
          : "") + (m.attachment?.name ?? ""),
    kind,
  };
}
export class InboxScanner {
  constructor(private cli: HiklinkPort) {}
  async sync(s: State) {
    if (!s.account) return;
    if ((s.inboxScanVersion ?? 0) < 4) {
      // Rebuild group entries under personal and broadcast mention admission.
      for (const chat of s.chats)
        if (chat.kind === "group") delete s.inboxScans[chat.id];
      s.inbox = s.inbox.filter(i => s.chats.some(c => c.id === i.chatId && c.kind === "direct"));
    }
    if ((s.inboxScanVersion ?? 0) < 5) {
      for (const item of s.inbox) {
        if (item.preview.includes("\uFFFD") || item.senderName.includes("\uFFFD"))
          delete s.inboxScans[item.chatId];
      }
      s.inboxScanVersion = 5;
    }
    const owner = s.account.username,
      cutoff = messageCutoff();
    s.inbox = s.inbox.filter(
      (i) => !isBotChat(s, i.chatId) && !s.blockedChatIds?.includes(i.chatId) && i.time >= (s.chatResumedAt?.[i.chatId] ?? 0) && i.time >= (s.chats.some(c => c.id === i.chatId && c.kind === "group") ? groupMessageCutoff() : cutoff) && s.chats.some((c) => c.id === i.chatId),
    );
    const chats = s.chats.filter((c) => !isBotChat(s, c.id) && !s.blockedChatIds?.includes(c.id) && ["group", "direct"].includes(c.kind));
    const pending = chats
      .filter(
        (c) =>
          !s.inboxScans[c.id]?.complete ||
          s.inboxScans[c.id]?.observedTime !== c.lastTime,
      )
      .sort((a, b) => {
        const x = s.inboxScans[a.id],
          y = s.inboxScans[b.id];
        const freshX = !x || x.observedTime !== a.lastTime,
          freshY = !y || y.observedTime !== b.lastTime;
        return (
          Number(freshY) - Number(freshX) ||
          (freshX
            ? b.lastTime - a.lastTime
            : (x?.scannedAt ?? 0) - (y?.scannedAt ?? 0))
        );
      });
    s.inboxError = undefined;
    for (let start = 0; start < Math.min(20, pending.length); start += 4) {
      const results = await Promise.allSettled(
        pending.slice(start, Math.min(start + 4, 20)).map(async (chat) => {
          let scan = s.inboxScans[chat.id];
          if (!scan || scan.observedTime !== chat.lastTime) {
            const d = await this.cli.call([
              "im",
              "detail",
              "--chat-no",
              chat.id,
            ]);
            const latest = Number(d.data?.msgCurrSeq ?? d.data?.maxId ?? 0);
            if (!Number.isSafeInteger(latest) || latest < 0)
              throw new Error("收件箱消息序号无效");
            scan = {
              observedTime: chat.lastTime,
              beforeSeq: latest,
              complete: latest === 0,
              scannedAt: Date.now(),
            };
          }
          if (scan.complete) {
            s.inboxScans[chat.id] = scan;
            return;
          }
          const end = scan.beforeSeq,
            begin = Math.max(1, end - 99);
          const messages = normalizeMessages(
            await this.cli.call([
              "im",
              "messages",
              "--chat-no",
              chat.id,
              "--begin-seq",
              String(begin),
              "--end-seq",
              String(end),
            ]),
            chat.id,
            owner,
          )
            .filter((m) => m.seq >= begin && m.seq <= end)
            .sort((a, b) => b.seq - a.seq);
          const found = messages
            .filter((m) => !isBotMessage(s, m) && m.time >= Math.max(cutoff, s.chatResumedAt?.[chat.id] ?? 0))
            .map((m) => attention(chat, m, owner))
            .find(Boolean);
          const previous = s.inbox.find((i) => i.chatId === chat.id);
          if (found && (!previous || found.seq >= previous.seq)) {
            s.inbox = s.inbox.filter((i) => i.chatId !== chat.id);
            s.inbox.push(found);
          }
          scan.beforeSeq = begin - 1;
          scan.scannedAt = Date.now();
          scan.complete =
            !!found ||
            begin === 1 ||
            messages.some((m) => m.time > 0 && m.time < (chat.kind === "group" ? groupMessageCutoff() : cutoff)) ||
            !!(previous && begin <= previous.seq);
          s.inboxScans[chat.id] = scan;
        }),
      );
      for (const r of results)
        if (r.status === "rejected")
          s.inboxError =
            r.reason instanceof Error ? r.reason.message : "收件箱读取失败";
    }
    s.inbox.sort((a, b) => b.time - a.time);
    s.inboxPending = chats.filter(
      (c) =>
        !s.inboxScans[c.id]?.complete ||
        s.inboxScans[c.id]?.observedTime !== c.lastTime,
    ).length;
  }
}
