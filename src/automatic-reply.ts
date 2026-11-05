import type { Workbench } from "./workbench.js";
import type { Message, Reply, WorkerImage } from "./types.js";
import { automaticReplySchema, replyVerificationSchema } from "./controller-schema.js";
import { digest } from "./controller-context.js";
import { isBotMessage } from "./message-context.js";

export const ASSISTANT_LABEL = "【工作台助理】";
export const AUTO_REPLY_THRESHOLD = .99;
export const replySnapshot = (w: Workbench, chatId: string) => digest(w.s.messages.filter(m => m.chatId === chatId).map(m => [m.id,m.text,m.attachment?.key,m.attachment?.reading]));
export function currentAutomaticReply(w: Workbench, r: Reply) {
  const a=r.automatic, p=w.controller.project;
  return !!a && !w.s.paused && w.s.account?.username===a.owner && p?.id===a.controllerId && p.controller?.enabled && p.controller.autoProgress!=="off" &&
    !w.s.blockedChatIds?.includes(r.chatId) && a.confidence>=AUTO_REPLY_THRESHOLD && r.text===a.text &&
    Date.now()-a.verifiedAt<10*60000 && replySnapshot(w,r.chatId)===a.snapshot &&
    a.sourceIds.every(id=>w.s.messages.some(m=>m.id===id && m.chatId===r.chatId && !m.own && !isBotMessage(w.s,m) &&
      m.time >= (w.s.chatResumedAt?.[r.chatId]??0))) && r.at.length===1 &&
    w.s.messages.some(m=>a.sourceIds.includes(m.id) && m.senderId===r.at[0]);
}

export async function prepareAutomaticReply(w:Workbench, candidate:unknown, messages:Message[], evidence:Message[], signal:AbortSignal) {
  const proposal=automaticReplySchema.parse(candidate), p=w.controller.project!;
  const sources=proposal.messageIds.map(id=>messages.find(m=>m.id===id));
  if (sources.some(m=>!m || m.own || isBotMessage(w.s,m)) || new Set(sources.map(m=>m!.chatId)).size!==1 || new Set(sources.map(m=>m!.senderId)).size!==1)
    throw new Error("自动答复来源无效");
  const source=sources[0]!, owner=w.s.account!.username;
  const chat=w.s.chats.find(c=>c.id===source.chatId);
  if (!chat || !["direct","group"].includes(chat.kind)) throw new Error("自动答复会话无效");
  const id="answer:"+digest([owner,source.chatId,[...proposal.messageIds].sort()]);
  if (w.s.replies.some(r=>r.id===id && r.state!=="draft")) return {suppressed:true, reason:"该问题已尝试答复"};
  if (proposal.confidence<AUTO_REPLY_THRESHOLD || !w.host.verifyReply) return {suppressed:false,reason:"答复置信度不足或缺少独立证据复核"};
  if(sources.some(m=>Date.now()-m!.time>24*3600000))return {suppressed:true,reason:"历史问题不补发自动答复"};
  const snapshot=replySnapshot(w,source.chatId);
  const context=w.s.messages.filter(m=>m.chatId===source.chatId).sort((a,b)=>a.seq-b.seq).slice(-40);
  const known=new Map(evidence.map(m=>[m.id,m]));
  const ids=[...new Set([...proposal.messageIds,...proposal.claims.flatMap(c=>c.sourceIds)])];
  if (ids.some(id=>!known.has(id) || known.get(id)!.chatId!==source.chatId)) throw new Error("自动答复引用了未读取的证据");
  const images:WorkerImage[]=[];
  let bytes=20*1024*1024;
  for(const id of ids) {
    const m=known.get(id)!, a=m.attachment;
    if(a?.kind!=="image")continue;
    if(a.reading?.state!=="read" || images.length===8) return {suppressed:false,reason:"原图证据不完整"};
    const image=await w.files.preview(owner,a.key,Math.min(bytes,10*1024*1024));
    bytes-=image.bytes.length;images.push({...image,name:a.name,sourceId:id});
  }
  const check=replyVerificationSchema.parse(await w.host.verifyReply(p.assistant,JSON.stringify({proposal,preferences:p.controller?.preferences,context,evidence:ids.map(id=>known.get(id))}),images,AbortSignal.any([signal,AbortSignal.timeout(180000)])));
  signal.throwIfAborted();
  if(check.alreadyAnswered || check.waitRequested) return {suppressed:true,reason:check.reason};
  if(!check.supported || !check.lowRisk || !check.recipientClear || check.confidence<AUTO_REPLY_THRESHOLD)
    return {suppressed:false,reason:check.reason};
  const text=ASSISTANT_LABEL+"\n"+proposal.text.replace(/^【工作台助理】\s*/,"");
  const reply:Reply={id,runId:id,chatId:source.chatId,at:[source.senderId],text,state:"draft",automatic:{
    owner,controllerId:p.id,sourceIds:proposal.messageIds,snapshot,text,confidence:Math.min(check.confidence,proposal.confidence),verifiedAt:Date.now()}};
  if(!currentAutomaticReply(w,reply)) throw new Error("答复复核期间会话或账号发生变化，请重新判断");
  return {suppressed:false,reason:check.reason,reply};
}
