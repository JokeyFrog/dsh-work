import type { Workbench } from "./workbench.js";
import type { Assistant, Message } from "./types.js";

const RETRY_MS = 5 * 60 * 1000;
export function imageRetryReady(m: Message) {
  const r = m.attachment?.reading;
  return !r || r.state === "read" || r.state === "deferred" || Date.now() - r.attemptedAt >= RETRY_MS;
}

// Read new evidence first, then recent same-chat history. Only summaries enter
// workspace state; raw bytes use FileTransfers and the host attachment store.
export async function readControllerImages(w: Workbench, assistant: Assistant, owner: string,
  messages: Message[], history: Message[], signal: AbortSignal,
  budget: {remaining:number;bytesLeft:number;includeHistory?:boolean} = { remaining: 8, bytesLeft: 20 * 1024 * 1024 }) {
  const evidence = [...history, ...messages];
  const resumedAt = new Map(evidence.map(m => [m.chatId, w.s.chatResumedAt?.[m.chatId]]));
  const assertCurrent = (m: Message) => {
    signal.throwIfAborted();
    if (w.s.account?.username !== owner || w.s.paused ||
      w.s.blockedChatIds?.includes(m.chatId) || w.s.chatResumedAt?.[m.chatId] !== resumedAt.get(m.chatId))
      throw new Error("图片来源或主控状态已变化，本轮读取已取消");
  };
  const selected=budget.includeHistory===false ? messages : [...messages, ...history.toReversed()];
  for (const m of selected) {
    const a = m.attachment;
    if (a?.kind !== "image" || a.reading?.state === "read") continue;
    assertCurrent(m);
    if (!imageRetryReady(m)) continue;
    if (!budget.remaining || !budget.bytesLeft) {
      a.reading = { state: "deferred", detail: "本轮图片读取额度已用完，尚未读取", attemptedAt: Date.now() };
      continue;
    }
    budget.remaining--;
    let stage: "download_failed" | "recognition_failed" = "download_failed";
    let reading: NonNullable<typeof a.reading>;
    try {
      if (a.size > 10 * 1024 * 1024) throw new Error("自动读图支持 10 MB 以内的图片，请提供压缩后的图片");
      w.files.register(owner, a);
      await w.files.download(owner, a.key);
      assertCurrent(m);
      if (a.size <= 10 * 1024 * 1024 && a.size > budget.bytesLeft) {
        a.reading = { state: "deferred", detail: "本轮图片读取大小额度不足，尚未读取", attemptedAt: Date.now() };
        continue;
      }
      stage = "recognition_failed";
      const image = await w.files.preview(owner, a.key, Math.min(budget.bytesLeft, 10 * 1024 * 1024));
      assertCurrent(m);
      budget.bytesLeft -= image.bytes.length;
      if (!w.host.readImage) throw new Error("当前宿主不支持图片识别");
      const context = JSON.stringify({
        owner, messageId: m.id,
        chat: w.s.chats.filter(c => c.id === m.chatId).map(({ id, name, kind }) => ({ id, name, kind })),
        messages: evidence.filter(x => x.chatId === m.chatId).map(x => ({
          id: x.id, senderId: x.senderId, senderName: x.senderName, time: x.time,
          text: x.text, quote: x.quote, mentions: x.mentions, attachment: x.attachment,
        })),
      });
      const result = await w.host.readImage(assistant, { ...image, name: a.name }, context, signal);
      reading = { ...result, attemptedAt: Date.now() };
    } catch (e) {
      assertCurrent(m);
      const detail = String(e instanceof Error ? e.message : "图片处理失败")
        .replace(/(?:Bearer\s+|(?:api[_-]?key|token|password)[=:]\s*)\S+/gi, "<已隐藏凭据>").slice(0, 500);
      reading = { state: stage, detail, attemptedAt: Date.now() };
    }
    assertCurrent(m);
    a.reading = reading;
    await w.store.save();
  }
}
