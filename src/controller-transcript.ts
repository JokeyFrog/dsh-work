import { controllerDisplayEvent } from "./controller-record.js";
import type { Workbench } from "./workbench.js";

export function controllerSegments(w:Workbench,before?:string) {
  w.requireLogin();
  const project=w.controller.project;
  if(!project)throw Error("请先配置主控 Agent");
  const sessions=project.controller?.context?.sessions ?? [];
  const end=before ? sessions.findIndex(s=>s.id===before) : sessions.length;
  if(end<0)throw Error("历史位置已变化，请回到最新记录");
  const start=Math.max(0,end-32);
  return {owner:w.s.account!.username,projectId:project.id,total:sessions.length,
    sessions:sessions.slice(start,end).map(({id,startedAt,archivedAt,nativeArchivedAt},i)=>({id,startedAt,archivedAt,nativeArchivedAt,ordinal:start+i+1})).reverse(),
    nextBefore:start>0 ? sessions[start]!.id : undefined};
}

export interface TranscriptEntry {
  id: string;
  role: "user" | "assistant" | "record" | "internal";
  text: string;
  time: number;
  attachments: boolean;
}

// Presentation only: never feed this combined transcript into a model request.
export function transcriptEntries(id: string, events: readonly any[]): TranscriptEntry[] {
  return events.flatMap(raw => {
    const event = controllerDisplayEvent(raw);
    if (event.surfaceOp !== "append" || !["user/message", "assistant/message"].includes(event.type)) return [];
    const user = event.type === "user/message", message = user ? event.data : event.data.message;
    if (user && message.source?.kind !== "user") return [];
    if (user && String(message.source?.rpcId ?? "").startsWith("controller-context:")) return [];
    const content = message.content ?? [];
    const text = content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n");
    const attachments = content.some((b: any) => ["image", "file"].includes(b.type));
    if (!text && !attachments) return [];
    const rpcId = String(message.source?.rpcId ?? "");
    // Earlier releases used random RPC IDs for these exact host envelopes.
    // Retain their full source, but do not label injected prompts as the user.
    const internal = user && (/^(?:amr-notice:|controller:)/.test(rpcId) || /^(?:工作台通知（已核对事实）：\n|工作进展：\n|# 主控 Agent\n\n你是用户的工作主控)/.test(text));
    return [{ id: `${id}:${event.seq}`, role: internal ? "internal" as const : user ? rpcId.startsWith("amr-record:") ? "record" as const : "user" as const : "assistant" as const, text, time: event.time ?? 0, attachments }];
  });
}

export async function controllerTranscript(w: Workbench, options: { before?: { sessionId: string; entryId?: string }; excludeSessionId?: string } = {}) {
  w.requireLogin();
  const owner = w.s.account!.username, project = w.controller.project;
  if (!project) throw new Error("请先配置主控 Agent");
  if (!w.host.controllerTranscript) throw new Error("当前宿主不支持连续对话历史");
  const sessions = [...(project.controller!.context?.sessions ?? [])];
  if (project.chatSessionId && !sessions.some(s => s.id === project.chatSessionId)) sessions.push({ id: project.chatSessionId, startedAt: project.createdAt });
  if (options.excludeSessionId && !sessions.some(s=>s.id===options.excludeSessionId)) throw new Error("主控分段不存在");
  let index = options.before ? sessions.findIndex(s=>s.id===options.before!.sessionId) : sessions.length-1;
  if (options.before && index < 0) throw new Error("历史位置已变化，请回到最新记录");
  if (options.before && !options.before.entryId) index--;
  const segments: {id:string;startedAt:number;entries:TranscriptEntry[];error?:string}[] = [];
  let count=0,characters=0,hasMore=false;
  // Page whole messages, not truncated text. A single oversized message remains whole.
  for (; index>=0; index--) {
    const session=sessions[index]!;
    if (session.id===options.excludeSessionId) continue;
    let entries:TranscriptEntry[];
    try { entries=await w.host.controllerTranscript(session.id); }
    catch {
      segments.unshift({id:session.id,startedAt:session.startedAt,entries:[],error:"此分段暂时无法读取，请重试或打开原始对话。"});
      count++;
      if(count>=40){hasMore=index>0;break;}
      continue;
    }
    if (w.s.account?.username !== owner || w.controller.project !== project) throw new Error("账号或主控已变化，请刷新后重试");
    let end=entries.length;
    if(options.before?.sessionId===session.id && options.before.entryId){
      end=entries.findIndex(e=>e.id===options.before!.entryId);
      if(end<0)throw new Error("历史位置已变化，请回到最新记录");
    }
    let start=end;
    while(start>0 && count<40 && (count===0 || characters+entries[start-1]!.text.length<=64000)) {
      start--;count++;characters+=entries[start]!.text.length;
    }
    if(start<end)segments.unshift({id:session.id,startedAt:session.startedAt,entries:entries.slice(start,end)});
    if(start>0 || count>=40 || characters>=64000){hasMore=start>0 || index>0;break;}
  }
  if (w.s.account?.username !== owner || w.controller.project !== project) throw new Error("账号或主控已变化，请刷新后重试");
  const oldest=segments[0];
  return { owner, projectId: project.id, activeSessionId: project.chatSessionId, segments, hasMore,
    nextBefore:hasMore && oldest ? {sessionId:oldest.id,entryId:oldest.entries[0]?.id} : undefined };
}
