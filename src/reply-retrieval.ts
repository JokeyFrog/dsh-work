import type { ContextRequest, ControllerResult } from "./controller-schema.js";
import { ControllerSessions } from "./controller-sessions.js";
import { digest, relevance } from "./controller-context.js";
import { controllerMemoryServices, readControllerMemoryEvidence, type MemoryEvidence } from "./controller-memory.js";
import { isBotMessage } from "./message-context.js";
import type { Message } from "./types.js";
import type { Workbench } from "./workbench.js";

// Archive originals provide background only. The live entry still owns routing,
// delivery and freshness. Historical attachment contents require a separate reader.
export function replyRetrieval(w:Workbench, sessions:ControllerSessions, entry:Message, conversation:Message[], limit:number, assertCurrent:()=>void, signal:AbortSignal) {
  const history:Message[]=[], memoryEvidence:MemoryEvidence[]=[];
  const responses:{request:ContextRequest;count:number;issue?:string}[]=[];
  const seen=new Set<string>();
  const context={history,memoryEvidence,retrieval:{responses},memoryServices:{wiki:["tools/list",...controllerMemoryServices.wiki.tools]}};
  const room=()=>sessions.count({history,memoryEvidence,responses})<=Math.min(6000,limit);
  const search=async(query:string,offset=0)=>{
    const liveIds=new Set(w.s.messages.map(m=>m.id));
    const recentIds=new Set(conversation.map(m=>m.id));
    const group=w.s.chats.some(chat=>chat.id===entry.chatId && chat.kind==="group");
    const allowed=(m:Message)=>m.chatId===entry.chatId && m.time>=(w.s.chatResumedAt?.[m.chatId]??0) &&
      m.time<=entry.time && !m.attachment && !isBotMessage(w.s,m) &&
      (!group || m.own || m.senderId===entry.senderId) && !recentIds.has(m.id);
    const archived=await sessions.archive.searchMessages(query,liveIds,offset+5,{chatId:entry.chatId,accept:allowed});
    assertCurrent();
    const rows=[...archived,...w.s.messages.filter(m=>allowed(m) && relevance(m.text,query)>0)]
      .sort((a,b)=>relevance(b.text,query)-relevance(a.text,query) || b.time-a.time);
    const page=rows.slice(offset,offset+5);
    for(const m of page) if(!history.some(row=>row.id===m.id)) history.push(m);
    return page.length;
  };
  const read=async(q:ContextRequest)=>{
    assertCurrent();
    const key=digest(q);
    if(seen.has(key) || seen.size>=6)throw Error("推荐补读请求重复或超出次数");
    seen.add(key);
    let count=0,issue:string|undefined;
    const size=history.length;
    if(q.kind==="search" && q.scope==="messages" && (!q.chatId || q.chatId===entry.chatId)){
      try { count=await search(q.query,q.offset); }
      catch { assertCurrent(); issue="历史原文暂时无法读取，请保留缺口或使用其他已读依据"; }
      if(!room()){history.splice(size);count=0;issue="历史原文超过预算，请缩小查询范围";}
    }else if(q.kind==="memory" && q.service==="wiki"){
      const {kind,...query}=q;
      let row:MemoryEvidence|undefined;
      try{row=await readControllerMemoryEvidence(w,query,signal);}
      catch{assertCurrent();issue="知识库查询未成功，请保留事实缺口";}
      assertCurrent();
      if(row){
        if(JSON.stringify(row.result).length<=96000){
          memoryEvidence.push(row);
          if(room())count=1;else memoryEvidence.pop();
        }
        if(!count)issue="知识正文超过预算，请缩小检索条数或正文行范围";
      }
    }else throw Error("推荐只能读取本会话历史原文和主控只读知识库");
    responses.push({request:q,count,issue});
  };
  return {context,read,async expand(result:ControllerResult) {
    if(result.replyReview?.length || result.items.length || result.memories.length || result.automaticReply || result.lifecycleReview ||
        result.todoTransitions?.length || result.communicationStyles?.length || result.ownerAttention || result.deferred || result.messageDecisions?.length)
      throw Error("推荐补读不能同时提交业务结果");
    for(const q of result.contextRequests??[])await read(q);
  }};
}
