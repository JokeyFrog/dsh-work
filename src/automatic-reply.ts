import type { Workbench } from "./workbench.js";
import type { Message, Reply, Run, Todo, WorkerImage } from "./types.js";
import { mergeIncludedInDeployment, type MergeDiff, type ProjectActivity } from "./project-evidence.js";
import { automaticReplySchema, replyVerificationSchema } from "./controller-schema.js";
import { digest } from "./controller-context.js";
import { isBotMessage } from "./message-context.js";
import { noticeDeployment } from "./deployment-notice.js";

export const ASSISTANT_LABEL = "【工作台助理】";
export const AUTO_REPLY_THRESHOLD = .99;
export const replySnapshot = (w: Workbench, chatId: string) => digest(w.s.messages.filter(m => m.chatId === chatId).map(m => [m.id,m.text,m.attachment?.key,m.attachment?.reading]));
export interface AutomaticReplySources {
  existingTodos: Todo[];
  workHistory: Run[];
  projectActivities: Record<string, ProjectActivity>;
  mergeDiffs?: MergeDiff[];
  followupTodoId?: string;
  deploymentNotice?: Todo["deploymentNotice"];
}
export type ReplyEvidenceBinding = { kind: "todo" | "run" | "project"; id: string; version: string };
function evidenceVersion(w: Workbench, binding: Pick<ReplyEvidenceBinding,"kind"|"id">): string | undefined {
  if (binding.kind === "todo") {
    const t=w.s.todos.find(t=>t.id===binding.id);
    if (!t || t.autoAdvance===false || ["closed","dismissed"].includes(t.state) || w.isTodoBlocked(t)) return;
    const inputs: unknown[] = [t.projectId,t.controllerId,t.state,t.autoAdvance,t.action,t.messageIds,t.detail,t.acceptance,t.answers,t.progression,t.questions,t.needsClarification,t.questionResolutions];
    if (t.deploymentNotice) inputs.push(t.deploymentNotice);
    return digest(inputs);
  }
  if (binding.kind === "run") {
    const run=w.s.runs.find(r=>r.id===binding.id);
    return run?.state==="done" ? digest(run) : undefined;
  }
  const project=w.s.projects.find(p=>p.id===binding.id && !p.controller && p.profile?.available);
  return project?.activity ? digest([project.target,project.activity.version,project.activity.sources,project.activity.unavailable]) : undefined;
}
export function currentAutomaticReply(w: Workbench, r: Reply) {
  const a=r.automatic, p=w.controller.project;
  return !!a && !w.s.paused && w.s.account?.username===a.owner && p?.id===a.controllerId && p.controller?.enabled && p.controller.autoProgress!=="off" &&
    !w.s.blockedChatIds?.includes(r.chatId) && a.confidence>=AUTO_REPLY_THRESHOLD && r.text===a.text &&
    Date.now()-a.verifiedAt<10*60000 && replySnapshot(w,r.chatId)===a.snapshot &&
    (a.evidence ?? []).every(b=>evidenceVersion(w,b)===b.version) &&
    a.sourceIds.length>0 && r.at.length===1 &&
    a.sourceIds.every(id=>w.s.messages.some(m=>m.id===id && m.chatId===r.chatId && m.senderId===r.at[0] && !m.own && !isBotMessage(w.s,m) &&
      m.time >= (w.s.chatResumedAt?.[r.chatId]??0)));
}

// Called only inside the state transaction after checking the read versions.
export function recordAutomaticReply(w:Workbench, reply:Reply) {
  const automatic=reply.automatic!;
  automatic.snapshot=replySnapshot(w,reply.chatId);
  for (const binding of automatic.evidence ?? []) if (binding.kind==="todo") {
    binding.version=evidenceVersion(w,binding) ?? binding.version;
  }
  const old=w.s.replies.find(r=>r.id===reply.id);
  if (!old) w.s.replies.push(reply);
  else if (old.state==="draft") Object.assign(old,reply);
}

export async function prepareAutomaticReply(w:Workbench, candidate:unknown, messages:Message[], evidence:Message[], signal:AbortSignal, context?:AutomaticReplySources) {
  const proposal=automaticReplySchema.parse(candidate), p=w.controller.project!;
  const sources=proposal.messageIds.map(id=>messages.find(m=>m.id===id));
  if (sources.some(m=>!m || m.own || isBotMessage(w.s,m)) || new Set(sources.map(m=>m!.chatId)).size!==1 || new Set(sources.map(m=>m!.senderId)).size!==1)
    throw new Error("自动答复来源无效");
  const source=sources[0]!, owner=w.s.account!.username;
  const chat=w.s.chats.find(c=>c.id===source.chatId);
  if (!chat || !["direct","group"].includes(chat.kind)) throw new Error("自动答复会话无效");
  const todo=context?.followupTodoId ? context.existingTodos.find(t=>t.id===context.followupTodoId) : undefined;
  if (context?.followupTodoId && (!todo || todo.controllerId!==p.id || todo.chatId!==source.chatId || todo.senderId!==source.senderId ||
      !todo.messageIds.some(id=>evidence.some(m=>m.id===id && m.senderId===source.senderId)))) throw new Error("进展答复必须关联原事项和原发起人");
  const known=new Map<string,unknown>(evidence.filter(m=>m.chatId===source.chatId).map(m=>[m.id,m]));
  const bindings:ReplyEvidenceBinding[]=[];
  const bind=(kind:ReplyEvidenceBinding["kind"],id:string)=>{
    if (bindings.some(b=>b.kind===kind && b.id===id)) return;
    const version=evidenceVersion(w,{kind,id});
    if (!version) throw new Error("答复的项目、事项或执行证据已失效");
    bindings.push({kind,id,version});
  };
  const claimIds=[...new Set(proposal.claims.flatMap(c=>c.sourceIds))];
  for (const t of context?.existingTodos ?? []) {
    if(t.chatId!==source.chatId || t.senderId!==source.senderId || todo && t.id!==todo.id)continue;
    for (const run of context!.workHistory.filter(r=>r.state==="done" && r.todoIds.includes(t.id) && r.projectId===t.projectId && claimIds.includes(r.id))) {
      if(digest(w.s.runs.find(r=>r.id===run.id))!==digest(run))throw new Error("答复的执行证据已变化");
      known.set(run.id,run);bind("run",run.id);bind("todo",t.id);
    }
  }
  for (const [projectId,activity] of Object.entries(context?.projectActivities ?? {})) {
    if (todo && todo.projectId !== projectId) continue;
    for (const diff of context?.mergeDiffs ?? []) {
      if (diff.projectId !== projectId || !claimIds.includes(diff.id)) continue;
      const current = w.s.projects.find(p => p.id === projectId)?.activity;
      if (!current || current.unavailable.includes("mergeCandidates") ||
          !current.sources.mergeCandidates?.some(row => row.id === diff.candidateId && row.mergeCommit === diff.revision))
        throw Error("合入差异来源已变化");
      known.set(diff.id,diff); bind("project",projectId);
    }
    for (const [kind,rows] of Object.entries(activity.sources)) {
      if(activity.unavailable.includes(kind as ProjectActivity["unavailable"][number]))continue;
      for(const row of rows ?? [])if(claimIds.includes(row.id)) {
        const current=w.s.projects.find(p=>p.id===projectId)?.activity;
        if(digest(current && [current.version,current.sources,current.unavailable])!==digest([activity.version,activity.sources,activity.unavailable]))throw new Error("答复的项目证据已变化");
        known.set(row.id,{projectId,...row});bind("project",projectId);
      }
    }
  }
  if (todo) {
    if (!claimIds.some(id=>known.has(id) && !evidence.some(m=>m.id===id))) throw new Error("进展答复缺少已读取的项目或执行证据");
    bind("todo",todo.id);
  }
  const ids=[...new Set([...proposal.messageIds,...claimIds])];
  if (ids.some(id=>!known.has(id))) throw new Error("自动答复引用了未读取的证据");
  let id=todo ? "answer:update:"+digest([owner,todo.id,source.chatId,[...proposal.messageIds].sort(),claimIds.sort().map(id=>[id,known.get(id)])]) :
    "answer:"+digest([owner,source.chatId,[...proposal.messageIds].sort()]);
  const notice = context?.deploymentNotice ?? todo?.deploymentNotice;
  const verifiedMerges: string[] = [];
  if (notice && todo?.projectId && proposal.messageIds.every(id=>id===notice.messageId) && !proposal.deploymentEvidenceId &&
      claimIds.some(id => noticeDeployment(context?.projectActivities[todo.projectId!],todo,id)))
    throw Error("请将上线通知单独关联 deploymentEvidenceId，技术答复引用对应的技术证据");
  if (proposal.deploymentEvidenceId) {
    if (!todo?.projectId || !notice || !proposal.messageIds.includes(notice.messageId) ||
        !claimIds.includes(proposal.deploymentEvidenceId))
      throw Error("上线通知缺少原请求和本事项项目的有效部署证据");
    if (notice.manualReceipt || notice.withdrawn) return {suppressed:true,reason:"该上线通知已履行或已撤回"};
    id = "answer:deployment:" + digest([owner,todo.id,source.chatId,notice.messageId]);
    if (w.s.replies.some(r=>r.id===id && r.state!=="draft")) return {suppressed:true,reason:"该上线通知已有发送记录"};
    const activity = context!.projectActivities[todo.projectId];
    const record = noticeDeployment(activity, todo, proposal.deploymentEvidenceId);
    if (!record) throw Error("上线通知缺少当前有效的部署证据");
    if (record.deployment && !todo.pullRequest) {
      const project = w.s.projects.find(p=>p.id===todo.projectId)!;
      const revision = record.deployment.revision;
      const candidates = activity?.sources.mergeCandidates?.filter(row => claimIds.includes(row.id) ||
        context?.mergeDiffs?.some(diff=>diff.projectId===project.id && diff.candidateId===row.id && claimIds.includes(diff.id))) ?? [];
      for (const candidate of candidates) {
        if (!await mergeIncludedInDeployment(project,candidate,revision,signal))
          throw Error("部署版本未包含引用的合入版本");
        verifiedMerges.push(candidate.mergeCommit!);
      }
      if (!verifiedMerges.length && !bindings.some(b=>b.kind==="run") &&
          !claimIds.some(id=>id === "origin:"+revision || id === "local:"+revision))
        throw Error("需引用关联修复的提交、合入差异或已完成的调查");
    }
  }
  if (w.s.replies.some(r=>r.id===id && r.state!=="draft")) return {suppressed:true, reason:"该问题或同一进展已尝试答复"};
  if (proposal.confidence<AUTO_REPLY_THRESHOLD || !w.host.verifyReply) return {suppressed:false,reason:"答复置信度不足或缺少独立证据复核"};
  if(!todo && sources.some(m=>Date.now()-m!.time>24*3600000))return {suppressed:true,reason:"历史问题不补发自动答复"};
  const snapshot=replySnapshot(w,source.chatId);
  const latest=w.s.messages.filter(m=>m.chatId===source.chatId).sort((a,b)=>a.seq-b.seq).slice(-40);
  const images:WorkerImage[]=[];
  let bytes=20*1024*1024;
  for(const id of ids) {
    const m=evidence.find(m=>m.id===id), a=m?.attachment;
    if(a?.kind!=="image")continue;
    if(a.reading?.state!=="read" || images.length===8) return {suppressed:false,reason:"原图证据不完整"};
    const image=await w.files.preview(owner,a.key,Math.min(bytes,10*1024*1024));
    bytes-=image.bytes.length;images.push({...image,name:a.name,sourceId:id});
  }
  const check=replyVerificationSchema.parse(await w.host.verifyReply(p.assistant,JSON.stringify({proposal,preferences:p.controller?.preferences,context:latest,
    todo,deploymentNotice:notice,verifiedMerges,previousReplies:w.s.replies.filter(r=>r.chatId===source.chatId && r.state!=="draft").slice(-10),evidence:ids.map(id=>known.get(id))}),images,AbortSignal.any([signal,AbortSignal.timeout(180000)])));
  signal.throwIfAborted();
  if(check.alreadyAnswered || check.waitRequested) return {suppressed:true,reason:check.reason};
  if(!check.supported || !check.lowRisk || !check.recipientClear || check.confidence<AUTO_REPLY_THRESHOLD)
    return {suppressed:false,reason:`独立复核置信度 ${check.confidence}，要求 ${AUTO_REPLY_THRESHOLD}；${check.reason}`};
  const text=ASSISTANT_LABEL+"\n"+proposal.text.replace(/^【工作台助理】\s*/,"");
  const reply:Reply={id,runId:id,chatId:source.chatId,at:[source.senderId],text,state:"draft",automatic:{
    owner,controllerId:p.id,sourceIds:proposal.messageIds,snapshot,text,confidence:Math.min(check.confidence,proposal.confidence),verifiedAt:Date.now(),evidence:bindings}};
  if(!currentAutomaticReply(w,reply)) throw new Error("答复复核期间会话、账号或项目证据发生变化，请重新判断");
  return {suppressed:false,reason:check.reason,reply};
}
