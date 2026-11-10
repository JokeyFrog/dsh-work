import type { Todo, WorkProject } from "./types.js";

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
