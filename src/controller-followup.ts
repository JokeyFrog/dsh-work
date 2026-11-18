import { availableEvidence, activityForTodo } from "./project-activity.js";
import { wikiDocumentEvidence, type MemoryEvidence } from "./controller-memory.js";
import { controllerAuthority } from "./controller-authority.js";
import { canResumeInvestigation, awaitsAssessmentDecision } from "./todo-tracking.js";
import type { Workbench } from "./workbench.js";
import type { Todo, Message } from "./types.js";
import type { z } from "zod";
import { followupSchema } from "./controller-schema.js";
import { digest } from "./controller-context.js";
import { todoEvidenceParticipants } from './message-context.js';
import { finishProgression, readProgressionReport, projectInputKey, todoInputKey } from "./controller-progression.js";

export function currentQuestionTarget(t:Todo,q:{text:string;correctsAt?:number}) {
  return q.correctsAt===undefined ? !!t.questions?.includes(q.text) :
    !!t.questionResolutions?.some(old=>old.text===q.text && old.at===q.correctsAt);
}

export function applyFollowup(w:Workbench,t:Todo,decision:z.infer<typeof followupSchema>|undefined,evidence:Message[], nextStep?:string, reviewSummary?:string, memoryEvidence:MemoryEvidence[] = []) {
  if (!decision || t.autoAdvance === false || ["dismissed","closed","tracking"].includes(t.state)) return;
  if (t.feedbackOnly && decision.kind !== "wait") return;
  if (decision.kind === "implement" || decision.kind === "finish" && awaitsAssessmentDecision(t,w.s.runs)) {
    if (!awaitsAssessmentDecision(t,w.s.runs) || w.s.runs.some(r => r.todoIds.includes(t.id) && ["queued","running","unknown"].includes(r.state)))
      throw Error("实施接续需要当前已验证的原事项评估");
    if (decision.kind === "finish") {
      t.assessmentReviewedRunId=t.runId; t.state="done"; return;
    }
    const answer = t.answers!.find(a => a.id === decision.approvalId && a.questions.length);
    const project = w.s.projects.find(p => p.id === t.projectId && !p.controller && p.target.kind === "local");
    const original = decision.messageIds.some(id => (t.requestMessageIds ?? t.messageIds).includes(id) && evidence.some(m => m.id === id && m.chatId === t.chatId));
    if (!original || !answer || !decision.implementationCriteria?.length || !project || t.needsClarification || t.questions?.length)
      throw Error("实施接续缺少本人的方案确认、当前本地项目或实施验收条件");
    t.implementation={assessmentRunId:t.runId!,assessmentCriteria:[...(t.acceptance ?? [])],approvalId:answer.id};
    t.assessmentReviewedRunId=t.runId;
    t.action="change"; t.followupAction="change"; t.acceptance=decision.implementationCriteria;
    t.confirmedProject={id:project.id,action:"change"};
    t.state="pending";
    t.progression!.phase="ready";
    t.progression!.inputKey=projectInputKey(todoInputKey(t),project);
    delete t.progression!.waitKey;
    t.progression!.nextStep="方案已确认，继续在任务分支实现、测试并提交 MR 供用户审查";
    return;
  }
  if (t.state === "done") return;
  const participants=todoEvidenceParticipants(w.s,t);
  const messages=decision.messageIds.map(id=>evidence.find(m=>m.id===id));
  if(messages.some(m=>!m || m.chatId!==t.chatId || !participants.has(m.senderId)))throw new Error("后续推进缺少原事项参与者证据");
  const activity = activityForTodo(w.s,t);
  const available = availableEvidence(activity);
  const cited = (decision.projectEvidenceIds ?? []).map(id => available.find(row => row.id === id));
  if (cited.some(row => !row)) throw new Error("项目记录已变化或来源当前不可用");
  const previous = t.projectFindings?.projectId === t.projectId ? t.projectFindings?.evidence ?? [] : [];
  const newRows = cited.flatMap(row => row && !previous.some(old => old.id === row.id) ? [row] : []);
  const run = w.s.runs.find(r => r.id === t.runId);
  // A report-only failure may wait on its source. Check the original binding and
  // blockers before a review can change questions or append its proposed evidence.
  if (t.state === "failed" && decision.kind === "wait" && (
    t.progression?.errorKind !== "report" || t.action !== "investigate" ||
    run?.state !== "done" || !run.progression || !t.projectId || run.projectId !== t.projectId ||
    !run.todoIds.includes(t.id) || run.delivery || t.pullRequest || t.questions?.length || t.needsClarification ||
    !decision.messageIds.some(id => t.messageIds.includes(id)) ||
    w.s.runs.some(r => r.todoIds.includes(t.id) && ["queued","running","unknown"].includes(r.state))
  )) return;
  const resolutions=decision.resolvedQuestions ?? [];
  // Waiting adds no new questions. Only individually sourced resolutions remove
  // existing gaps, even when the model emits an empty questions array.
  const questions = decision.kind === 'wait' && !decision.questions?.length
    ? (t.questions ?? []).filter(q=>!resolutions.some(r=>r.text===q)) : decision.questions;
  const known=new Set([...wikiDocumentEvidence(memoryEvidence).map(row=>row.id),controllerAuthority.id,...(t.answers ?? []).map(a=>a.id),...evidence.filter(m=>m.chatId===t.chatId && participants.has(m.senderId)).map(m=>m.id),...available.map(row=>row.id),
    ...w.s.runs.filter(r=>r.todoIds.includes(t.id) && r.projectId===t.projectId && r.state==="done").map(r=>r.id)]);
  if (t.confirmedProject && t.confirmedProject.id === t.projectId) known.add(t.id);
  if (new Set(resolutions.map(q=>q.text)).size!==resolutions.length || resolutions.some(q=>
    !currentQuestionTarget(t,q) || q.sourceIds.some(id=>!known.has(id)))) throw Error("问题消解或问题更正缺少当前问题结论及有效事实或平台授权");
  const newResolutions=resolutions.filter(q=>!t.questionResolutions?.some(old=>old.text===q.text &&
    (q.correctsAt===undefined || old.reason===q.reason) && digest([...old.sourceIds].sort())===digest([...q.sourceIds].sort())));
  // Retain the evidence instead of asking the owner to repeat a fact. Identical
  // resolutions cannot restart the same investigation after a worker repeats it.
  if (resolutions.length && t.state!=="running" && !run?.delivery &&
    !w.s.runs.some(r=>r.todoIds.includes(t.id) && ["queued","running","unknown"].includes(r.state))) {
    const resolved=new Set(resolutions.map(q=>q.text));
    if (questions?.some(q=>resolved.has(q))) throw Error("已消解的问题不能同时保留为阻塞");
    if (questions && t.questions?.some(q=>!questions.includes(q) && !resolved.has(q)))
      throw Error("剩余问题缺少逐项消解依据");
    const updated=newResolutions.map(q=>{
      const older=(t.questionResolutions ?? []).filter(old=>old.text===q.text);
      const previous=older.flatMap(old=>[...(old.previous ?? []),{reason:old.reason,sourceIds:old.sourceIds,at:old.at}]);
      return {text:q.text,reason:q.reason,sourceIds:q.sourceIds,at:Date.now(),...(previous.length?{previous}: {})};
    });
    t.questionResolutions=[...(t.questionResolutions ?? []).filter(old=>!updated.some(q=>q.text===old.text)),...updated].slice(-32);
    if(t.resolutionCheck && resolutions.some(q=>q.text===t.resolutionCheck!.text && q.correctsAt===t.resolutionCheck!.correctsAt && q.sourceIds.includes(t.resolutionCheck!.evidenceId))) t.resolutionCheck=undefined;
    t.questions=(questions ?? t.questions ?? []).filter(q=>!resolved.has(q));
    t.needsClarification=!!t.questions.length;
    t.sourceQuestions=t.sourceQuestions?.filter(q=>!resolved.has(q));
    t.questionItems=t.questionItems?.filter(q=>!resolved.has(q.text));
    if (decision.detail) t.detail=decision.detail;
    if (t.progression && reviewSummary && resolutions.some(q=>q.correctsAt!==undefined))
      t.progression.summary=reviewSummary;
  }
  const resolvedUpdate=newResolutions.length>0 && !t.needsClarification && !run?.delivery && t.state!=="running" &&
    !w.s.runs.some(r=>r.todoIds.includes(t.id) && ["queued","running","unknown"].includes(r.state));
  const projectUpdate = newRows.length > 0 && t.state !== "running" && !run?.delivery &&
    (!run || (run.progression?.phase === "investigate" || canResumeInvestigation(t,w.s.runs)) && ["done", "failed"].includes(run.state));
  if (projectUpdate && t.projectId) t.projectFindings = { projectId: t.projectId, evidence: [...previous,...newRows].slice(-32) };
  const fresh=messages.some(m=>!t.messageIds.includes(m!.id));
  if(fresh || projectUpdate && decision.kind === "investigate" || resolvedUpdate) {
    t.messageIds=[...new Set([...t.messageIds,...decision.messageIds])];
    if(decision.detail)t.detail=decision.detail;
    if(questions){t.questions=questions;t.needsClarification=!!questions.length;t.sourceQuestions=t.sourceQuestions?.filter(q=>questions.includes(q));t.questionItems=t.questionItems?.filter(q=>questions.includes(q.text));}
    if(t.progression)t.progression.evidencePending=true;
  }
  if(t.state==="running")return;
  if(decision.kind==="clarify" && questions?.length){
    t.questions=questions;t.needsClarification=true;
    t.sourceQuestions=t.sourceQuestions?.filter(q=>questions.includes(q));
    t.questionItems=t.questionItems?.filter(q=>questions.includes(q.text));
    if(t.progression && t.state!=="failed")t.progression.phase="waiting";
    return;
  }
  if(decision.kind==="investigate" && (fresh || projectUpdate || resolvedUpdate) && (t.state === "failed" ? canResumeInvestigation(t,w.s.runs) : !run?.delivery && (!t.progression?.errorKind || t.progression.errorKind==="report"))) {
    t.state="pending";
    if(t.progression){t.progression.phase="review";t.progression.errorKind=undefined;delete t.progression.waitKey;t.progression.inputKey="";t.progression.nextStep="已吸收补充，继续核对剩余问题";}
  }
  if (t.state === "failed") {
    if (decision.kind !== "wait") return;
    t.state = "pending";
    delete t.progression!.errorKind;
  }
  // Execution remains bound to the same requested action; a review cannot widen it.
  if(decision.kind==="execute" && t.progression?.phase==="ready" && !t.needsClarification && t.acceptance?.length)t.state="pending";
  if (decision.kind === "wait" && t.progression) {
    t.progression.phase = "waiting";
    t.progression.evidencePending = false;
    t.progression.waitKey = todoInputKey(t);
    t.progression.nextStep = nextStep ?? decision.detail ?? "等待新的有效证据，不重复调查";
  }
}

export async function repairProgressionReport(w:Workbench,t:Todo,signal:AbortSignal) {
  if (t.state !== "failed" || t.pullRequest) return;
  const run=w.s.runs.find(r=>r.id===t.runId);
  // Recover explicit questions locally; transport failure of the one model repair must not hide them.
  if(run?.state==="done" && run.progression && t.state==="failed" && t.progression &&
    (!t.progression.errorKind || t.progression.errorKind==="report") && !t.progression.evidencePending) {
    let report;try{report=readProgressionReport(run.reportRepair?.result ?? run.result ?? "");}catch{}
    if(report?.status==="needs_info" && report.questions.length){
      finishProgression(w,run);await w.store.save();
      if(t.progression.phase!=="review")return true;
    }
  }
  if(!run || run.state!=="done" || !run.progression || run.reportRepair || t.progression?.phase!=="review" || t.progression.evidencePending ||
    t.progression.errorKind && t.progression.errorKind!=="report" || !w.host.repairReport) return;
  const original=run.result??"", version=digest(t), owner=w.s.account?.username;
  // A formatting pass cannot recover facts that the implementation worker never returned.
  if (run.delivery && !original.includes("AMR_RESULT\n")) return;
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
  return true; // The repair attempt itself updates the run evidence.
}
