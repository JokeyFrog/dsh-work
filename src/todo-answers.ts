import type { Todo, State } from "./types.js";
import { canResumeInvestigation } from "./todo-tracking.js";

export function recordTodoAnswer(todo: Todo, id: string, text: string, at: number) {
  (todo.answers ??= []).push({ id, text, at, questions: [...(todo.questions ?? [])] });
  // Recheck the user's actual answer against the questions. The worker still decides which ones are resolved.
  if (todo.progression) {
    todo.progression.evidencePending = true;
    todo.progression.phase = "review";
    todo.progression.nextStep = "已收到补充，等待主控结合项目资料继续调查";
    delete todo.progression.waitKey;
    if(todo.state!=="failed")delete todo.progression.errorKind;
  }
  todo.sourceQuestions = [];
}

// The old form queued a free-text controller message before it knew whether the model would consume it.
export function recoverTodoAnswers(s: State) {
  const controller = s.projects.find(p => p.controller);
  if (!controller || !s.account) return;
  for (const m of s.messages) {
    if (m.chatId !== "bot:" + controller.id || m.senderId !== s.account.username || !m.text.startsWith("补充待办 ")) continue;
    const match = /^补充待办 ([^\s]+)（[^\n]*）的回答：\n([\s\S]+)$/.exec(m.text);
    if (!match) continue;
    const todo = s.todos.find(t => t.id === match[1] && t.controllerId === controller.id);
    if (!todo || todo.messageIds.includes(m.id) || todo.answers?.some(a => a.id === m.id) ||
        (todo.state !== "pending" && !canResumeInvestigation(todo,s.runs))) continue;
    if (s.runs.some(r => r.todoIds.includes(todo.id) && (["running","queued","unknown"].includes(r.state) || r.id === todo.runId && r.delivery))) continue;
    recordTodoAnswer(todo,m.id,match[2]!.trim(),m.time);
    todo.state = "pending";
    if (!s.triaged.includes(m.id)) s.triaged.push(m.id);
  }
}
