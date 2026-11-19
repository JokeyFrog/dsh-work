import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { State } from "./types.js";
import { currentUnansweredReply } from "./reply-feedback.js";
import { chatDisplayName } from "./chat-display.js";

// This projection is never written back into the evidence store.
export function workSnapshot(state: State, view = "todos", waiting?: (run: State["runs"][number]) => boolean): State & {controllerHistoryCount:number} {
  const {triaged,cursors,inboxScans,chatResumedAt,channelNotices,...visible}=state;
  const sources=new Set(state.todos.flatMap(t=>t.messageIds));
  return {
    ...visible,
    runs: waiting ? state.runs.map(run => waiting(run) ? { ...run, modelWaiting: true } : run) : state.runs,
    triaged:[],cursors:{},inboxScans:{},
    replies:state.replies.filter(r=>r.state!=="draft" || !r.unanswered && !r.recommendation || currentUnansweredReply(state,r)),
    controllerHistoryCount:state.projects.find(p=>p.controller)?.controller?.context?.sessions.length ?? 0,
    projects:state.projects.map(({controllerSync,botMessages,controller,...project})=>({
      ...project,botMessages:[],
      controller:controller && {...controller,
        savedSshInputs:undefined,maskedLegacySshInputs:undefined,replyReview:undefined,
        context:controller.context && {
          sessions:[],checkpoint:controller.context.checkpoint,
          maintenanceError:controller.context.maintenanceError,lastBudget:controller.context.lastBudget,
          lifecycle:controller.context.lifecycle,
        },
      },
    })),
    chats:state.chats.map(chat=>({...chat,name:chatDisplayName(chat,state.inbox,state.messages)})),
    // IM bodies have a bounded per-chat history request; todos retain their complete sources.
    messages:view==="todos" ? state.messages.filter(m=>sources.has(m.id)) : [],
    events:view==="settings" ? state.events.slice(0,15) : [],
    channelNotices:(channelNotices ?? []).filter(n=>n.state==="pending").map(n=>({...n,text:""})),
  };
}

export function createSnapshotResponder() {
  const cache=new Map<string,{owner:string;fields:Map<string,string>}>();
  return (req:IncomingMessage,res:ServerResponse,value:unknown)=>{
    res.setHeader("Cache-Control","no-store");
    if(!value || typeof value!=="object" || Array.isArray(value))throw Error("工作台快照格式无效");
    const fields=new Map<string,string>(),hash=createHash("sha256");
    for(const [key,row] of Object.entries(value)){
      const text=JSON.stringify(row);if(text===undefined)continue;
      fields.set(key,text);hash.update(JSON.stringify(key)+":"+text+",");
    }
    const account="account" in value ? value.account : undefined;
    const owner=account && typeof account==="object" && "username" in account ? String(account.username) : "";
    const etag='"'+hash.digest("hex")+'"';
    const previous=cache.get(String(req.headers["if-none-match"]));
    res.setHeader("ETag",etag);
    if(req.headers["if-none-match"]===etag){res.writeHead(304);res.end();return;}
    const encode=(rows:Map<string,string>)=>"{"+[...rows].map(([key,text])=>JSON.stringify(key)+":"+text).join(",")+"}";
    if(previous && previous.owner===owner && req.headers["x-hikwork-delta"]==="1"){
      const changed=new Map([...fields].filter(([key,text])=>previous.fields.get(key)!==text));
      const removed=[...previous.fields.keys()].filter(key=>!fields.has(key));
      res.setHeader("X-Hikwork-Patch","1");
      res.end('{"changed":'+encode(changed)+',"removed":'+JSON.stringify(removed)+'}');
      for(const [key,text] of fields)if(previous.fields.get(key)===text)fields.set(key,previous.fields.get(key)!);
    }else res.end(encode(fields));
    cache.set(etag,{owner,fields});
    while(cache.size>8)cache.delete(cache.keys().next().value!);
  };
}
