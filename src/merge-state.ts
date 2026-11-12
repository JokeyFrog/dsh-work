import type { Todo, WorkProject } from "./types.js";

export function pullRequestName(url?: string) {
  return url?.includes("/-/merge_requests/") ? "MR" : url?.includes("/pull/") ? "PR" : "合并请求";
}

export interface MergeTarget {
  projectId: string;
  url: string;
  branch: string;
  targetBranch: string;
  commit: string;
}

export interface MergeApproval extends MergeTarget {
  id: string;
  owner: string;
  approvedAt: number;
  state: "queued" | "sending" | "sent" | "uncertain" | "rejected";
  attempts?: number;
  retryAt?: number;
  detail?: string;
  sessionId?: string;
  sessionState?: import("./types.js").Run["state"];
  sessionFinishedAt?: number;
}

export interface MergeVerification {
  projectId: string;
  url: string;
  targetBranch: string;
  commit: string;
  startedAt: number;
  state: "queued" | "running" | "failed" | "passed";
  attempts: number;
  retryAt?: number;
  finishedAt?: number;
  checks: { label: string; passed: boolean }[];
  detail?: string;
}

export function sameTarget(a: MergeTarget, b: MergeTarget) {
  return (
    a.projectId === b.projectId &&
    a.url === b.url &&
    a.branch === b.branch &&
    a.targetBranch === b.targetBranch &&
    a.commit === b.commit
  );
}

export function matchesMergeTarget(t: Todo, target: MergeTarget) {
  const mr = t.requestTracking;
  return !!mr && !!t.projectId && sameTarget({ ...mr, projectId: t.projectId }, target);
}

export function currentApproval(t: Todo) {
  const approval = t.mergeApprovals?.at(-1);
  return approval && matchesMergeTarget(t, approval) ? approval : undefined;
}

export function awaitsMergeReview(t: Todo) {
  return t.state === "tracking" && t.requestTracking?.state === "open" && !!t.pullRequest &&
    !t.feedbackOnly && t.autoAdvance !== false && !currentApproval(t) && !activeMergeSession(t);
}

export function activeMergeSession(t: Todo) {
  return t.mergeApprovals?.find(a => a.sessionId && !["done", "failed"].includes(a.sessionState ?? "unknown"));
}

export function canConfirmAgain(t: Todo, project?: WorkProject) {
  const a = currentApproval(t);
  if (activeMergeSession(t)) return false;
  if (!a || a.state === "rejected") return true;
  if (a.state !== "uncertain") return false;
  const activity = project?.activity,
    fresh = activity?.requests?.[t.id];
  return (
    !!project &&
    !!activity &&
    activity.checkedAt > (a.sessionFinishedAt ?? a.approvedAt) &&
    !activity.unavailable.includes("pullRequests") &&
    fresh?.state === "open" &&
    sameTarget({ ...fresh, projectId: project.id }, a)
  );
}

export function currentVerification(t: Todo) {
  const mr = t.requestTracking,
    v = t.mergeVerification;
  return mr?.state === "merged" &&
    !!mr.mergeCommit &&
    v &&
    v.projectId === t.projectId &&
    v.url === mr.url &&
    v.targetBranch === mr.targetBranch &&
    v.commit === mr.mergeCommit
    ? v
    : undefined;
}

export function verifiedMerge(t: Todo) {
  const v = currentVerification(t);
  return v?.state === "passed" && v.checks.length > 0 && v.checks.every((c) => c.passed);
}

// Shared by the row and delivery details so both describe the same observed stage.
export function mergeProgress(t: Todo) {
  if (t.state !== "tracking" && !(t.state === "done" && t.pullRequest)) return;
  const stage = (label: string, reason: string, tone = "blue") => ({ label, reason, tone });
  const session = activeMergeSession(t), verification = currentVerification(t);
  const name = pullRequestName(t.pullRequest?.url);
  if (session) return stage(session.sessionState === "running" ? "合入执行中" : session.sessionState === "queued" ? "合入对话排队中" : "合入进展待核对",
    t.autoAdvance === false ? "已启动的合入对话继续运行，后续跟进已暂停" : session.detail ?? "目标项目正在处理，等待执行与合入回执");
  if (verifiedMerge(t)) return stage("合入验证通过", "已在实际合入版本完成本地验证", "green");
  if (verification?.state === "running") return stage("合入验证中", "正在核对目标分支上的实际合入提交并运行本地检查");
  if (t.autoAdvance === false) return stage("跟进已暂停", "恢复后核对合入和部署记录", "amber");
  if (!t.pullRequest) return stage("跟踪关联修复", "调查已完成，正在核对项目提交、合并请求和部署记录");
  if (t.requestTracking?.state === "closed") return stage(`${name} 已关闭`, "等待更新或重新打开合并请求", "amber");
  if (t.requestTracking?.state === "merged") {
    if (!t.requestTracking.mergeCommit) return stage("待核对合入提交", "等待托管平台返回实际合入的版本", "amber");
    if (verification?.state === "queued" && verification.retryAt)
      return stage("合入验证待重试", verification.detail ?? "稍后重新核对合入版本", "amber");
    if (verification?.state === "failed") return stage("合入验证未通过", verification.detail ?? "查看验证记录后可重试", "amber");
    if (verification?.state === "passed") return stage("合入验证待核对", "验证记录缺少完整的通过检查", "amber");
    return stage("待合入验证", "已取得实际合入提交，等待运行本地检查");
  }
  const approval = currentApproval(t);
  if (approval) {
    if (approval.state === "rejected") return stage("合入受阻", approval.detail ?? `请核对 ${name} 后重试`, "amber");
    if (approval.state === "uncertain") return stage("合入结果待核对", approval.detail ?? "正在读取托管平台状态", "amber");
    return stage(approval.state === "sent" ? "等待合入回执" : approval.state === "sending" ? "启动合入对话中" : "合入排队中",
      approval.detail ?? "已确认合入，等待目标项目处理此提交");
  }
  if (t.requestTracking?.state !== "open") return stage(`${name} 状态待核对`, "正在读取托管平台状态，核实后可审查并确认合入", "amber");
  return stage("待审查", `请查看 ${name} 的改动与本地验证结果，确认后合入 ${t.requestTracking.targetBranch}`);
}
