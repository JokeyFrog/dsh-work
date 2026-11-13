import { currentApproval, verifiedMerge } from "./merge-state.js";
import type { Todo } from "./types.js";
import { fullRevision, latestDeployments, type ProjectEvidence } from "./project-activity.js";

export interface TrackedRequest {
  url: string;
  branch: string;
  targetBranch: string;
  commit: string;
  changeSummary?: string;
  state: "open" | "closed" | "merged";
  mergeCommit?: string;
  mergeError?: string;
  hasConflicts?: true;
  mergedAt?: string;
  productionReceipt?: string;
  incompleteDeployments?: boolean;
  deployments: ProjectEvidence[];
}
type Api = (endpoint: string) => Promise<any>;
export async function includesRevision(api: Api, github: boolean, merged: string, deployed: string) {
  if (merged === deployed) return true;
  if (github) {
    const comparison = await api("/compare/" + merged + "..." + deployed);
    return comparison.status === "ahead" || comparison.status === "identical";
  }
  const base = await api("/repository/merge_base?refs%5B%5D=" + merged + "&refs%5B%5D=" + deployed);
  return base.id === merged;
}

export async function recentRequests(github: boolean, api: Api): Promise<any[]> {
  const path = github ? "/pulls?state=all&sort=updated&direction=desc" : "/merge_requests?scope=all&state=all&order_by=updated_at&sort=desc";
  const rows = await api(path + "&per_page=50");
  if (!Array.isArray(rows)) throw Error("无法读取项目合并请求");
  return rows;
}

// Candidates are read-only investigation leads. They never populate Todo.pullRequest.
export function mergedGitLabCandidates(repo: {host:string; project:string}, rows: any[], limit = 8): ProjectEvidence[] {
  const candidates: ProjectEvidence[] = [];
  for (const row of rows) {
    const commit = row?.merge_commit_sha || row?.squash_commit_sha;
    if (row?.state !== "merged" || !fullRevision(commit) || !Number.isSafeInteger(row.iid) || row.iid < 1 ||
        row.web_url !== "https://" + repo.host + "/" + repo.project + "/-/merge_requests/" + row.iid ||
        !Number.isSafeInteger(row.source_project_id) || row.source_project_id !== row.target_project_id ||
        typeof row.source_branch !== "string" || typeof row.target_branch !== "string" ||
        !Number.isFinite(Date.parse(row.merged_at))) continue;
    candidates.push({ id: "gitlab-merge:" + row.web_url, summary: [String(row.title ?? "").slice(0,180),
      row.source_branch.slice(0,160) + " → " + row.target_branch.slice(0,160), "已合入 " + commit, row.merged_at].join(" · "),
      mergeCommit: commit, merge:{sourceBranch:row.source_branch,targetBranch:row.target_branch,mergedAt:row.merged_at} });
    if (candidates.length === limit) break;
  }
  return candidates;
}

// Discover cross-host work only when both the originating repo/branch and full todo ID agree.
export async function readLinkedRequests(repo: {host:string;project:string}, todos: Todo[], deployments: ProjectEvidence[], api: Api, incompleteDeployments = false, observed?: any[], absent?: string[]) {
  const github = repo.host === "github.com";
  const root = "https://" + repo.host + "/" + repo.project + (github ? "/pull/" : "/-/merge_requests/");
  const endpoint = github ? "/pulls" : "/merge_requests";
  const recent = observed ?? await recentRequests(github, api);
  const cites = (description: unknown, id: string) => typeof description === "string" && description.split(/[^a-zA-Z0-9_-]+/).includes(id);
  const result: Record<string,TrackedRequest> = {};
  const latest = latestDeployments(deployments);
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
    if (!rows.length && !prior) absent?.push(todo.id);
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
    if (!sameRepo || url !== root + id || !fullRevision(commit) || !branch || !base || branch === base ||
        prior && branch !== prior.branch ||
        !prior && (!branch.startsWith("codex/work-" + todo.id.slice(0,12) + "-") || !cites(github ? row.body : row.description,todo.id))) continue;
    const merged = github ? !!row.merged_at : row.state === "merged";
    const state = merged ? "merged" : ["opened","open"].includes(row.state) ? "open" : "closed";
    if (!prior && state === "closed") continue;
    const request: TrackedRequest = {url,branch,targetBranch:base,commit,state,deployments:[]};
    if (state === "open" && (github ? row.mergeable === false :
        row.has_conflicts === true || row.detailed_merge_status === "conflict")) request.hasConflicts = true;
    const description = github ? row.body : row.description;
    const summary = [row.title, ...(typeof description === "string" ? description.split(/\r?\n/) : [])]
      .filter((line): line is string => typeof line === "string" && !!line.trim())
      .map(line => line.replace(/^\s*(?:#{1,6}\s+|[-*]\s+)/, "").trim())
      .slice(0, 5).join("\n").slice(0, 700);
    if (summary) request.changeSummary = summary;
    if (!github && state === "open" && typeof row.merge_error === "string" && row.merge_error.trim())
      request.mergeError = row.merge_error.trim().slice(0,300);
    if (merged) {
      request.mergedAt = row.merged_at;
      const merge = row.merge_commit_sha || row.squash_commit_sha;
      if (fullRevision(merge)) {
        request.mergeCommit = merge;
        for (const { evidence, succeeded } of latest) {
          const d = evidence.deployment;
          if (!fullRevision(d.revision) || !request.mergedAt || !(Date.parse(d.at) >= Date.parse(request.mergedAt))) continue;
          try {
            if (!await includesRevision(api, github, merge, d.revision)) continue;
          } catch {
            // Deployments may reference unpublished revisions. Skip unverified relationships.
            continue;
          }
          request.deployments.push(evidence);
          const production = d.tier === "production" || ["prod","production"].includes(d.environment.toLowerCase());
          if (production && !incompleteDeployments && succeeded) request.productionReceipt = evidence.id;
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
