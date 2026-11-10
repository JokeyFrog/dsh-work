import test from "node:test";
import assert from "node:assert/strict";
import { readLinkedRequests } from "../src/pull-request-tracking.js";
import type { Todo } from "../src/types.js";
import type { ProjectEvidence } from "../src/project-activity.js";

test("discover the exact todo MR and follow only deployments containing its merged revision",async()=>{
  const id="0123456789abcdef01234567", todo={id} as Todo;
  const repo={host:"git.example.test",project:"org/app"}, commit="a".repeat(40),merge="b".repeat(40),release="c".repeat(40);
  const mr={iid:4,sha:commit,web_url:"https://git.example.test/org/app/-/merge_requests/4",source_project_id:9,target_project_id:9,
    source_branch:"codex/work-"+id.slice(0,12)+"-fix",target_branch:"develop",description:"处理事项 "+id,state:"opened",detailed_merge_status:"conflict",merged_at:"",merge_commit_sha:""};
  const receipt=(sha:string,status:string):ProjectEvidence=>({id:"receipt:"+sha,summary:status,deployment:{environment:"production",revision:sha,status,at:"2026-11-06T01:00:00Z"}});
  const requests:string[]=[];
  const api=async(path:string)=>{
    requests.push(path);
    if (path.startsWith("/repository/merge_base")) return {id:path.includes(release) ? merge : commit};
    return [mr,{...mr,iid:8,source_branch:"codex/other",description:id}];
  };
  const open=(await readLinkedRequests(repo,[todo],[receipt(commit,"passed")],api))[id]!;
  assert.equal(open.state,"open");assert.deepEqual(open.deployments,[]);assert.equal(open.branch,mr.source_branch);
  assert.equal(open.hasConflicts,true);
  mr.state="merged";mr.merged_at="2026-11-05T20:00:00Z";mr.merge_commit_sha=merge;
  const correct=receipt(release,"failed");
  const merged=(await readLinkedRequests(repo,[todo],[receipt(commit,"passed"),correct],api))[id]!;
  assert.equal(merged.hasConflicts,undefined);
  assert.equal(merged.mergeCommit,merge);assert.deepEqual(merged.deployments,[correct]);
  assert.ok(requests.every(path=>path.startsWith("/merge_requests?") || path.startsWith("/repository/merge_base?")));
  assert.equal(merged.productionReceipt,undefined);
  const passed=receipt(release,"passed");
  const released=(await readLinkedRequests(repo,[todo],[passed],api))[id]!;
  assert.equal(released.productionReceipt,passed.id);
  assert.equal((await readLinkedRequests(repo,[todo],[passed],api,true))[id]!.productionReceipt,undefined);
  const rollback=receipt(commit,"passed");rollback.deployment!.at="2026-11-07T00:00:00Z";
  assert.deepEqual((await readLinkedRequests(repo,[todo],[passed,rollback],api))[id]!.deployments,[]);
  mr.source_project_id=11;
  assert.deepEqual(await readLinkedRequests(repo,[todo],[],api),{});
});

test("previously linked requests are checked by number even after they leave the recent list",async()=>{
  const todo={id:"id",pullRequest:{url:"https://git.example.test/org/app/-/merge_requests/18",branch:"codex/work-id-fix",targetBranch:"develop",commit:"a".repeat(40)}} as Todo;
  const requests:string[]=[];
  const result=await readLinkedRequests({host:"git.example.test",project:"org/app"},[todo],[],async path=>{
    requests.push(path);return path.includes("?")?[]:{iid:18,web_url:todo.pullRequest!.url,source_project_id:2,target_project_id:2,
      source_branch:todo.pullRequest!.branch,target_branch:"develop",sha:todo.pullRequest!.commit,state:"closed"};
  });
  assert.equal(result.id!.state,"closed");assert.ok(requests.includes("/merge_requests/18"));
});

for (const github of [false, true]) test(`${github ? 'GitHub' : 'GitLab'} review shows a bounded change description from the current MR only`, async () => {
  const url = github ? 'https://github.com/org/app/pull/4' : 'https://git.example.test/org/app/-/merge_requests/4';
  const todo = {id:'summary', pullRequest:{url, branch:'feature', targetBranch:'develop', commit:'a'.repeat(40)}} as Todo;
  const description = '## 修改内容\n- 导入 Excel 时保留草稿预览\n- 确认后统一提交修改';
  const row = github ? {number:4, html_url:url, head:{ref:'feature',sha:'a'.repeat(40),repo:{full_name:'org/app'}},
    base:{ref:'develop',repo:{full_name:'org/app'}}, state:'open', title:'优化导入', body:description} :
    {iid:4, web_url:url, source_branch:'feature', target_branch:'develop',sha:'a'.repeat(40),
      source_project_id:1,target_project_id:1,state:'opened',title:'优化导入',description};
  const repo = {host:github ? 'github.com' : 'git.example.test',project:'org/app'};
  const read = () => readLinkedRequests(repo,[todo],[],async () => [row]);
  assert.equal((await read()).summary?.changeSummary, '优化导入\n修改内容\n导入 Excel 时保留草稿预览\n确认后统一提交修改');
  row.title = 'x'.repeat(1000);
  assert.equal((await read()).summary?.changeSummary?.length, 700);
  row.title = ''; if (github) row.body = ''; else row.description = '';
  assert.equal((await read()).summary?.changeSummary, undefined);
});

test("linked MR retargeting refreshes the review and missing merge SHA waits for provider evidence",async()=>{
  const todo={id:"todo",pullRequest:{url:"https://git.example.test/org/app/-/merge_requests/8",branch:"feature",targetBranch:"old",commit:"a".repeat(40)}} as Todo;
  const row={iid:8,web_url:todo.pullRequest!.url,source_branch:"feature",target_branch:"develop",source_project_id:1,target_project_id:1,
    state:"merged",sha:"b".repeat(40),merge_commit_sha:null,squash_commit_sha:null};
  const got=await readLinkedRequests({host:"git.example.test",project:"org/app"},[todo],[],async path=>path.endsWith("/8") ? row : [row]);
  assert.equal(got.todo?.state,"merged");assert.equal(got.todo?.targetBranch,"develop");assert.equal(got.todo?.mergeCommit,undefined);
});

test("tracking and notices agree on tied deployment receipts and ignore unrelated environments", async () => {
  const { noticeDeployment } = await import("../src/deployment-notice.js");
  const commit = "a".repeat(40), url = "https://git.example.test/org/app/-/merge_requests/4";
  const todo = { id:"fix", pullRequest:{url, branch:"feature", targetBranch:"main", commit} } as Todo;
  const row = { iid:4, web_url:url, source_branch:"feature", target_branch:"main", sha:commit, merge_commit_sha:commit,
    state:"merged", source_project_id:1, target_project_id:1, merged_at:"2026-11-01" };
  const deployed = (id:string, environment:string, status:string): ProjectEvidence => ({
    id, summary:status, deployment:{revision:commit, environment, status, at:"2026-11-08"},
  });
  const prod = deployed("success","prod","success"), failed = deployed("failure","prod","failed");
  const staging = deployed("staging","staging","failed");
  for (const rows of [[prod, staging, failed], [failed, prod], [staging, prod]]) {
    const requests = await readLinkedRequests({host:"git.example.test",project:"org/app"},[todo],rows,async () => [row]);
    const activity = { checkedAt:1, sources:{records:rows}, unavailable:[], requests };
    const expected = rows.includes(failed) ? undefined : prod.id;
    assert.equal(requests.fix!.productionReceipt, expected);
    assert.equal(noticeDeployment(activity,todo,prod.id)?.id, expected);
  }
});

test("recovery distinguishes a confirmed absence from ambiguous MR evidence",async()=>{
  const todo={id:"item-1",state:"failed"} as Todo;
  const repo={host:"git.example.test",project:"org/app"};
  const candidate={source_branch:"codex/work-item-1-fix",description:"item-1"};
  const absent:string[]=[];
  await readLinkedRequests(repo,[todo],[],async()=>[],false,[candidate,candidate],absent);
  assert.deepEqual(absent,[]);
  await readLinkedRequests(repo,[todo],[],async()=>[],false,[],absent);
  assert.deepEqual(absent,[todo.id]);
});
