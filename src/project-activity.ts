import type { State, Todo } from "./types.js";
import { noticePending } from "./todo-tracking.js";
import type { TrackedRequest } from "./pull-request-tracking.js";

export const EVIDENCE_READ_VERSION='decision-evidence-v7';

export interface DevelopMerge {
  url: string;
  sourceBranch: string;
  targetBranch: "develop";
  commit: string;
  targetHead: string;
  mergedAt: string;
}

export interface MergeDiff {
  id: string;
  projectId: string;
  candidateId: string;
  revision: string;
  excerpt: string;
  developMerge?: DevelopMerge;
}

export interface ProjectEvidence {
  id: string;
  summary: string;
  mergeCommit?: string;
  merge?: {sourceBranch: string; targetBranch: string; mergedAt: string};
  deployment?: { environment: string; revision: string; status: string; at: string; tier?: string };
  document?: { path: string; commit: string; excerpt: true; role?: "policy" | "report" };
}

export type ActivitySource = "local" | "remote" | "deployments" | "records" | "remoteRecords" | "pullRequests" | "mergeCandidates";

export interface ProjectActivity {
  requests?: Record<string, TrackedRequest>;
  checkedRequestIds?: string[];
  absentRequestIds?: string[];
  checkedAt: number;
  sources: Partial<Record<ActivitySource, ProjectEvidence[]>>;
  unavailable: ActivitySource[];
  version?: string;
}

// Failed sources keep their last observation for display. Only available rows can support a decision.
export function availableEvidence(activity: ProjectActivity | undefined, source?: ActivitySource): ProjectEvidence[] {
  if (!activity) return [];
  const sources = source ? [source] : Object.keys(activity.sources) as ActivitySource[];
  return sources.flatMap(key => activity.unavailable.includes(key) ? [] : activity.sources[key] ?? []);
}

export function currentMergeDiff(activity: ProjectActivity | undefined, diff: MergeDiff) {
  return availableEvidence(activity, "mergeCandidates").some(row =>
    row.id === diff.candidateId && row.mergeCommit === diff.revision);
}

export function fullRevision(value: unknown): value is string {
  return typeof value === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(value);
}

type Deployment = NonNullable<ProjectEvidence["deployment"]>;
type Receipt = ProjectEvidence & { deployment: Deployment };

// Keep tied observations so a simultaneous failure or a different deployed revision remains visible.
export function latestDeployments(rows: ProjectEvidence[]) {
  const times = new Map<string, number>();
  for (const { deployment } of rows) {
    if (!deployment?.environment) continue;
    const time = Date.parse(deployment.at);
    if (Number.isFinite(time)) times.set(deployment.environment, Math.max(times.get(deployment.environment) ?? -Infinity, time));
  }
  const latest = rows.filter((row): row is Receipt => !!row.deployment &&
    Date.parse(row.deployment.at) === times.get(row.deployment.environment));
  const successful = (status: string) => status === "success" || status === "passed";
  return latest.map(evidence => {
    const { environment, revision } = evidence.deployment;
    const succeeded = fullRevision(revision) && latest.every(({ deployment }) =>
      deployment.environment !== environment || deployment.revision === revision && successful(deployment.status));
    return { evidence, succeeded };
  });
}

export function observesProjectActivity(s: State, todo: Todo) {
  if (!todo.controllerId || todo.state === "closed" || todo.state === "dismissed") return false;
  return todo.state !== "done" || !!todo.pullRequest || todo.progression?.phase === "verified" || noticePending(s, todo);
}

export function activityForTodo(s: State, todo: Todo) {
  if (observesProjectActivity(s, todo)) return s.projects.find(project => project.id === todo.projectId && !project.controller)?.activity;
}

// A tracked investigation may have a commit and a deployment before anyone creates an MR.
export function recordInvestigationEvidence(t: Todo, activity: ProjectActivity) {
  if (t.state !== "tracking" || t.pullRequest || !t.projectId) return;
  const rows = (source: ActivitySource) => availableEvidence(activity, source);
  const previous = t.projectFindings?.projectId === t.projectId ? t.projectFindings.evidence : [];
  const commits = [...rows("local"), ...rows("remote")].filter(row => row.summary.split(/[^a-zA-Z0-9_-]+/).includes(t.id));
  const revisions = new Set([...previous, ...commits].flatMap(row => {
    const separator = row.id.indexOf(":");
    const source = row.id.slice(0, separator), revision = row.id.slice(separator + 1);
    return (source === "local" || source === "origin") && fullRevision(revision) ? [revision] : [];
  }));
  const receipts = [...rows("records"), ...rows("remoteRecords"), ...rows("deployments")].filter(row => row.deployment && revisions.has(row.deployment.revision));
  const additions = [...commits,...receipts].filter(row => !previous.some(existing => existing.id === row.id));
  if (additions.length) t.projectFindings = {projectId:t.projectId,evidence:[...previous,...additions].slice(-32)};
}
