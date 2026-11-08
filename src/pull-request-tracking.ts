import { currentApproval, verifiedMerge } from "./merge-state.js";
import type { Todo } from "./types.js";
import type { ProjectEvidence } from "./project-evidence.js";

export interface TrackedRequest {
  url: string;
  branch: string;
  targetBranch: string;
  commit: string;
  state: "open" | "closed" | "merged";
  mergeCommit?: string;
  mergeError?: string;
  mergedAt?: string;
  productionReceipt?: string;
  incompleteDeployments?: boolean;
  deployments: ProjectEvidence[];
}
type Api = (endpoint: string) => Promise<any>;
const sha = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{40,64}$/i.test(value);

export async function recentRequests(github: boolean, api: Api): Promise<any[]> {
  const path = github ? "/pulls?state=all&sort=updated&direction=desc" : "/merge_requests?scope=all&state=all&order_by=updated_at&sort=desc";
  const rows = await api(path + "&per_page=50");
  if (!Array.isArray(rows)) throw Error("无法读取项目合并请求");
  return rows;
}

// Candidates are read-only investigation leads. They never populate Todo.pullRequest.
export function mergedGitLabCandidates(repo: {host:string; project:string}, rows: any[]): ProjectEvidence[] {
  const candidates: ProjectEvidence[] = [];
  for (const row of rows) {
    const commit = row?.merge_commit_sha || row?.squash_commit_sha;
    if (row?.state !== "merged" || !sha(commit) || !Number.isSafeInteger(row.iid) || row.iid < 1 ||
        row.web_url !== "https://" + repo.host + "/" + repo.project + "/-/merge_requests/" + row.iid ||
        !Number.isSafeInteger(row.source_project_id) || row.source_project_id !== row.target_project_id ||
        typeof row.source_branch !== "string" || typeof row.target_branch !== "string" ||
        !Number.isFinite(Date.parse(row.merged_at))) continue;
    candidates.push({ id: "gitlab-merge:" + row.web_url, summary: [String(row.title ?? "").slice(0,180),
      row.source_branch.slice(0,160) + " → " + row.target_branch.slice(0,160), "已合入 " + commit, row.merged_at].join(" · "),
      mergeCommit: commit });
    if (candidates.length === 8) break;
  }
  return candidates;
}

// Discover cross-host work only when both the originating repo/branch and full todo ID agree.
export async function readLinkedRequests(repo: {host:string;project:string}, todos: Todo[], deployments: ProjectEvidence[], api: Api, incompleteDeployments = false, observed?: any[]) {
  const github = repo.host === "github.com";
  const root = "https://" + repo.host + "/" + repo.project + (github ? "/pull/" : "/-/merge_requests/");
  const endpoint = github ? "/pulls" : "/merge_requests";
  const recent = observed ?? await recentRequests(github, api);
  const cites = (description: unknown, id: string) => typeof description === "string" && description.split(/[^a-zA-Z0-9_-]+/).includes(id);
  const result: Record<string,TrackedRequest> = {};
  for (const todo of todos) {
    const prior = todo.pullRequest;
    const rows = recent.filter(row => {
      const branch = github ? row.head?.ref : row.source_branch;
      const url = github ? row.html_url : row.web_url;
      return prior ? url === prior.url : typeof branch === "string" && branch.startsWith("codex/work-" + todo.id.slice(0,12) + "-") &&
        cites(github ? row.body : row.description,todo.id);
    });
    if (!github && !prior && !rows.length && (todo.state !== "done" || todo.answers?.length || todo.implementation)) {
      const older = await api(endpoint + "?scope=all&state=all&in=description&search=" + encodeURIComponent(todo.id) + "&per_page=20");
      if (!Array.isArray(older)) throw Error("无法核对事项关联的 MR");
      rows.push(...older.filter(row => row.source_branch?.startsWith("codex/work-" + todo.id.slice(0,12) + "-") &&
        cites(row.description,todo.id)));
    }
    if (!rows.length && prior?.url.startsWith(root)) {
      const id = prior.url.slice(root.length);
      if (/^\d+$/.test(id)) rows.push(await api(endpoint + "/" + id));
    }
    if (rows.length !== 1) continue;
    let row = rows[0];
    const id = github ? row.number : row.iid;
    if (!Number.isSafeInteger(id) || id < 1) continue;
    // GitHub list responses may omit merge details. Read the immutable PR number.
    if (github && row.state === "closed" || !github && row.state === "merged" && !row.merge_commit_sha && !row.squash_commit_sha) row = await api(endpoint + "/" + id);
    const url = github ? row.html_url : row.web_url, branch = github ? row.head?.ref : row.source_branch;
    const base = github ? row.base?.ref : row.target_branch, commit = github ? row.head?.sha : row.sha;
    const sameRepo = github ? row.head?.repo?.full_name === repo.project && row.base?.repo?.full_name === repo.project :
      row.source_project_id != null && row.source_project_id === row.target_project_id;
    if (!sameRepo || url !== root + id || !sha(commit) || !branch || !base || branch === base ||
        prior && branch !== prior.branch ||
        !prior && (!branch.startsWith("codex/work-" + todo.id.slice(0,12) + "-") || !cites(github ? row.body : row.description,todo.id))) continue;
    const merged = github ? !!row.merged_at : row.state === "merged";
    const state = merged ? "merged" : ["opened","open"].includes(row.state) ? "open" : "closed";
    if (!prior && state === "closed") continue;
    const request: TrackedRequest = {url,branch,targetBranch:base,commit,state,deployments:[]};
    if (!github && state === "open" && typeof row.merge_error === "string" && row.merge_error.trim())
      request.mergeError = row.merge_error.trim().slice(0,300);
    if (merged) {
      request.mergedAt = row.merged_at;
      const merge = row.merge_commit_sha || row.squash_commit_sha;
      if (sha(merge)) {
        request.mergeCommit = merge;
        // Compare the newest observation per environment. An older success cannot certify a rolled-back release.
        const latest = new Map<string, number>();
        for (const {deployment:d} of deployments) {
          if (d?.environment && Number.isFinite(Date.parse(d.at))) latest.set(d.environment,Math.max(latest.get(d.environment) ?? 0,Date.parse(d.at)));
        }
        for (const evidence of deployments) {
          const d = evidence.deployment;
          if (!d || !sha(d.revision) || !request.mergedAt || !(Date.parse(d.at) >= Date.parse(request.mergedAt)) ||
              Date.parse(d.at) !== latest.get(d.environment)) continue;
          let includes = d.revision === merge;
          if (!includes) {
            // The receipt may reference a revision not published to this repository.
            // An unavailable comparison cannot establish that a deployment includes the fix.
            try {
              const ancestry = github ? await api("/compare/" + merge + "..." + d.revision) :
              await api("/repository/merge_base?refs%5B%5D=" + merge + "&refs%5B%5D=" + d.revision);
              includes = github ? ["ahead","identical"].includes(ancestry.status) : ancestry.id === merge;
            } catch { continue; }
          }
          if (includes) {
            request.deployments.push(evidence);
            const production = d.tier === "production" || ["prod","production"].includes(d.environment.toLowerCase());
            const conflicting = deployments.some(other => other.deployment?.environment === d.environment &&
              Date.parse(other.deployment.at) === Date.parse(d.at) && (other.deployment.revision !== d.revision || !["success","passed"].includes(other.deployment.status)));
            if (production && !incompleteDeployments && !conflicting && ["success","passed"].includes(d.status))
              request.productionReceipt = evidence.id;
          }
        }
      }
    }
    if (merged && incompleteDeployments) {
      request.incompleteDeployments = true;
      if (!request.deployments.length && todo.requestTracking?.mergeCommit === request.mergeCommit)
        request.deployments = todo.requestTracking?.deployments ?? [];
    }
    result[todo.id] = request;
  }
  return result;
}

export function applyLinkedRequest(t: Todo, request: TrackedRequest) {
  t.pullRequest = {url:request.url,branch:request.branch,targetBranch:request.targetBranch,commit:request.commit};
  t.requestTracking = request;
  const approval = currentApproval(t);
  if (approval && request.state === "open" && request.mergeError && ["sent","uncertain"].includes(approval.state)) {
    approval.state = "rejected";
    approval.detail = "托管平台报告合入失败：" + request.mergeError;
  }
  t.state = verifiedMerge(t) ? "done" : "tracking";
}
