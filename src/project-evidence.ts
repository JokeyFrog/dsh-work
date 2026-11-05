import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { open, readdir, realpath } from "node:fs/promises";
import { delimiter, isAbsolute, join, relative } from "node:path";
import { homedir } from "node:os";
import { readLinkedRequests, type TrackedRequest } from "./pull-request-tracking.js";
import { repository } from "./code-delivery.js";
import type { State, Todo, WorkProject } from "./types.js";
import { digest } from "./controller-context.js";

const exec = promisify(execFile);
export interface ProjectEvidence {
  id: string;
  summary: string;
  deployment?: { environment: string; revision: string; status: string; at: string; tier?: string };
}
type Source = "local" | "remote" | "deployments" | "records" | "pullRequests";
export interface ProjectActivity {
  requests?: Record<string,TrackedRequest>;
  checkedRequestIds?: string[];
  checkedAt: number;
  sources: Partial<Record<Source, ProjectEvidence[]>>;
  unavailable: Source[];
  version?: string;
}
const compact = (v: unknown, max = 180) => typeof v === "string" ? v.replace(/\s+/g, " ").slice(0, max) : "";
const revision = (v: unknown) => typeof v === "string" && /^[0-9a-f]{7,64}$/i.test(v) ? v : "";

export function activityForTodo(s: State, t: Todo) {
  if (!t.controllerId || ["done", "closed", "dismissed"].includes(t.state)) return;
  return s.projects.find(p => p.id === t.projectId && !p.controller)?.activity;
}

// A tracked investigation may have a commit and a deployment before anyone creates an MR.
export function recordInvestigationEvidence(t: Todo, activity: ProjectActivity) {
  if (t.state !== "tracking" || t.pullRequest || !t.projectId) return;
  const rows = (source: Source) => activity.unavailable.includes(source) ? [] : activity.sources[source] ?? [];
  const previous = t.projectFindings?.projectId === t.projectId ? t.projectFindings.evidence : [];
  const commits = [...rows("local"), ...rows("remote")].filter(row => row.summary.split(/[^a-zA-Z0-9_-]+/).includes(t.id));
  const revisions = new Set([...previous,...commits].filter(row => /^(local|origin):[a-f0-9]{40,64}$/i.test(row.id))
    .map(row => row.id.split(":")[1]));
  const receipts = [...rows("records"), ...rows("deployments")].filter(row => row.deployment && revisions.has(row.deployment.revision));
  const additions = [...commits,...receipts].filter(row => !previous.some(existing => existing.id === row.id));
  if (additions.length) t.projectFindings = {projectId:t.projectId,evidence:[...previous,...additions].slice(-32)};
}

async function readJson(root: string, file: string) {
  const path = await realpath(join(root, file)), rel = relative(root, path);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw Error("记录路径超出项目");
  const handle = await open(path);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 256 * 1024) throw Error("记录大小或类型无效");
    return JSON.parse(await handle.readFile("utf8"));
  } finally { await handle.close(); }
}
async function deploymentRecords(path: string): Promise<ProjectEvidence[]> {
  const root = await realpath(path);
  let contract;
  try { contract = await readJson(root, ".environment-operations.json"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  if (typeof contract.state_root !== "string" || isAbsolute(contract.state_root) || contract.state_root.split("/").includes("..")) throw Error("项目状态目录无效");
  const folder = join(contract.state_root, "deployments");
  let envs;
  try {
    const resolved = await realpath(join(root, folder));
    if (!resolved.startsWith(root + "/")) throw Error("部署目录超出项目");
    envs = await readdir(resolved, { withFileTypes: true });
  } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  const rows: { time: string; row: ProjectEvidence }[] = [];
  for (const env of envs.filter(e => e.isDirectory()).sort((a,b) => a.name.localeCompare(b.name)).slice(0,16)) {
    const releases = await readdir(join(root, folder, env.name), { withFileTypes: true });
    for (const release of releases.filter(e => e.isDirectory()).sort((a,b) => b.name.localeCompare(a.name)).slice(0,12)) {
      const file = join(folder, env.name, release.name, "deployment-record.json");
      let record;
      try { record = await readJson(root, file); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
      if (record.schema_version !== "environment-evidence.v1") continue;
      const summary = [file, compact(record.status ?? record.record_status), revision(record.source_revision), compact(record.deployed_at)].filter(Boolean).join(" · ");
      rows.push({time: compact(record.deployed_at ?? record.created_at), row: {id: "record:" + digest(summary), summary, deployment: {environment:env.name, revision:revision(record.source_revision), status:compact(record.status ?? record.record_status), at:compact(record.deployed_at)}}});
    }
  }
  return rows.sort((a,b) => b.time.localeCompare(a.time) || a.row.id.localeCompare(b.row.id)).slice(0,12).map(v => v.row);
}

export async function readProjectActivity(path: string, previous: ProjectActivity | undefined, signal: AbortSignal, watched: Todo[] = []) {
  const run = async (cmd: string, args: string[]) => (await exec(cmd, args, {
    cwd: path, timeout: 8000, signal, maxBuffer: 1024 * 1024, env: {...process.env, PATH: [process.env.PATH, "/opt/homebrew/bin", "/usr/local/bin", join(homedir(), ".local/bin")].filter(Boolean).join(delimiter), GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1"},
  })).stdout.trim();
  const activity: ProjectActivity = {checkedAt: Date.now(), sources: {...previous?.sources}, requests: previous?.requests, unavailable: []};
  async function read(source: Source, fn: () => Promise<ProjectEvidence[]>) {
    try { activity.sources[source] = await fn(); }
    catch { activity.unavailable.push(source); } // Preserve the last observation, without exposing CLI errors or credentials.
  }
  const remote = async () => {
    let url: string;
    try { url = await run("git", ["remote", "get-url", "origin"]); } catch { return undefined; }
    try { return repository(url); } catch { return undefined; }
  };
  const repo = await remote();
  const github = repo?.host === "github.com";
  const api = async (endpoint: string) => {
    if (!repo) throw Error("缺少 origin");
    const prefix = github ? "repos/" + repo.project : "projects/" + encodeURIComponent(repo.project);
    return JSON.parse(await run(github ? "gh" : "glab", ["api", "--hostname", repo.host, prefix + endpoint]));

  };
  const list = async (endpoint: string): Promise<any[]> => {
    const rows = await api(endpoint);
    if (!Array.isArray(rows)) throw Error("项目记录格式无效");
    return rows;
  };
  await Promise.all([
    read("local", async () => {
      const log = await run("git", ["log", "-16", "--format=%x1e%H%x1f%cs%x1f%s", "--name-only", "HEAD"]);
      return log.split("\x1e").filter(Boolean).flatMap(entry => {
        const [header, ...files] = entry.trim().split("\n"), [sha, date, title] = header!.split("\x1f");
        return revision(sha) ? [{id: "local:" + sha, summary: [date, compact(title), compact(files.filter(Boolean).slice(0,5).join(", "),240)].filter(Boolean).join(" · ")}] : [];
      });
    }),
    read("records", () => deploymentRecords(path)),
    read("remote", async () => (await list((github ? "/commits" : "/repository/commits") + "?per_page=24")).flatMap(c => {
      const sha = revision(c.sha ?? c.id);
      return sha ? [{id: "origin:" + sha, summary: [compact(c.committed_date ?? c.commit?.committer?.date,10), compact(c.title ?? c.commit?.message)].join(" · ")}] : [];
    })),
    read("deployments", async () => {
      const deployments = await list("/deployments?per_page=8" + (github ? "" : "&order_by=updated_at&sort=desc"));
      return Promise.all(deployments.map(async d => {
        const status = github ? (await api("/deployments/" + Number(d.id) + "/statuses?per_page=1"))[0]?.state : d.status;
        const summary = [compact(d.environment?.name ?? d.environment), compact(status) || "无状态回执", revision(d.sha), compact(d.updated_at)].filter(Boolean).join(" · ");
        return {id: "deployment:" + d.id + ":" + digest(summary), summary, deployment:{environment:compact(d.environment?.name ?? d.environment), tier:compact(d.environment?.tier), revision:revision(d.sha),status:compact(status),at:compact(d.updated_at)}};
      }));
    }),
  ]);
  if (watched.length) await read("pullRequests", async () => {
    if (!repo) throw Error("无法读取目标仓库");
    const records = (["deployments","records"] as const).flatMap(source => activity.unavailable.includes(source) ? [] : activity.sources[source] ?? []);
    const requests = await readLinkedRequests(repo,watched,records,api,activity.unavailable.includes("records") || activity.unavailable.includes("deployments"));
    activity.requests = requests;
    activity.checkedRequestIds = watched.map(t => t.id);
    return Object.values(requests).map(r => ({id:r.url, summary:r.branch + " → " + r.targetBranch + " · " + r.state}));
  });
  signal.throwIfAborted();
  activity.unavailable.sort();
  activity.version = digest([activity.sources.local,activity.sources.remote,activity.sources.deployments,activity.sources.records,activity.requests,activity.unavailable]);
  return activity;
}
