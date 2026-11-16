import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import type { Todo, Target } from "./types.js";
const exec=promisify(execFile);
export interface Delivery {
  path:string; branch:string; targetBranch:string; remote:string; workspaceId?:string;
  state:"prepared"|"validating"|"publishing"|"submitted"|"failed";
  checks:{cwd:string; command:string; args:string[]; passed?:boolean}[];
  commit?:string; url?:string; error?:string;
}
export const protectedBranch = (branch:string) => /^(main|master|develop)$/i.test(branch);
async function command(cwd:string, cmd:string, args:string[]) {
  const {stdout}=await exec(cmd,args,{cwd,timeout:180000,maxBuffer:2*1024*1024,env:{...process.env,CI:"1",GIT_TERMINAL_PROMPT:"0"}});
  return args.includes("-z")?stdout:stdout.trim();
}
export function repository(remote:string) {
  const match=/^(?:git@([^:]+):|https:\/\/([^/@]+)\/)([\w./-]+?)(?:\.git)?$/.exec(remote);
  if(!match) throw new Error("合并请求提交只支持无内嵌凭据的 GitLab/GitHub SSH 或 HTTPS origin");
  return {host:match[1]??match[2]!,project:match[3]!.replace(/\.git$/,"")};
}
export async function prepareDelivery(root:string, target:Target, todo:Todo, runId:string, run=command):Promise<Delivery> {
  if(target.kind!=="local")throw new Error("自动代码交付只支持本地项目");
  const remote=await run(target.path,"git",["remote","get-url","origin"]);repository(remote);
  if(await run(target.path,"git",["status","--porcelain"]))throw new Error("项目有未提交修改，自动代码交付等待工作区整理");
  let targetBranch="";
  for(const base of ["develop","main","master"]) {
    try {await run(target.path,"git",["rev-parse","--verify",`refs/remotes/origin/${base}`]);targetBranch=base;break;}catch{}
  }
  if(!targetBranch)throw new Error("未找到 develop/main/master 基线，无法准备合并请求");
  const path=join(root,".runtime","code-delivery",runId),branch="codex/work-"+todo.id.slice(0,12)+"-"+runId.slice(0,8);
  await mkdir(join(root,".runtime","code-delivery"),{recursive:true,mode:0o700});
  await run(target.path,"git",["clone","--no-hardlinks","--no-checkout",target.path,path]);
  await run(path,"git",["remote","remove","origin"]);
  await run(path,"git",["fetch",remote,targetBranch]);
  await run(path,"git",["checkout","-b",branch,"FETCH_HEAD"]);
  const checks = await validationChecks(path);
  return {path,branch,targetBranch,remote,state:"prepared",checks};
}
export async function resumeDelivery(root:string, target:Target, todo:Todo, runId:string, delivery:Delivery, run=command):Promise<Delivery> {
  const path = join(root,".runtime","code-delivery",runId);
  if (target.kind !== "local" || delivery.state !== "prepared" || delivery.path !== path ||
      await realpath(path) !== join(await realpath(root),".runtime","code-delivery",runId) ||
      delivery.branch !== "codex/work-"+todo.id.slice(0,12)+"-"+runId.slice(0,8) ||
      await run(path,"git",["branch","--show-current"]) !== delivery.branch ||
      await run(target.path,"git",["remote","get-url","origin"]) !== delivery.remote)
    throw new Error("原任务副本、分支或目标仓库已变化，需要核对后接续");
  const copy = structuredClone(delivery);
  delete copy.workspaceId;
  return copy;
}
export async function validationChecks(path: string, postMerge = false): Promise<Delivery["checks"]> {
  const checks:Delivery["checks"]=[];
  for(const folder of ["","frontend","backend"]) {
    try {
      const pkg=JSON.parse(await readFile(join(path,folder,"package.json"),"utf8"));
      for(const script of postMerge ? ["typecheck","build","test"] : ["typecheck","test"])if(pkg.scripts?.[script])checks.push({cwd:folder,command:"pnpm",args:["run",script]});
    }catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e;}
  }
  if (postMerge) {
    try {
      const tests = await stat(join(path,"backend/tests"));
      if (tests.isDirectory()) checks.push({cwd:"",command:"python3",args:["-m","pytest","backend/tests","-q"]});
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
  }
  // Repositories can declare their local verification commands before delegation.
  try {
    const declared=JSON.parse(await readFile(join(path,".amr-validation.json"),"utf8"));
    if(!Array.isArray(declared) || !declared.length || declared.length>12)throw new Error("项目验证入口无效");
    checks.length=0;
    for(const c of declared) {
      if(typeof c.command!=="string" || !/^[\w.-]+$/.test(c.command) || !Array.isArray(c.args) || c.args.some((x:unknown)=>typeof x!=="string") ||
        typeof c.cwd!=="string" || !resolve(path,c.cwd).startsWith(path+sep) && resolve(path,c.cwd)!==path)throw new Error("项目验证入口无效");
      checks.push({cwd:c.cwd,command:c.command,args:c.args});
    }
  }catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e;}
  if(!checks.length)throw new Error("项目未提供可执行的本地验证入口，请配置 .amr-validation.json");
  return checks;
}
export async function publishDelivery(delivery:Delivery,todo:Todo, persist:()=>Promise<void>, run=command) {
  const d=delivery;
  if(protectedBranch(d.branch) || !/^codex\/work-[a-zA-Z0-9-]+$/.test(d.branch) || d.branch===d.targetBranch)throw new Error("禁止向受保护分支提交自动修改");
  if(await run(d.path,"git",["branch","--show-current"])!==d.branch)throw new Error("执行工作副本的分支已变化");
  d.state="validating";await persist();
  const root=await realpath(d.path);
  for(let i=0;i<d.checks.length;i++) {
    const c=d.checks[i]!;
    const cwd=await realpath(resolve(d.path,c.cwd));
    if(cwd!==root && !cwd.startsWith(root+sep))throw new Error("验证目录超出任务工作副本");
    try {const output=await run(cwd,c.command,c.args);c.passed=true;await writeFile(join(d.path,"..",`validation-${todo.id}-${i}.log`),output,{mode:0o600});}
    catch(e){c.passed=false;await persist();throw new Error(`本地验证失败：${c.command} ${c.args.join(" ")}`,{cause:e});}
    await persist();
  }
  if(await run(d.path,"git",["branch","--show-current"])!==d.branch)throw new Error("验证期间任务分支已变化，禁止提交");
  const changed=(await run(d.path,"git",["status","--porcelain"])).split("\n").filter(Boolean);
  if(changed.length) {
    const names=(await run(d.path,"git",["ls-files","--modified","--others","--exclude-standard","-z"])).split("\0").filter(Boolean);
    if(names.some(n=>n.startsWith(".github/workflows/")))throw new Error("自动交付不得新增远端 Actions 工作流");
    if(names.length)await run(d.path,"git",["add","--",...names]);
    await run(d.path,"git",["commit","-m",`fix: ${todo.title.replace(/\s+/g," ").slice(0,160)} [${todo.id}]`]);
  }
  if(await run(d.path,"git",["branch","--show-current"])!==d.branch)throw new Error("验证期间任务分支已变化，禁止提交");
  d.commit=await run(d.path,"git",["rev-parse","HEAD"]);
  d.state="publishing";await persist();
  await run(d.path,"git",["push",d.remote,`HEAD:refs/heads/${d.branch}`]);
  await persist();
  const repo=repository(d.remote),github=repo.host==="github.com",name=github?"PR":"MR";
  const api=github?`repos/${repo.project}/pulls`:`projects/${encodeURIComponent(repo.project)}/merge_requests`;
  const args=["api","--hostname",repo.host,"--header","Content-Type: application/json"];
  const cli=github?"gh":"glab";
  const query=github?`?state=open&head=${repo.project.split("/")[0]}:${d.branch}&base=${d.targetBranch}`:`?state=opened&source_branch=${encodeURIComponent(d.branch)}&target_branch=${d.targetBranch}`;
  const existing=JSON.parse(await run(d.path,cli,[...args,api+query]));
  let pr=existing[0];
  if(!pr) {
    const body=`关联工作台事项：${todo.id}\n\n${todo.title}\n\n${todo.detail}\n\n本地验证：\n${d.checks.map(c=>`- ${c.command} ${c.args.join(" ")}：通过`).join("\n")}\n\n${name} 待审查，确认后合入 ${d.targetBranch}。实际合入版本通过本地验证后，事项才完成。`;
    const file=join(d.path,"..",`pr-${todo.id}.json`);
    await writeFile(file,JSON.stringify(github?{title:todo.title,head:d.branch,base:d.targetBranch,body}:{title:todo.title,source_branch:d.branch,target_branch:d.targetBranch,description:body,remove_source_branch:false}),{mode:0o600});
    await persist();
    pr=JSON.parse(await run(d.path,cli,[...args,api,"--method","POST","--input",file]));
  }
  const head=github?pr.head?.ref:pr.source_branch,base=github?pr.base?.ref:pr.target_branch;
  if(head!==d.branch || base!==d.targetBranch)throw new Error(`${name} 回执分支不匹配，请核对`);
  d.url=pr.web_url??pr.html_url;
  if(typeof d.url!=="string" || !d.url.startsWith(`https://${repo.host}/`))throw new Error(`${name} 回执缺少有效链接`);
  d.state="submitted";await persist();
  return {url:d.url,branch:d.branch,commit:d.commit,targetBranch:d.targetBranch};
}
