import { z } from "zod";
import type { Workbench } from "./workbench.js";
import { assertClosureSources } from "./controller-closure.js";
import { digest } from "./digest.js";
import { isBotMessage } from "./message-context.js";

const id = z.string().min(1).max(200);
const consolidation = z.object({
  requestId:z.uuid(), todoId:id, relatedTodoIds:z.array(id).min(1).max(12),
  title:z.string().trim().min(1).max(160), detail:z.string().trim().min(1).max(3000),
  messageIds:z.array(id).min(2).max(150),
  resolution:z.object({messageId:id,confirmationId:id,reason:z.string().trim().min(1).max(1000)}).strict().optional(),
}).strict();

// An explicit correction of already split communication tasks. Keep source cards
// for existing links and history. Only the original request owns fulfillment.
export function consolidateCoordination(w: Workbench, input:unknown) {
  const change=consolidation.parse(input);
  return w.serial(async()=>{
    w.requireLogin();
    const root=w.s.todos.find(t=>t.id===change.todoId);
    if(!root || root.controllerId!==w.controller.project?.id || !root.controllerId) throw Error("原事项不可访问");
    const key=digest(change);
    const prior=root.coordinationMerges?.find(entry=>entry.requestId===change.requestId);
    if(prior){
      if(prior.digest!==key) throw Error("归并请求编号已用于另一项更正");
      await w.store.save();
      return {ok:true,todoId:root.id};
    }
    const ids=[root.id,...change.relatedTodoIds];
    if(new Set(ids).size!==ids.length) throw Error("重复的归并事项");
    const cards=ids.map(id=>{
      const t=w.s.todos.find(t=>t.id===id);
      if(!t || t.controllerId!==root.controllerId || t.state!=="pending" || t.autoAdvance===false || t.consolidatedInto ||
        t.confirmedProject && root.confirmedProject?.id!==t.confirmedProject.id || t.runId || t.pullRequest || t.deploymentNotice || t.implementation ||
        w.s.runs.some(r=>r.todoIds.includes(id)) || w.s.replies.some(r=>r.clarification?.todoId===id && ["draft","sending"].includes(r.state)) ||
        !["answer","summarize"].includes(t.action) || w.s.paused || w.isTodoBlocked(t) ||
        !w.s.chats.some(c=>c.id===t.chatId && c.kind==="direct")) throw Error("只能归并当前可访问且没有待执行动作的私聊协调事项");
      return t;
    });
    const chats=new Set(cards.map(t=>t.chatId));
    const selected=change.messageIds.map(id=>{
      const m=w.s.messages.find(m=>m.id===id);
      if(!m || !chats.has(m.chatId) || isBotMessage(w.s,m) || m.time<(w.s.chatResumedAt?.[m.chatId]??0)) throw Error("协调来源消息缺失或不属于选中事项");
      return m;
    });
    if(cards.some(t=>!selected.some(m=>m.chatId===t.chatId && t.messageIds.includes(m.id))))
      throw Error("每张卡都需要原来源消息");
    if(change.resolution) assertClosureSources(w.s,root,selected.find(m=>m.id===change.resolution!.messageId),
      selected.find(m=>m.id===change.resolution!.confirmationId),true);
    const at=Date.now();
    (root.coordinationMerges??=[]).push({requestId:change.requestId,digest:key,at,relatedTodoIds:change.relatedTodoIds,
      messageIds:[...new Set(change.messageIds)],previousQuestions:[...(root.questions??[])]});
    root.requestMessageIds??=[...root.messageIds];
    root.messageIds=[...new Set([...cards.flatMap(t=>t.messageIds),...change.messageIds])];
    root.title=change.title;root.detail=change.detail;
    for(const t of cards.slice(1)){t.state="dismissed";t.consolidatedInto=root.id;}
    if(change.resolution){
      root.coordinationReceipt=change.resolution;
      root.questions=[];root.questionItems=[];root.sourceQuestions=[];root.needsClarification=false;
    }
    w.event("triage","跨会话协调归回原事项",root.id+" · "+change.relatedTodoIds.join("、"),root.projectId);
    await w.store.save();
    return {ok:true,todoId:root.id};
  });
}
