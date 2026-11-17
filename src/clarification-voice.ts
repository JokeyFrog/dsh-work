import type { Workbench } from "./workbench.js";
import { communicationStyle } from "./controller-context.js";
import { isBotMessage, messageCutoff } from "./message-context.js";
import { digest } from "./digest.js";

export function clarificationVoice(w: Workbench, chatId: string) {
  const c=w.controller.project?.controller,owner=w.s.account?.username;
  const examples=w.s.blockedChatIds?.includes(chatId) ? [] : w.s.messages.filter(m=>m.chatId===chatId &&
    m.senderId===owner && !m.attachment && !m.quote && m.text.trim() && m.time>=messageCutoff() && !isBotMessage(w.s,m) &&
    !/密码|password|api[_-]?(?:key|secret)|access[_-]?token|authorization|bearer|private key|```/iu.test(m.text))
    .sort((a,b)=>b.time-a.time || b.seq-a.seq).slice(0,6).toReversed().map(m=>m.text.slice(0,400));
  return {preferences:c?.preferences ?? "",communicationStyle:communicationStyle(c?.memories ?? []),styleExamples:examples};
}

export const clarificationVoiceKey=(w:Workbench,chatId:string)=>digest(clarificationVoice(w,chatId));

export function plainClarification(text: string) {
  return text.trim().replace(/^(?:(?:【工作台助理】|\[amr-test-work[^\]\r\n]*\])\s*)+/u, "").trim();
}
