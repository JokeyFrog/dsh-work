import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { State, WorkProject } from "./types.js";
import { sshEndpoint } from "./controller-credentials.js";

export function projectSnapshot({ controllerSync, bot, botMessages, policies, sshLogin, controller, ...project }: WorkProject) {
  return {
    ...project,
    sshLogin: sshEndpoint(sshLogin),
    controller: controller && {
      ...controller,
      savedSshInputs: undefined, maskedLegacySshInputs: undefined, replyReview: undefined, noticeError: undefined,
      context: controller.context && {
        sessions: [], checkpoint: controller.context.checkpoint,
        maintenanceError: controller.context.maintenanceError, lastBudget: controller.context.lastBudget,
        lifecycle: controller.context.lifecycle,
      },
    },
  };
}

// Expose Work data, not the persisted integration state. Existing todos keep read-only source evidence.
export function workSnapshot(state: State, view = "todos", waiting?: (run: State["runs"][number]) => boolean) {
  const sources = new Set(state.todos.flatMap(t => t.messageIds));
  const messages = view === "todos" ? state.messages.filter(m => sources.has(m.id)).map(m => ({
    id: m.id, chatId: m.chatId, seq: m.seq, senderName: m.senderName, senderId: m.senderId,
    time: m.time, own: m.own, text: m.text || m.attachment?.name || "",
  })) : [];
  const sourceChats = new Set(messages.map(m => m.chatId));
  return {
    version: state.version,
    account: state.account && { username: state.account.username },
    projects: state.projects.map(projectSnapshot),
    todos: state.todos,
    seenTodoIds: state.seenTodoIds,
    cloudUrl: state.cloudUrl,
    runs: waiting ? state.runs.map(run => waiting(run) ? { ...run, modelWaiting: true } : run) : state.runs,
    paused: state.paused,
    messages,
    chats: state.chats.filter(chat => sourceChats.has(chat.id)).map(({ id, name }) => ({ id, name })),
    controllerHistoryCount: state.projects.find(p => p.controller)?.controller?.context?.sessions.length ?? 0,
    events: view === "settings" ? state.events.slice(0, 15) : [],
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
