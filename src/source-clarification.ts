import { createHash } from "node:crypto";
import type { Workbench } from "./workbench.js";
import type { Todo, Run, Reply } from "./types.js";
import { todoInputKey } from "./controller-progression.js";

export function queueSourceClarification(w: Workbench, t: Todo, run: Run) {
  const questions = [...new Set(t.sourceQuestions ?? [])];
  if (t.progression?.phase !== "waiting" || !questions.length || !w.s.account) return;
  const source = w.s.messages.find(m => (t.requestMessageIds ?? t.messageIds).includes(m.id) && m.chatId === t.chatId && m.senderId === t.senderId && !m.own);
  const chat = w.s.chats.find(c => c.id === t.chatId);
  if (!source || !chat || !["group", "direct"].includes(chat.kind) || t.senderId === w.s.account.username) return;
  // Refresh unsent drafts after new evidence; never retry attempted questions, including uncertain delivery.
  const id = "clarify:" + createHash("sha256").update(JSON.stringify([t.id, t.chatId, t.senderId,
    questions.map(q => q.replace(/\s+/g, "").replace(/[？?。.!！]+$/u, "")).sort()])).digest("hex");
  const old = w.s.replies.find(r => r.id === id);
  if (old && old.state !== "draft") return;
  const reply: Reply = {id, runId:run.id, chatId:t.chatId, at:[t.senderId], state:"draft",
    text:`[amr-test-work · 澄清 ${t.id.slice(0,8)}]\n关于“${source.text.slice(0,180) || "您提供的事项"}”，已完成初步调查，为继续处理，请帮忙确认：\n${questions.map((q,i)=>`${i+1}. ${q}`).join("\n")}\n直接回复本会话即可，我会结合回答继续跟进。`,
    clarification:{todoId:t.id,owner:w.s.account.username,contentKey:todoInputKey(t),questions}};
  if (old) Object.assign(old, reply);
  else w.s.replies.push(reply);
}

export async function currentSourceClarification(w: Workbench, r: Reply) {
  const info = r.clarification;
  if (!info || w.s.paused || !w.s.account || w.s.account.username !== info.owner) return false;
  let opened;
  try { opened = await w.localProjects(); }
  catch { return false; }
  const c = w.controller.project;
  const t = w.s.todos.find(t => t.id === info.todoId);
  const run = w.s.runs.find(run => run.id === r.runId);
  const target = w.s.projects.find(p => p.id === t?.projectId && !p.controller)?.target;
  return Boolean(!w.s.paused && w.s.account?.username === info.owner &&
    target?.kind === "local" && opened.some(p => p.id === target.workspaceId && p.path === target.path) &&
    c?.controller?.enabled && c.controller.autoProgress !== "off" && t?.autoAdvance === true &&
    t.followupAction === t.action && t.controllerId === c.id && t.state === "pending" && t.progression?.phase === "waiting" &&
    t.runId === r.runId && run?.state === "done" && run.progression &&
    w.s.projects.some(p => p.id === t.projectId && !p.controller) && !w.isTodoBlocked(t) &&
    t.chatId === r.chatId && r.at.length === 1 && r.at[0] === t.senderId &&
    info.contentKey === todoInputKey(t) && info.questions.every(q => t.questions?.includes(q) && t.sourceQuestions?.includes(q)) &&
    w.s.chats.some(chat => chat.id === r.chatId && ["direct","group"].includes(chat.kind)) &&
    w.s.messages.some(m => (t.requestMessageIds ?? t.messageIds).includes(m.id) && !m.own && m.chatId === r.chatId && m.senderId === t.senderId));
}
