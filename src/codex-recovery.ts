import { codexToolOutcome, resultLabel } from "./codex-tool-result.js";
import { z } from "zod";
import { codexPlanRows } from "./cli-todos.js";
import { codexErrorMessage } from "./codex-error-message.js";

const request = z.object({stage:z.enum(["responses","compact"]),status:z.number()});
const receipt = z.object({id:z.string(),text:z.string()});
const stateSchema = z.object({goal:z.string(),latestRequest:z.string(),openSteps:z.array(z.string()),turn:z.number(),codex:z.boolean(),manual:z.boolean(),completed:z.array(receipt),pending:z.array(receipt),
  request:request.nullable(),failure:z.string().nullable()});
export type Recovery = z.infer<typeof stateSchema>;
const limit = (v: string, n: number) => v.length > n ? v.slice(0,n-1)+"…" : v;
const recent = (entries: Recovery["completed"], row: Recovery["completed"][number]) =>
  [...entries.filter(entry => entry.id !== row.id),row].slice(-8);

function operation(item: any) {
  if (item.type === "commandExecution") return "终端命令 " + (item.commandActions?.[0]?.name ?? item.command?.split(/\s/)[0] ?? "");
  if (item.type === "fileChange") return "文件变更 " + (item.changes ?? []).slice(0,3).map((c:any)=>String(c.path).split(/[\\/]/).at(-1)).join("、");
  if (item.type === "mcpToolCall") return String(item.server)+" / "+String(item.tool);
  if (item.type === "contextCompaction") return "压缩上下文";
}

export const codexRecoveryProjection = {
  key:"amrCodexRecovery",stateVersion:3,stateSchema,
  init:():Recovery=>({goal:"",latestRequest:"",openSteps:[],turn:0,codex:false,manual:false,completed:[],pending:[],request:null,failure:null}),
  apply(state:Recovery,event:any):Recovery {
    const d=event.data;
    if (event.type==="turn/start") return {...state,turn:d.turn,codex:false,request:null,failure:null};
    if (event.type==="user/message" && d.source?.kind==="user" && !d.source.rpcId?.startsWith("codex-command:")) {
      const text=(d.content ?? []).filter((b:any)=>b.type==="text").map((b:any)=>b.text).join("\n").trim();
      if (text && !/^\/(?:compact|review)(?:\s|$)/.test(text))
        return {...state,goal:state.goal || limit(text,1200),latestRequest:limit(text,1200)};
    }
    if (event.type==="plugin:amr-codex/start") return {...state,codex:true};
    if (event.type==="plugin:amr-codex/thread") return {...state,manual:d.interactive ?? d.manual===true};
    if (!state.codex) return state;
    if (event.type==="plugin:amr-codex/request-error" && d.turn===state.turn) {
      const result=request.safeParse(d.request);
      if (result.success) return {...state,request:result.data.status >= 400 ? result.data : null};
    }
    if (event.type==="plugin:amr-codex/item" && d.turn===state.turn) {
      for (const e of d.events) {
        if (e.method === "turn/plan/updated" && Array.isArray(e.params?.plan)) {
          const openSteps = codexPlanRows(e.params.plan).filter(row => row.status !== "completed")
            .slice(0, 12).map(row => limit(row.content, 240));
          state = {...state, openSteps};
        }
        const item=e.params?.item;
        if (!item?.id) continue;
        const text=operation(item);
        if (!text) continue;
        const row={id:limit(item.id,100),text:limit(text,120)};
        if (e.method==="item/started") state={...state,pending:recent(state.pending,row)};
        if (e.method==="item/completed") {
          const outcome = codexToolOutcome(item);
          const success = outcome === "success";
          if (!success) row.text = resultLabel[outcome] + " · " + row.text;
          state=success ? {...state,pending:state.pending.filter(x=>x.id!==row.id),completed:recent(state.completed,row)}
            : {...state,pending:recent(state.pending,row)};
        }
      }
    }
    if (event.type==="turn/end" && d.turn===state.turn) {
      const reason=d.reason;
      if (reason.kind==="completed") return {...state,failure:null,request:null};
      const stage=state.request?.stage==="compact" ? "压缩上下文" : "请求模型";
      const why=reason.kind==="aborted" ? (reason.reason?.kind==="user" ? "用户主动停止" : "回合已中断") :
        reason.kind==="interrupted" ? "回合已中断" :
        state.request ? stage+" · HTTP "+state.request.status :
        codexErrorMessage(reason.error?.message ?? reason.error);
      return {...state,failure:why};
    }
    return state;
  },
  wire:{viewSchema:stateSchema.nullable(),view:(state:Recovery)=>state.failure ? state : null,summary:false},
};
