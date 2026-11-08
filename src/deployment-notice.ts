import type { Message, Reply, State, Todo } from "./types.js";
import type { ProjectActivity } from "./project-evidence.js";

type Quote = {messageId: string; quote: string};

export function noticeStatus(todo: Todo, replies: Reply[]) {
  const notice = todo.deploymentNotice;
  if (!notice) return;
  if (notice.withdrawn) return "withdrawn";
  if (notice.manualReceipt) return "manual";
  return replies.find(r => r.id === notice.replyId)?.state ?? "waiting";
}

export function noticePending(state: State, todo: Todo) {
  const status = noticeStatus(todo,state.replies);
  return status === "waiting" || status === "draft" || status === "sending" || status === "unknown";
}

export function reviewedNotice(existing: Todo["deploymentNotice"], request: Quote | undefined, receipt: Quote | undefined,
  history: Message[], chatId: string, senderId: string, owner: string, withdrawal?: Quote): Todo["deploymentNotice"] {
  const find = (q: Quote) => history.find(m => m.id === q.messageId && m.chatId === chatId && m.text.includes(q.quote));
  if (request) {
    const m = find(request);
    if (!m || m.own || m.senderId !== senderId) throw Error("上线通知必须引用原发起人在原会话的请求原文");
  }
  // Keep one stable delivery identity for repeated requests about the same todo.
  const notice = existing ?? request;
  if (withdrawal) {
    const message = find(withdrawal), source = history.find(m => m.id === notice?.messageId && m.chatId === chatId);
    if (receipt || !notice || !source || !message || message.own || message.senderId !== senderId || message.seq <= source.seq)
      throw Error("取消上线通知须引用请求后原发起人的撤回原文");
    return {...notice, withdrawn:withdrawal};
  }
  if (!receipt) return notice;
  const delivered = find(receipt), source = history.find(m => m.id === notice?.messageId && m.chatId === chatId);
  if (!notice || !delivered?.own || delivered.senderId !== owner || !source || delivered.seq <= source.seq)
    throw Error("人工通知必须引用请求后本人在原会话的通知原文");
  return {...notice, manualReceipt:receipt};
}

export function noticeDeployment(activity: ProjectActivity | undefined, todo: Todo, id: string) {
  if (!activity) return;
  const rows = Object.entries(activity.sources).flatMap(([source, rows]) =>
    activity.unavailable.some(s => s === source) ? [] : rows);
  const evidence = rows.find(row => row.id === id);
  // A repository report carries prose for independent review, a structured receipt carries version and status.
  if (evidence?.document?.role === "report") return evidence;
  const d = evidence?.deployment;
  if (!d || !d.environment || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(d.revision) ||
      !["success", "passed"].includes(d.status) || !Number.isFinite(Date.parse(d.at))) return;
  if (todo.pullRequest) {
    const tracked = activity.requests?.[todo.id];
    if (activity.unavailable.includes("pullRequests") || tracked?.state !== "merged" || tracked.url !== todo.pullRequest.url ||
        tracked.incompleteDeployments || !tracked.deployments.some(row => row.id === id)) return;
  }
  if (rows.some(({deployment: other}) => other?.environment === d.environment &&
      (Date.parse(other.at) > Date.parse(d.at) || Date.parse(other.at) === Date.parse(d.at) &&
      (other.revision !== d.revision || !["success", "passed"].includes(other.status))))) return;
  return evidence;
}
