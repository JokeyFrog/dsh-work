import type { DeploymentNotice, Message, MessageQuote, Todo, WorkProject, Reply } from "./types.js";
import { availableEvidence, latestDeployments, type MergeDiff, type ProjectActivity } from "./project-activity.js";
import { mergeIncludedInDeployment } from "./project-evidence.js";

interface NoticeReview {
  deploymentNotice?: MessageQuote;
  deploymentAlreadyNotified?: MessageQuote;
  deploymentNoticeWithdrawn?: MessageQuote;
}

export function reviewedNotice(todo: Pick<Todo, "deploymentNotice" | "chatId" | "senderId">, review: NoticeReview,
  history: Message[], owner: string, replies: Pick<Reply,"id"|"state">[] = []): DeploymentNotice | undefined {
  const { deploymentNotice: request, deploymentAlreadyNotified: receipt, deploymentNoticeWithdrawn: withdrawal } = review;
  const findQuote = (q: MessageQuote) => history.find(m =>
    m.id === q.messageId && m.chatId === todo.chatId && m.text.includes(q.quote));

  if (request) {
    const message = findQuote(request);
    if (!message || message.own || message.senderId !== todo.senderId) throw Error("上线通知必须引用原发起人在原会话的请求原文");
  }
  let notice: DeploymentNotice | undefined = todo.deploymentNotice ?? request;
  if (request && notice && request.messageId !== notice.messageId) {
    const fulfilled = notice.manualReceipt || notice.withdrawn || replies.some(r=>r.id===notice!.replyId && r.state==="sent");
    const previous = history.find(m=>m.id===(notice!.manualReceipt ?? notice!.withdrawn ?? notice!).messageId);
    const incoming = findQuote(request)!;
    if (fulfilled && !previous) throw Error("新阶段通知需读取原请求或已履行回执以核对先后");
    if (fulfilled && incoming.seq > previous!.seq) notice=request;
  }
  if (!withdrawal && !receipt) return notice;

  const source = history.find(m => m.id === notice?.messageId && m.chatId === todo.chatId);
  if (withdrawal) {
    const message = findQuote(withdrawal);
    if (receipt || !notice || !source || !message || message.own || message.senderId !== todo.senderId || message.seq <= source.seq)
      throw Error("取消上线通知须引用请求后原发起人的撤回原文");
    return { ...notice, withdrawn: withdrawal };
  }
  const delivered = findQuote(receipt!);
  if (!notice || !delivered?.own || delivered.senderId !== owner || !source || delivered.seq <= source.seq)
    throw Error("人工通知必须引用请求后本人在原会话的通知原文");
  return { ...notice, manualReceipt: receipt };
}

export function applyReviewedNotice(todo: Todo, notice: DeploymentNotice) {
  const previous=todo.deploymentNotice;
  if (previous && previous.messageId!==notice.messageId) {
    const history=todo.deploymentNoticeHistory ??= [];
    if (!history.some(row=>row.messageId===previous.messageId)) history.push(structuredClone(previous));
  }
  todo.deploymentNotice=notice;
}

export function noticeDeployment(activity: ProjectActivity | undefined, todo: Todo, id: string) {
  if (!activity) return;
  const rows = availableEvidence(activity);
  const report = rows.find(row => row.id === id && row.document?.role === "report");
  if (report) return report;

  const receipt = latestDeployments(rows).find(row => row.evidence.id === id);
  if (!receipt?.succeeded) return;
  if (todo.pullRequest) {
    const tracked = activity.requests?.[todo.id];
    if (activity.unavailable.includes("pullRequests") || tracked?.state !== "merged" || tracked.url !== todo.pullRequest.url ||
        tracked.incompleteDeployments || !tracked.deployments.some(row => row.id === id)) return;
  }
  return receipt.evidence;
}

interface NoticeEvidence {
  id: string;
  activity?: ProjectActivity;
  claimIds: string[];
  mergeDiffs?: MergeDiff[];
  citesCompletedRun: boolean;
}

// Workbench MRs already have checked deployments. For human merges, prove the relation to the cited revision here.
export async function verifyNoticeDeployment(todo: Todo, project: WorkProject, evidence: NoticeEvidence, signal: AbortSignal) {
  const { id, activity, claimIds, mergeDiffs, citesCompletedRun } = evidence;
  const record = noticeDeployment(activity, todo, id);
  if (!record) throw Error("上线通知缺少当前有效的部署证据");
  const verifiedMerges: string[] = [];
  if (!record.deployment || todo.pullRequest) return verifiedMerges;

  const revision = record.deployment.revision;
  const citedCandidates = new Set(claimIds);
  for (const diff of mergeDiffs ?? []) {
    if (diff.projectId === project.id && claimIds.includes(diff.id)) citedCandidates.add(diff.candidateId);
  }
  for (const candidate of availableEvidence(activity, "mergeCandidates")) {
    if (!citedCandidates.has(candidate.id)) continue;
    if (!await mergeIncludedInDeployment(project, candidate, revision, signal)) throw Error("部署版本未包含引用的合入版本");
    verifiedMerges.push(candidate.mergeCommit!);
  }
  if (!verifiedMerges.length && !citesCompletedRun && !claimIds.includes("origin:" + revision) && !claimIds.includes("local:" + revision))
    throw Error("需引用关联修复的提交、合入差异或已完成的调查");
  return verifiedMerges;
}
