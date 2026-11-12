import { activityForTodo } from "./project-activity.js";
import { createHash } from "node:crypto";
import type { Workbench } from "./workbench.js";
import type { Todo, Run, Reply } from "./types.js";
import { todoInputKey } from "./controller-progression.js";

export function queueSourceClarification(w: Workbench, t: Todo, run: Run) {
  if (t.feedbackOnly) return;
  const normalize=(text:string)=>text.replace(/\s+/g, "").replace(/[？?。.!！]+$/u, "");
  const attempted=w.s.replies.filter(r=>r.clarification?.todoId===t.id && r.chatId===t.chatId && r.state!=="draft");
  const questions = [...new Set(t.sourceQuestions ?? [])].filter(text=>{
    const id=t.questionItems?.find(q=>q.text===text)?.id;
    return !attempted.some(r=>id && r.clarification?.questionIds?.includes(id) || r.clarification?.questions.some(old=>normalize(old)===normalize(text)));
  });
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
    text:`【工作台助理】\n[amr-test-work · 澄清 ${t.id.slice(0,8)}]\n关于“${source.text.slice(0,180) || "您提供的事项"}”：\n${questions.map((q,i)=>{const text=t.questionItems?.find(item=>item.text===q)?.sourceText??q;return questions.length===1?text:`${i+1}. ${text}`;}).join("\n")}`,
    clarification:{todoId:t.id,owner:w.s.account.username,contentKey:todoInputKey(t),questions,questionIds:t.questionItems?.filter(q=>questions.includes(q.text)).map(q=>q.id)}};
  if (old) Object.assign(old, reply);
  else w.s.replies.push(reply);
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
  const c = w.controller.project;
  const t = w.s.todos.find(t => t.id === info.todoId);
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
