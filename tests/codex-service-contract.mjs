// The actual installed Cordis service boundary; plain object mocks cannot exercise it.
import assert from "node:assert/strict";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { codexSessionPolicy } from "../src/codex-policy.ts";
import { codexInteraction } from "../src/codex-interactions.ts";

const sdk = resolve(process.argv[2] ?? ".runtime/dsh-sdk/dsh/node_modules");
const {Context} = await import(pathToFileURL(join(sdk,"@deepseek-ai/cordis/lib/index.js")));
const ctx = new Context(), session = {id:"scoped-permission"};
const agent = {ctx,session};
assert.deepEqual(codexSessionPolicy(agent),{sandbox:"read-only",approvalPolicy:"never"});
await assert.rejects(codexInteraction(agent,"item/commandExecution/requestApproval",{},new AbortController().signal), /原生交互服务/);
let mode = "danger-full-access", policy = "never";
const services = await ctx.plugin({name:"native-services",apply(provider) {
provider.provide("sandboxPolicy", {resolve(request) {
  assert.equal(request.session,session);
  return {mode,workspaceRoot:process.cwd()};
}});
provider.provide("approval", {overrideOf(received) {assert.equal(received,session);return policy;},config:{policy:"ask"}});
provider.provide("userQuestions", {ask:async({agent:received,questions})=>{
  assert.equal(received,agent);
  return {answers:[{id:questions[0].id,selected:["允许一次"]}]};
}});
}});
const consumer = await ctx.plugin({name:"scoped-codex-service-consumer",inject:[],apply(scoped) { agent.ctx=scoped; }});
try {
  assert.deepEqual(codexSessionPolicy(agent),{sandbox:"danger-full-access",approvalPolicy:"never"});
  mode="workspace-write";policy="ask";
  assert.deepEqual(codexSessionPolicy(agent),{sandbox:"workspace-write",approvalPolicy:"on-request",writableRoots:[process.cwd()]});
  assert.deepEqual(await codexInteraction(agent,"item/commandExecution/requestApproval",{availableDecisions:["accept","cancel"]},new AbortController().signal),{decision:"accept"});
  await services.dispose();
  assert.deepEqual(codexSessionPolicy(agent),{sandbox:"read-only",approvalPolicy:"never"});
  console.log(JSON.stringify({result:"PASS",actualCordis:true,missingServicesRestricted:true,scopedPermissions:true,scopedApproval:true}));
} finally { await consumer.dispose(); await services.dispose(); }
