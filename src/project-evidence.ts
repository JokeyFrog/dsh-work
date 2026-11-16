import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { open, readdir, realpath } from "node:fs/promises";
import { delimiter, isAbsolute, join, relative, posix } from "node:path";
import { homedir } from "node:os";
import { mergedGitLabCandidates, readLinkedRequests, recentRequests, includesRevision } from "./pull-request-tracking.js";
import { repository } from "./code-delivery.js";
import type { Todo, WorkProject } from "./types.js";
import { digest } from "./controller-context.js";
import { commandLaunch } from "./host-platform.js";
import { availableEvidence, fullRevision, type ActivitySource, type MergeDiff, type ProjectActivity, type ProjectEvidence } from "./project-activity.js";

const exec = promisify(execFile);
const privateSourcePath=/(?:^|\/)(?:\.[^/]+|[^/]*(?:credential|secret|password)[^/]*|[^/]+\.(?:pem|key|p12|env))(?:\/|$)/i;
const privateSourceText=/(?:password|passwd|credential|api[_-]?key|access[_-]?token|authorization|bearer\s|private key|密码|口令|密钥)/i;
function projectCommand(cwd: string, signal: AbortSignal) {
  const path = [process.env.PATH, "/opt/homebrew/bin", "/usr/local/bin", join(homedir(), ".local/bin")].filter(Boolean).join(delimiter);
  const env = { ...process.env, PATH: path, GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1" };
  return async (cmd: string, args: string[]) => {
    const launch = await commandLaunch(cmd, { env, cwd });
    return (await exec(launch.command, [...launch.args, ...args], { cwd, signal, timeout: 8000, maxBuffer: 1024 * 1024, env: launch.env })).stdout.trim();
  };
}

function repositoryApi(repo: ReturnType<typeof repository> | undefined, run: ReturnType<typeof projectCommand>) {
  return async (endpoint: string) => {
    if (!repo) throw Error("缺少 origin");
    const github = repo.host === "github.com";
    const prefix = github ? "repos/" + repo.project : "projects/" + encodeURIComponent(repo.project);
    return JSON.parse(await run(github ? "gh" : "glab", ["api", "--hostname", repo.host, prefix + endpoint]));
  };
}

// Derive the host and repository from the registered checkout, then match the observed MR.
async function candidateApi(project: WorkProject, candidate: ProjectEvidence, signal: AbortSignal) {
  const revision = candidate.mergeCommit;
  if (project.target.kind !== "local" || !fullRevision(revision)) throw Error("合入线索缺少本地项目或完整版本");
  const run = projectCommand(project.target.path,signal);
  const repo = repository(await run("git",["remote","get-url","origin"]));
  const prefix = "gitlab-merge:https://" + repo.host + "/" + repo.project + "/-/merge_requests/";
  if (repo.host === "github.com" || !candidate.id.startsWith(prefix) || !/^[1-9]\d*$/.test(candidate.id.slice(prefix.length))) throw Error("合入线索与当前项目不同");
  return { api: repositoryApi(repo, run), revision };
}

export async function mergeIncludedInDeployment(project: WorkProject, candidate: ProjectEvidence, deployed: string, signal: AbortSignal) {
  if (!fullRevision(deployed)) return false;
  const { api, revision } = await candidateApi(project, candidate, signal);
  try {
    return await includesRevision(api, false, revision, deployed);
  } catch {
    signal.throwIfAborted();
    throw Error("暂时无法核对部署版本与合入版本的关系");
  }
}

export async function readMergeDiff(project: WorkProject, candidate: ProjectEvidence, signal: AbortSignal): Promise<MergeDiff> {
  const { api, revision } = await candidateApi(project, candidate, signal);
  const excerpt = await readCommitExcerpt(api, revision, signal);
  const result: MergeDiff = {id:"gitlab-diff:"+digest([candidate.id,revision,excerpt]),projectId:project.id,candidateId:candidate.id,revision,excerpt};
  if (candidate.merge?.targetBranch === "develop") {
    const row = await api("/merge_requests/" + candidate.id.split("/").at(-1));
    if (row?.web_url !== candidate.id.slice("gitlab-merge:".length) || row.state !== "merged" ||
        row.target_branch !== "develop" || row.source_branch !== candidate.merge.sourceBranch || row.source_branch === "develop" ||
        !Number.isSafeInteger(row.source_project_id) || row.source_project_id !== row.target_project_id ||
        (row.merge_commit_sha || row.squash_commit_sha) !== revision || !Number.isFinite(Date.parse(row.merged_at)))
      throw Error("合入记录已变化");
    const branch = await api("/repository/branches/develop");
    if (branch?.name !== "develop" || !fullRevision(branch.commit?.id) || !await includesRevision(api,false,revision,branch.commit.id))
      throw Error("远端 develop 尚未包含该合入版本");
    result.developMerge = {url:row.web_url,sourceBranch:row.source_branch,targetBranch:"develop",commit:revision,targetHead:branch.commit.id,mergedAt:row.merged_at};
  }
  return result;
}

export async function readDevelopMergeHistory(project: WorkProject, signal: AbortSignal, offset = 0, query?: string) {
  if (project.target.kind !== "local" || !Number.isSafeInteger(offset) || offset < 0 || offset > 5000 || offset % 50 ||
      query !== undefined && (!query.trim() || query.length > 200)) throw Error("合入历史范围无效");
  const run = projectCommand(project.target.path,signal);
  const repo = repository(await run("git",["remote","get-url","origin"]));
  if (repo.host === "github.com") throw Error("develop 合入历史当前支持 GitLab 项目");
  return developMergeHistory(repo,repositoryApi(repo,run),offset,query);
}

async function developMergeHistory(repo: ReturnType<typeof repository>, api:(endpoint:string)=>Promise<any>, offset = 0, query?:string) {
  const rows = await api("/merge_requests?scope=all&state=merged&target_branch=develop&order_by=updated_at&sort=desc&per_page=50&page=" +
    (offset / 50 + 1) + (query ? "&search=" + encodeURIComponent(query) : ""));
  if (!Array.isArray(rows) || rows.length > 50) throw Error("合入历史格式无效");
  if (rows.length===50 && offset===5000) throw Error("合入历史范围已满，请按事项关键词缩小查询");
  return {items:mergedGitLabCandidates(repo,rows,50).filter(row=>row.merge?.targetBranch==="develop"),
    nextOffset:rows.length===50 && offset<5000 ? offset+50 : undefined};
}

export async function readRemoteCommitEvidence(project: WorkProject, candidate: ProjectEvidence, signal: AbortSignal, selection?:{file:string;offset?:number;query?:string;checkDefaultBranch?:boolean}): Promise<ProjectEvidence> {
  const revision = candidate.id.startsWith('origin:') ? candidate.id.slice(7) : '';
  if (project.target.kind !== 'local' || !fullRevision(revision)) throw Error('提交记录缺少本地项目或完整版本');
  const run = projectCommand(project.target.path, signal);
  const repo = repository(await run('git', ['remote', 'get-url', 'origin']));
  const api=repositoryApi(repo,run),github=repo.host==='github.com';
  if(selection){
    const {file,offset=0,query}=selection;
    if(!file || file.length>500 || isAbsolute(file) || file.includes('\\') || file.includes(':') ||
      file.split('/').some(part=>!part || part==='.' || part==='..') || privateSourcePath.test(file))throw Error('提交文件路径无效');
    if(!Number.isSafeInteger(offset) || offset<0 || offset>100000 || query!==undefined && (!query.trim() || query.length>80))throw Error('提交文件范围无效');
    const response=await api((github?'/contents/'+file.split('/').map(encodeURIComponent).join('/'):'/repository/files/'+encodeURIComponent(file))+'?ref='+revision);
    if(github ? response?.type!=='file' || response.path!==file : response?.commit_id!==revision || response.file_path!==file)throw Error('提交文件版本或路径无效');
    if(response.encoding!=='base64' || typeof response.content!=='string' || response.content.length>350000 ||
      !Number.isSafeInteger(response.size) || response.size<0 || response.size>256*1024)throw Error('提交文件不可读取');
    const text=Buffer.from(response.content,'base64').toString('utf8');
    if(text.includes('\0'))throw Error('提交文件不可读取');
    const lines=text.split(/\r?\n/),hit=query===undefined?-1:lines.findIndex(line=>line.toLowerCase().includes(query.toLowerCase()));
    if(query!==undefined && hit<0)throw Error('提交文件未找到查询文本，不能据此推断其他版本');
    const start=hit<0?offset:Math.max(0,hit-20);
    if(start>=lines.length)throw Error('提交文件范围超出正文');
    const window=lines.slice(start,start+80);
    if(privateSourceText.test(window.join('\n')))throw Error('提交文件不可读取');
    const excerpt=window.map((line,i)=>(start+i+1)+': '+line).join('\n').slice(0,6000);
    let branchEvidence = '';
    if (selection.checkDefaultBranch) {
      try {
        const name = (await api(''))?.default_branch;
        if (typeof name === 'string' && name && name.length <= 255 && !/[\x00-\x1f\x7f]/.test(name)) {
          const branch = await api((github ? '/branches/' : '/repository/branches/') + encodeURIComponent(name));
          const head = github ? branch?.commit?.sha : branch?.commit?.id;
          if (branch?.name === name && fullRevision(head) && await includesRevision(api,github,revision,head))
            branchEvidence = '\n远端默认分支 ' + name + ' 在所读分支头 ' + head + ' 已包含此提交。本机检出与目标环境部署需分别核对。';
        }
      } catch { signal.throwIfAborted(); } // A missing branch observation does not invalidate the immutable file.
    }
    return {...structuredClone(candidate),summary:candidate.summary+'\n\n固定提交文件片段（仅该版本代码证据）：'+file+' · '+(start+1)+'–'+Math.min(start+80,lines.length)+' / '+lines.length+' 行\n'+excerpt+branchEvidence};
  }
  const excerpt = await readCommitExcerpt(api, revision, signal, github);
  return {...structuredClone(candidate), summary: candidate.summary + '\n\n提交差异片段（最多 12 个文件、每文件前 2000 字符、总计 6000 字符，仅代码证据；未展示部分需按文件读取，不能推断功能不存在）：\n' + excerpt};
}

async function readCommitExcerpt(api: (endpoint: string) => Promise<any>, revision: string, signal: AbortSignal, github = false) {
  let rows;
  try {
    const response = await api(github ? '/commits/' + revision + '?per_page=12' : '/repository/commits/' + revision + '/diff?per_page=12');
    if (github) {
      if (response?.sha !== revision || !Array.isArray(response.files)) throw Error('提交版本或文件列表无效');
      rows = response.files.map((file: {filename?: string; previous_filename?: string; patch?: string}) =>
        ({new_path:file.filename,old_path:file.previous_filename,diff:file.patch}));
    } else rows = response;
  } catch { signal.throwIfAborted(); throw Error('提交差异暂不可读'); }
  if (!Array.isArray(rows)) throw Error('提交差异格式无效');
  const excerpts = rows.slice(0,12).flatMap(row => {
    const path = row?.new_path;
    if (typeof path !== "string" || typeof row.diff !== "string" || !row.diff.trim() || row.collapsed || row.too_large ||
        privateSourcePath.test(path) || typeof row.old_path === "string" && privateSourcePath.test(row.old_path) || privateSourceText.test(row.diff)) return [];
    return [path.slice(0,240) + "\n" + row.diff.slice(0,2000)];
  });
  const excerpt = excerpts.join("\n\n").slice(0,6000);
  if (!excerpt.trim()) throw Error("合入版本没有可读取的差异片段");
  return excerpt;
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
  if (!fullRevision(contract.commit)) throw Error("远端记录缺少固定版本");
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
      document:{path,commit:fullRevision(fileCommit) ? fileCommit : ref,excerpt:true,role:path===policy?"policy":"report"}};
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
    const rel = relative(root, resolved);
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw Error("部署目录超出项目");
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
  const run = projectCommand(path,signal);
  const activity: ProjectActivity = {checkedAt: Date.now(), sources: {...previous?.sources}, requests: previous?.requests, unavailable: []};
  async function read(source: ActivitySource, fn: () => Promise<ProjectEvidence[]>) {
    try { activity.sources[source] = await fn(); }
    catch { activity.unavailable.push(source); } // Preserve the last observation, without exposing CLI errors or credentials.
  }
  let repo: ReturnType<typeof repository> | undefined;
  try { repo = repository(await run("git", ["remote", "get-url", "origin"])); }
  catch { signal.throwIfAborted(); } // Local evidence is still available without a supported origin.
  const github = repo?.host === "github.com";
  const api = repositoryApi(repo, run);
  const list = async (endpoint: string): Promise<any[]> => {
    const rows = await api(endpoint);
    if (!Array.isArray(rows)) throw Error("项目记录格式无效");
    return rows;
  };
  let observed: any[] | undefined;
  await Promise.all([
    ...(repo && !github ? [read("mergeCandidates", async () => {
      observed = await recentRequests(false, api);
      const develop = await developMergeHistory(repo,api);
      return [...new Map([...develop.items,...mergedGitLabCandidates(repo, observed)].map(row=>[row.id,row])).values()];
    })] : []),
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
    const records = (["deployments","records","remoteRecords"] as const).flatMap(source => availableEvidence(activity, source));
    if (!github && !observed) throw Error("合并请求列表不可用");
    const absent: string[] = [];
    const requests = await readLinkedRequests(repo,watched,records,api,activity.unavailable.includes("records") || activity.unavailable.includes("remoteRecords") || activity.unavailable.includes("deployments"), observed, absent);
    activity.requests = requests;
    activity.absentRequestIds = absent;
    activity.checkedRequestIds = watched.map(t => t.id);
    return Object.values(requests).map(r => ({id:r.url, summary:r.branch + " → " + r.targetBranch + " · " + r.state}));
  });
  signal.throwIfAborted();
  activity.unavailable.sort();
  activity.version = digest([Object.entries(activity.sources).sort(([a], [b]) => a.localeCompare(b)), activity.requests, activity.unavailable]);
  return activity;
}
