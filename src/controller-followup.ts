import { activityForTodo } from "./project-evidence.js";
import { canResumeInvestigation } from "./todo-tracking.js";
import type { Workbench } from "./workbench.js";
import type { Todo, Message } from "./types.js";
import type { z } from "zod";
import { followupSchema } from "./controller-schema.js";
import { digest } from "./controller-context.js";
import { finishProgression, todoInputKey } from "./controller-progression.js";

export function applyFollowup(w:Workbench,t:Todo,decision:z.infer<typeof followupSchema>|undefined,evidence:Message[]) {
  if(!decision || t.autoAdvance===false || ["done","dismissed","closed"].includes(t.state))return;
  const messages=decision.messageIds.map(id=>evidence.find(m=>m.id===id));
  if(messages.some(m=>!m || m.chatId!==t.chatId || ![t.senderId,w.s.account?.username].includes(m.senderId)))throw new Error("后续推进缺少原事项参与者证据");
  const activity = activityForTodo(w.s,t);
  const available = activity ? Object.entries(activity.sources).flatMap(([source, rows]) =>
    activity.unavailable.some(s => s === source) ? [] : rows) : [];
  const cited = (decision.projectEvidenceIds ?? []).map(id => available.find(row => row.id === id));
  if (cited.some(row => !row)) throw new Error("项目记录已变化或来源当前不可用");
  const previous = t.projectFindings?.projectId === t.projectId ? t.projectFindings?.evidence ?? [] : [];
  const newRows = cited.flatMap(row => row && !previous.some(old => old.id === row.id) ? [row] : []);
  const run = w.s.runs.find(r => r.id === t.runId);
  const projectUpdate = newRows.length > 0 && t.state !== "running" && !run?.delivery &&
    (!run || run.progression?.phase === "investigate" && ["done", "failed"].includes(run.state));
  if (projectUpdate && t.projectId) t.projectFindings = { projectId: t.projectId, evidence: [...previous,...newRows].slice(-32) };
  const fresh=messages.some(m=>!t.messageIds.includes(m!.id));
  if(fresh || projectUpdate && decision.kind === "investigate") {
    for(const m of messages)if(!w.s.messages.some(old=>old.id===m!.id))w.s.messages.push(m!);
    t.messageIds=[...new Set([...t.messageIds,...decision.messageIds])];
    if(decision.detail)t.detail=decision.detail;
    if(decision.questions){t.questions=decision.questions;t.needsClarification=!!decision.questions.length;t.sourceQuestions=[];t.questionItems=t.questionItems?.filter(q=>decision.questions!.includes(q.text));}
    if(t.progression)t.progression.evidencePending=true;
  }
  if(t.state==="running")return;
  if(decision.kind==="investigate" && (fresh || projectUpdate) && (t.state === "failed" ? canResumeInvestigation(t,w.s.runs) : !run?.delivery && (!t.progression?.errorKind || t.progression.errorKind==="report"))) {
    t.state="pending";
    if(t.progression){t.progression.phase="review";t.progression.errorKind=undefined;delete t.progression.waitKey;t.progression.inputKey="";t.progression.nextStep="已吸收补充，继续核对剩余问题";}
  }
  if (t.state === "failed") return;
  // Execution remains bound to the same requested action; a review cannot widen it.
  if(decision.kind==="execute" && t.progression?.phase==="ready" && !t.needsClarification && t.acceptance?.length)t.state="pending";
  if(decision.kind==="wait" && t.progression){t.progression.phase="waiting";t.progression.waitKey=todoInputKey(t);t.progression.nextStep="等待新的有效证据，不重复调查";}
  if(decision.kind==="clarify" && t.progression && decision.questions?.length){t.questions=decision.questions;t.needsClarification=true;t.progression.phase="waiting";}
}

export async function repairProgressionReport(w:Workbench,t:Todo,signal:AbortSignal) {
  const run=w.s.runs.find(r=>r.id===t.runId);
  if (run?.state === "done" && run.progression?.phase === "investigate" && t.state === "failed" &&
      t.progression?.nextStep === "仍有未解决的问题" && !t.progression.evidencePending) {
    finishProgression(w,run);
    await w.store.save();
    if (t.progression.phase !== "review") return;
  }
  if(!run || run.state!=="done" || !run.progression || run.reportRepair || t.progression?.phase!=="review" || t.progression.evidencePending ||
    t.progression.errorKind && t.progression.errorKind!=="report" || !w.host.repairReport) return;
  const original=run.result??"", version=digest(t), owner=w.s.account?.username;
  run.reportRepair={state:"attempted"};await w.store.save();
  try {
    const target=w.s.projects.find(p=>p.id===run.projectId);if(!target)throw new Error("原项目不存在");
    const result=await w.host.repairReport(target.assistant,original,t.progression.nextStep??"报告格式无效",AbortSignal.any([signal,AbortSignal.timeout(180000)]));
    signal.throwIfAborted();
    await w.serial(async()=>{
      if(w.s.account?.username!==owner || w.s.paused || digest(t)!==version || t.runId!==run.id)throw new Error("报告修复期间事项已变化");
      // A formatting repair cannot promote status or replace evidence/checks of readable reports.
      const parse=(text:string)=>JSON.parse(text.slice(text.lastIndexOf("AMR_RESULT\n")+11).trim());
      let before:any;try{before=parse(original);}catch{}
      const after=parse(result);
      if(!before || before.status!==after.status || digest(before.evidence)!==digest(after.evidence) || digest(before.checks)!==digest(after.checks) || digest(before.questions)!==digest(after.questions))
        throw new Error("修复无法证明保留原报告结论，需要核对");
      run.reportRepair={state:"done",result};
      finishProgression(w,run);
      await w.store.save();
    });
  } catch(e){run.reportRepair={state:"failed",error:e instanceof Error?e.message:"报告修复失败"};await w.store.save();}
}
