import { activityForTodo } from "./project-activity.js";
import { createHash } from "node:crypto";
import type { Workbench } from "./workbench.js";
import type { Todo, Run, Reply, WorkerImage } from "./types.js";
import { todoInputKey } from "./controller-progression.js";
import { digest } from "./digest.js";
import { controllerAssistant } from "./controller-models.js";
import { replyVerificationSchema } from "./controller-schema.js";
import { clarificationHistory, clarificationTextIssue, clarificationWaiting, clarificationPolicy, MAX_CLARIFICATION_QUESTIONS } from "./clarification-policy.js";
import { clarificationVoice, plainClarification } from "./clarification-voice.js";
import { currentUnansweredReply, evidenceVersion, replySnapshot } from "./reply-feedback.js";

function currentQuestions(w: Workbench, t: Todo) {
  const normalize=(text:string)=>text.replace(/\s+/g, "").replace(/[？?。.!！]+$/u, "");
  const attempted=w.s.replies.filter(r=>r.clarification?.todoId===t.id && r.chatId===t.chatId && r.state!=="draft");
  return [...new Set(t.sourceQuestions ?? [])].filter(text=>{
    const id=t.questionItems?.find(q=>q.text===text)?.id;
    return !attempted.some(r=>id && r.clarification?.questionIds?.includes(id) || r.clarification?.questions.some(old=>normalize(old)===normalize(text)));
  }).slice(0, MAX_CLARIFICATION_QUESTIONS);
}

export function queueSourceClarification(w: Workbench, t: Todo, run: Run) {
  if (!w.legacyMessages || t.feedbackOnly || clarificationWaiting(w.s, t.chatId, t.senderId)) return;
  const questions = currentQuestions(w,t);
  if (t.progression?.phase !== "waiting" || !questions.length || !w.s.account) return;
  const source = w.s.messages.find(m => (t.requestMessageIds ?? t.messageIds).includes(m.id) && m.chatId === t.chatId && m.senderId === t.senderId && !m.own);
  const chat = w.s.chats.find(c => c.id === t.chatId);
  if (!source || !chat || !["group", "direct"].includes(chat.kind) || t.senderId === w.s.account.username) return;
  // Refresh unsent drafts after new evidence; never retry attempted questions, including uncertain delivery.
  const id = "clarify:" + createHash("sha256").update(JSON.stringify([t.id, t.chatId, t.senderId,
    questions.map(q => t.questionItems?.find(item=>item.text===q)?.id ?? q.replace(/\s+/g, "").replace(/[？?。.!！]+$/u, "")).sort()])).digest("hex");
  const old = w.s.replies.find(r => r.id === id);
  if (old && old.state !== "draft") return;
  const reply: Reply = {id, runId:run.id, chatId:t.chatId, at:[t.senderId], state:"draft",
    text:[...(t.sourceClarification ? [t.sourceClarification.context,t.sourceClarification.purpose] : []),
      ...questions.map(q=>t.questionItems?.find(item=>item.text===q)?.sourceText??q)].map(plainClarification).filter(Boolean).join(" "),
    clarification:{todoId:t.id,owner:w.s.account.username,contentKey:todoInputKey(t),questions,questionIds:t.questionItems?.filter(q=>questions.includes(q.text)).map(q=>q.id)}};
  if (old) {
    if (old.text === reply.text && old.clarification?.contentKey === reply.clarification!.contentKey)
      reply.clarification!.review = old.clarification?.review;
    Object.assign(old, reply);
  }
  else w.s.replies.push(reply);
}

function reviewKey(w: Workbench, r: Reply) {
  const t = w.s.todos.find(t => t.id === r.clarification?.todoId);
  const {review, routingCheckedAt, catalogReview, catalogRetry, ...business} = t ?? {};
  return digest([clarificationPolicy, r.text, r.clarification?.contentKey, business,
    w.s.runs.find(run => run.id === r.runId)?.result,
    w.s.messages.filter(m => m.chatId === r.chatId || t?.messageIds.includes(m.id)),
    clarificationHistory(w.s, r.at[0]!, r.id).map(({review,...record})=>record), clarificationVoice(w,r.chatId)]);
}

export function sourceClarificationReviewed(w: Workbench, r: Reply) {
  return !!r.clarification?.review?.approved && r.clarification.review.key === reviewKey(w, r);
}

export function recommendSourceClarification(w: Workbench, r: Reply) {
  if (r.state !== "draft" || !sourceClarificationReviewed(w,r)) return false;
  if (r.recommendation && currentUnansweredReply(w.s,r)) return false;
  const t = w.s.todos.find(t => t.id === r.clarification!.todoId)!;
  const c = w.controller.project!;
  const version = evidenceVersion(w.s,{kind:"todo",id:t.id});
  r.recommendation = {purpose:"clarification",styleKey:digest(clarificationVoice(w,r.chatId)),todoId:t.id,
    owner:r.clarification!.owner,controllerId:c.id,
    sourceIds:(t.requestMessageIds ?? t.messageIds).filter(id => w.s.messages.some(m => m.id === id && m.chatId === r.chatId && m.senderId === r.at[0] && !m.own)),
    snapshot:replySnapshot(w.s,r.chatId),text:r.text,verifiedAt:Date.now(),confidence:.99,
    evidence:version ? [{kind:"todo",id:t.id,version}] : [],reason:"请确认澄清内容后发送"};
  return true;
}

const reviewing = new WeakMap<Reply, Promise<boolean>>();
export function reviewSourceClarification(w: Workbench, r: Reply): Promise<boolean> {
  const active = reviewing.get(r);
  if (active) return active;
  const task = review().finally(() => reviewing.delete(r));
  reviewing.set(r, task);
  return task;
  async function review() {
    const state=w.s, account=state.account, controllerSignal=w.controllerSignal;
    const owned=()=>w.s===state && w.s.account===account && !controllerSignal.aborted;
    const info = r.clarification!, key = reviewKey(w, r), cached = info.review;
    if (cached?.key === key && (!cached.retryAfter || cached.retryAfter > Date.now())) return cached.approved;
    if (!w.host.verifyReply || !await currentSourceClarification(w, r) || !owned()) return false;
    const t = w.s.todos.find(t => t.id === info.todoId)!;
    const signal = AbortSignal.any([controllerSignal, AbortSignal.timeout(180000)]);
    try {
      const issue = clarificationTextIssue(r.text);
      if (issue) { info.review = {key, approved:false, reason:issue}; await w.store.save(); return false; }
      const context = w.s.messages.filter(m => m.chatId === r.chatId || t.messageIds.includes(m.id));
      const images: WorkerImage[] = [];
      let remaining = 20 * 1024 * 1024;
      for (const m of context.filter(m => t.messageIds.includes(m.id) && m.attachment?.kind === "image")) {
        if (images.length >= 8) throw Error("澄清原图超过核验额度");
        const image = await w.files.preview(info.owner, m.attachment!.key, Math.min(remaining, 10 * 1024 * 1024));
        remaining -= image.bytes.length;
        images.push({...image, name:m.attachment!.name, sourceId:m.id});
      }
      const result = replyVerificationSchema.parse(await w.host.verifyReply(controllerAssistant(w.controller.project!, "replies"), JSON.stringify({
        purpose:"source-clarification", proposal:{purpose:"clarification", text:r.text, messageIds:t.requestMessageIds ?? t.messageIds,
          claims:[{text:t.sourceClarification?.context ?? t.title,sourceIds:t.messageIds}]},
        ...clarificationVoice(w,r.chatId),
        todo:t, context, evidence:w.s.runs.find(run => run.id === r.runId)?.result,
        previousReplies:clarificationHistory(w.s, r.at[0]!, r.id),
      }), images, signal));
      signal.throwIfAborted();
      if (!owned() || reviewKey(w,r) !== key || !await currentSourceClarification(w,r) || !owned()) return false;
      info.review = {key, approved:result.clarificationOnly === true && result.clarificationAppropriate === true &&
        result.confidence >= .99 && result.supported && result.lowRisk && result.recipientClear && !result.alreadyAnswered && !result.waitRequested,
        reason:result.reason};
      await w.store.save();
      return info.review.approved;
    } catch {
      if (!owned() || reviewKey(w,r) !== key) return false;
      info.review = {key, approved:false, reason:"澄清独立复核暂未完成，保留草稿等待核对", retryAfter:Date.now()+5*60000};
      await w.store.save();
      return false;
    }
  }
}

export async function currentSourceClarification(w: Workbench, r: Reply) {
  const info = r.clarification;
  if (!info || w.s.paused || !w.s.account || w.s.account.username !== info.owner) return false;
  let opened;
  try { opened = await w.localProjects(); }
  catch { return false; }
  return sourceClarificationCurrent(w, r, opened);
}

export function sourceClarificationCurrent(w: Workbench, r: Reply, opened: Awaited<ReturnType<Workbench["localProjects"]>>) {
  const info = r.clarification;
  if (!info || !w.s.account) return false;
  if (clarificationWaiting(w.s, r.chatId, r.at[0]!, r.id)) return false;
  const c = w.controller.project;
  const t = w.s.todos.find(t => t.id === info.todoId);
  if (t && r.state === "draft" && JSON.stringify(info.questions) !== JSON.stringify(currentQuestions(w,t))) return false;
  const run = w.s.runs.find(run => run.id === r.runId);
  const activity = t && activityForTodo(w.s,t);
  if (activity?.version && Object.values(activity.sources).some(rows => rows.length) && activity.version !== t?.review?.projectActivityVersion) return false;
  const lastSource = Math.max(0, ...w.s.messages.filter(m => t?.messageIds.includes(m.id) && m.chatId === t.chatId).map(m => m.seq));
  if(t && run && w.s.messages.some(m=>m.chatId===t.chatId && [t.senderId,w.s.account?.username].includes(m.senderId) &&
    m.seq>lastSource && !t.messageIds.includes(m.id) && m.time>(t.review?.checkedAt??0)))return false;
  const target = w.s.projects.find(p => p.id === t?.projectId && !p.controller)?.target;
  return Boolean(!w.s.paused && w.s.account?.username === info.owner &&
    target?.kind === "local" && opened.some(p => p.id === target.workspaceId && p.path === target.path) &&
    c?.controller?.enabled && c.controller.autoProgress !== "off" && t && !t.feedbackOnly && t.autoAdvance !== false &&
    (t.autoAdvance === undefined && (!t.requestAction || t.requestAction===t.action) || t.followupAction === t.action) && t.controllerId === c.id && t.state === "pending" && t.progression?.phase === "waiting" &&
    t.runId === r.runId && run?.state === "done" && run.progression &&
    w.s.projects.some(p => p.id === t.projectId && !p.controller) && !w.isTodoBlocked(t) &&
    t.chatId === r.chatId && r.at.length === 1 && r.at[0] === t.senderId &&
    info.contentKey === todoInputKey(t) && info.questions.every(q => t.questions?.includes(q) && t.sourceQuestions?.includes(q)) &&
    w.s.chats.some(chat => chat.id === r.chatId && ["direct","group"].includes(chat.kind)) &&
    w.s.messages.some(m => (t.requestMessageIds ?? t.messageIds).includes(m.id) && !m.own && m.chatId === r.chatId && m.senderId === t.senderId));
}
