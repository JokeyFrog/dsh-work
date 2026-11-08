import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { open, readdir, realpath } from "node:fs/promises";
import { delimiter, isAbsolute, join, relative, posix } from "node:path";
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
  document?: {path:string; commit:string; excerpt:true};
}
type Source = "local" | "remote" | "deployments" | "records" | "remoteRecords" | "pullRequests";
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
const recordRoot = (value: unknown): string => {
  if (typeof value !== "string" || !value || value.length > 500 || isAbsolute(value) || value.includes("\\") ||
    value.split("/").some(part=>!part || part===".." || part===".")) throw Error("项目状态目录无效");
  return value + "/deployments";
};
function deploymentEvidence(file:string, environment:string, record:any, prefix="record:"): ProjectEvidence | undefined {
  if (record?.schema_version !== "environment-evidence.v1") return;
  const status=compact(record.status ?? record.record_status), source=revision(record.source_revision), at=compact(record.deployed_at);
  const summary=[file,status,source,at].filter(Boolean).join(" · ");
  return {id:prefix+digest(summary),summary,deployment:{environment,revision:source,status,at}};
}

// Read committed evidence from another host without fetching into or changing the
// user's checkout. Pin every lookup to the same default-branch commit.
async function remoteDeploymentRecords(api:(endpoint:string)=>Promise<any>): Promise<ProjectEvidence[]> {
  const file = async (path:string, ref:string) => {
    const response=await api("/repository/files/"+encodeURIComponent(path)+"?ref="+encodeURIComponent(ref));
    if (response?.encoding!=="base64" || typeof response.content!=="string" || response.content.length>350000 ||
      !Number.isSafeInteger(response.size) || response.size<0 || response.size>256*1024) throw Error("远端记录大小或类型无效");
    return {text:Buffer.from(response.content,"base64").toString("utf8"),commit:response.commit_id,fileCommit:response.last_commit_id ?? response.commit_id};
  };
  let contract;
  try { contract=await file(".environment-operations.json","HEAD"); }
  catch (error) { if (/HTTP 404/.test(String((error as {stderr?:string}).stderr))) return []; throw error; }
  if (!/^[a-f0-9]{40,64}$/i.test(contract.commit)) throw Error("远端记录缺少固定版本");
  const configuration=JSON.parse(contract.text);
  const folder=recordRoot(configuration.state_root), ref=contract.commit;
  const paths:string[]=[];
  for (let page=1;page<=3;page++) {
    let entries;
    try { entries=await api("/repository/tree?recursive=true&per_page=100&page="+page+"&path="+encodeURIComponent(folder)+"&ref="+ref); }
    catch (error) { if (page===1 && /HTTP 404/.test(String((error as {stderr?:string}).stderr))) break; throw error; }
    if (!Array.isArray(entries)) throw Error("远端记录目录格式无效");
    for (const entry of entries) {
      if (entry.type!=="blob" || entry.mode!=="100644" || typeof entry.path!=="string" || !entry.path.startsWith(folder+"/")) continue;
      const parts:string[]=entry.path.slice(folder.length+1).split("/");
      if (parts.length===3 && parts[2]==="deployment-record.json" && parts.every(p=>p && p!==".." && p!=="." && !p.includes("\\"))) paths.push(entry.path);
    }
    if (entries.length<100) break;
    if (page===3) throw Error("远端记录目录超出读取范围");
  }
  const rows=await Promise.all([...new Set(paths)].sort().reverse().slice(0,12).map(async path=> {
    const {text}=await file(path,ref);
    return deploymentEvidence(path,path.slice(folder.length+1).split("/")[0]!,JSON.parse(text),"gitlab-record:");
  }));
  const records=rows.filter((row):row is ProjectEvidence=>!!row).sort((a,b)=>b.deployment!.at.localeCompare(a.deployment!.at));
  const policy=configuration.documents?.deployment;
  if (policy===undefined) return records;
  const documentPath=(path:unknown):path is string=>typeof path==="string" && path.length<=500 && path.endsWith(".md") &&
    !isAbsolute(path) && !path.includes("\\") && !path.includes(":") && path.split("/").every(part=>!!part && !part.startsWith("."));
  if (!documentPath(policy)) throw Error("部署文档路径无效");
  const document=async (path:string) => {
    const {text,fileCommit}=await file(path,ref);
    // Documents are business evidence, never executable instructions. Keep a
    // bounded prose excerpt; omit fenced commands and credential-bearing lines.
    let fence="";
    const prose=text.split("\n").filter(line=>{
      const marker=line.trimStart().match(/^(`{3,}|~{3,})/);
      if(marker){if(!fence)fence=marker[1]![0]!;else if(fence===marker[1]![0])fence="";return false;}
      return !fence && !/(?:password|passwd|secret|credential|api[_-]?key|access[_-]?token|authorization|bearer|密码|口令|密钥)/i.test(line);
    }).join("\n").slice(0,6000);
    const row:ProjectEvidence={id:"gitlab-document:"+digest([path,text]),summary:path+" · 仓库部署文档片段（不代表实时环境检查）\n"+prose,
      document:{path,commit:typeof fileCommit==="string" && /^[a-f0-9]{40,64}$/i.test(fileCommit)?fileCommit:ref,excerpt:true}};
    return {row,text};
  };
  const deployment=await document(policy);
  const linked=[...deployment.text.matchAll(/\[[^\]]*\]\(([^\s)]+\.md)(?:#[^\s)]*)?\)/g)].flatMap(match=>{
    const target=match[1]!;
    if(target.includes(":") || target.startsWith("/") || target.includes("\\"))return [];
    const path=posix.normalize(posix.join(posix.dirname(policy),target));
    return documentPath(path) && /^(?:verification|deployment|release)[^/]*\.md$/i.test(posix.basename(path)) ? [path] : [];
  });
  const reports=await Promise.all([...new Set(linked)].filter(path=>path!==policy).slice(0,4).map(async path=>{
    try{return (await document(path)).row;}
    catch(error){if(/HTTP 404/.test(String((error as {stderr?:string}).stderr)))return;throw error;}
  }));
  return [...records,deployment.row,...reports.filter((row):row is ProjectEvidence=>!!row)];
}

export function activityForTodo(s: State, t: Todo) {
  if (!t.controllerId || ["closed", "dismissed"].includes(t.state)) return;
  if (t.state === "done" && !t.pullRequest && t.progression?.phase !== "verified") return;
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
  const receipts = [...rows("records"), ...rows("remoteRecords"), ...rows("deployments")].filter(row => row.deployment && revisions.has(row.deployment.revision));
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
  const folder = recordRoot(contract.state_root);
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
      const row=deploymentEvidence(file,env.name,record);
      if (row) rows.push({time:compact(record.deployed_at ?? record.created_at),row});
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
    ...(!github ? [read("remoteRecords",()=>remoteDeploymentRecords(api))] : []),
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
    const records = (["deployments","records","remoteRecords"] as const).flatMap(source => activity.unavailable.includes(source) ? [] : activity.sources[source] ?? []);
    const requests = await readLinkedRequests(repo,watched,records,api,activity.unavailable.includes("records") || activity.unavailable.includes("remoteRecords") || activity.unavailable.includes("deployments"));
    activity.requests = requests;
    activity.checkedRequestIds = watched.map(t => t.id);
    return Object.values(requests).map(r => ({id:r.url, summary:r.branch + " → " + r.targetBranch + " · " + r.state}));
  });
  signal.throwIfAborted();
  activity.unavailable.sort();
  activity.version = digest([activity.sources.local,activity.sources.remote,activity.sources.deployments,activity.sources.records,activity.requests,activity.unavailable]);
  return activity;
}
