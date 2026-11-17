import type { Reply, State } from "./types.js";
import { evidenceVersion, replySnapshot, type ReplyEvidenceBinding } from "./reply-feedback.js";

// A missing setting (including an older installation) always requires manual sending.
export function controllerAutoReplyEnabled(s: State) {
  return s.projects.find(p => p.controller)?.controller?.autoReplyEnabled === true;
}

export function controllerOwnsReply(s: State, r: Reply) {
  const controller = s.projects.find(p => p.controller);
  if (!controller) return false;
  return r.automatic?.controllerId === controller.id || r.recommendation?.controllerId === controller.id ||
    s.todos.some(t => t.controllerId === controller.id && (t.id === r.clarification?.todoId ||
      t.chatId === r.chatId && s.runs.some(run => run.id === r.runId && run.todoIds.includes(t.id))));
}

// Keep the original verification versions when holding an already prepared answer.
// Re-enabling automatic replies never promotes a recommendation back to an automatic reply.
export function recommendControllerReply(s: State, r: Reply) {
  if (r.state !== "draft" || r.recommendation || r.clarification || !controllerOwnsReply(s,r)) return false;
  const reason = "主动答复已关闭，请确认后发送";
  if (r.automatic) {
    r.recommendation = {...r.automatic, reason};
    delete r.automatic;
    return true;
  }
  const controller = s.projects.find(p => p.controller)!;
  const run = s.runs.find(run => run.id === r.runId);
  const todos = s.todos.filter(t => t.controllerId === controller.id && t.chatId === r.chatId && run?.todoIds.includes(t.id));
  const sourceIds = [...new Set(todos.flatMap(t => t.requestMessageIds ?? t.messageIds))]
    .filter(id => s.messages.some(m => m.id === id && m.chatId === r.chatId && !m.own && r.at.includes(m.senderId)));
  if (!s.account || !sourceIds.length) return false;
  const evidence: ReplyEvidenceBinding[] = todos.flatMap(t => {
    const version = evidenceVersion(s,{kind:"todo",id:t.id});
    return version ? [{kind:"todo" as const,id:t.id,version}] : [];
  });
  if (run) {
    const version = evidenceVersion(s,{kind:"run",id:run.id});
    if (version) evidence.push({kind:"run",id:run.id,version});
  }
  r.recommendation = {owner:s.account.username,controllerId:controller.id,sourceIds,
    snapshot:replySnapshot(s,r.chatId),text:r.text,verifiedAt:Date.now(),confidence:1,evidence,reason};
  return true;
}

export function holdControllerReplies(s: State) {
  if (controllerAutoReplyEnabled(s)) return false;
  let changed = false;
  for (const reply of s.replies ?? []) if (recommendControllerReply(s,reply)) changed = true;
  return changed;
}
