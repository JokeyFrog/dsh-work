import { z } from "zod";
import { digest, type MemoryFact, type NativeEntry } from "./controller-context.js";
import { isBotMessage } from "./message-context.js";
import type { Message, State, WorkProject } from "./types.js";

export const communicationStyleSchema = z.object({
  dimension: z.enum(["tone", "brevity", "structure", "wording"]),
  fact: z.string().trim().min(1).max(300),
  basis: z.enum(["explicit", "observed"]),
  messageIds: z.array(z.string().min(1)).min(1).max(10),
  forget: z.boolean().optional(),
}).strict();
type StyleUpdate = z.infer<typeof communicationStyleSchema>;
export const styleSampleKey = (m: Message) => digest([m.id, m.text]);

export function styleSamples(s: State, p: WorkProject, conversation: NativeEntry[], extra: Message[] = []) {
  const owner = s.account!.username;
  const native: Message[] = conversation.filter(e => e.role === "user" && e.input).map(e => ({
    id: "native:" + e.id, chatId: "bot:" + p.id, senderId: owner, senderName: owner,
    seq: e.time, time: e.time, text: e.text, own: false,
  }));
  const edited: Message[]=s.replies.filter(r=>r.state==="sent" && r.userEdited && r.sentAt).map(r=>({
    id:"reply:"+r.id,chatId:r.chatId,senderId:owner,senderName:owner,seq:r.sentAt!,time:r.sentAt!,
    text:r.text.replace(/^(?:\[amr-test-work[^\n]*\]|【工作台助理】)\s*\n?/,""),own:true,
  }));
  const automated = new Set(s.replies.flatMap(r => [r.userEdited ? undefined : r.text,r.generatedText,r.suggestion?.text,r.suggestion?.sourceText,...(r.suggestion?.previousTexts ?? [])]).filter((text):text is string=>!!text).map(text=>text.trim()));
  const candidates = [...new Map([...native, ...s.messages, ...edited, ...extra].map(m => [m.id, m])).values()]
    .filter(m => m.senderId === owner && m.text.trim() && !m.attachment &&
      !s.blockedChatIds?.includes(m.chatId) && m.time >= (s.chatResumedAt?.[m.chatId] ?? 0) &&
      (m.chatId === "bot:" + p.id || (!isBotMessage(s, m) && s.chats.some(c => c.id === m.chatId && ["direct", "group"].includes(c.kind)))) &&
      !automated.has(m.text.trim()) && !m.text.includes("[amr-test-work"))
    .sort((a, b) => b.time - a.time || a.id.localeCompare(b.id));
  const processed = new Set(p.controller?.context?.styleProcessed ?? []);
  const fresh = candidates.filter(m => !processed.has(styleSampleKey(m))).slice(0, 32);
  // Previous examples support small incremental batches; only fresh evidence can revise a memory.
  return fresh.length ? [...fresh, ...candidates.filter(m => processed.has(styleSampleKey(m))).slice(0, 8)] : [];
}

export function updateCommunicationStyle(facts: MemoryFact[], updates: StyleUpdate[], samples: Message[], processed: string[]) {
  const next = structuredClone(facts), seen = new Set(processed);
  if (new Set(updates.map(u => u.dimension)).size !== updates.length) throw new Error("表达习惯每轮每个维度只能更新一次");
  for (const update of updates) {
    const sources = update.messageIds.map(id => samples.find(m => m.id === id));
    if (sources.some(m => !m) || new Set(update.messageIds).size !== sources.length ||
      !sources.some(m => m && !seen.has(styleSampleKey(m)))) throw new Error("表达习惯缺少本轮本人样本");
    const evidence = sources as Message[];
    if (update.basis === "observed" && (update.forget || new Set(evidence.map(m => m.text.trim())).size < 3))
      throw new Error("推断表达习惯至少需要三条不同的本人表达；停用须由本人明确要求");
    const previous = next.filter(m => m.style?.dimension === update.dimension);
    const timestamp = Math.max(...evidence.map(m => m.time));
    // Explicit corrections and forget requests also win over later observations.
    if (update.basis === "observed" && previous.some(m => m.style!.basis === "explicit")) continue;
    if (previous.some(m => (m.createdAt ?? 0) > timestamp)) continue;
    if (!update.forget && previous.some(m => m.status === "active" && m.fact === update.fact && m.style!.basis === update.basis)) continue;
    const id = digest(["style", update, timestamp]).slice(0, 24);
    if (next.some(m => m.id === id)) continue;
    for (const old of previous.filter(m => !m.status || m.status === "active")) {
      old.status = update.forget ? "forgotten" : "superseded"; old.replacedBy = id;
    }
    next.push({ id, key: "communication-style:" + update.dimension, scope: "user", fact: update.fact,
      messageIds: update.messageIds, createdAt: timestamp, status: update.forget ? "forgotten" : "active",
      style: { dimension: update.dimension, basis: update.basis } });
  }
  return next;
}
