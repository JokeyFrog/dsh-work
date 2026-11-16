import test from "node:test";
import assert from "node:assert/strict";
import { codexInteraction } from "../src/codex-interactions.js";

for (const label of ["本会话允许", "始终允许"]) {
  test(`MCP cannot persist an approval scope absent from the native request: ${label}`, async () => {
    const agent = {ctx:{userQuestions:{ask:async ({questions}:any) => {
      assert.equal(questions[0].options.some((option:any)=>option.label===label), false);
      return {answers:[{id:"mcp-approval",selected:[label]}]};
    }}}};
    const result = await codexInteraction(agent,"mcpServer/elicitation/request",{
      message:"fixture",_meta:{codex_approval_kind:"mcp_tool_call",persist:[]},
    },new AbortController().signal);
    assert.equal(result.action,"decline");
    assert.equal(Object.hasOwn(result,"_meta"),false);
  });
}

test("MCP returns the offered session decision using its matching question ID", async () => {
  const agent = {ctx:{userQuestions:{ask:async () => ({answers:[
    {id:"unrelated",selected:["始终允许"]}, {id:"mcp-approval",selected:["本会话允许"]},
  ]})}}};
  const result = await codexInteraction(agent,"mcpServer/elicitation/request",{
    message:"fixture",_meta:{codex_approval_kind:"mcp_tool_call",persist:["session"]},
  },new AbortController().signal);
  assert.deepEqual(result,{action:"accept",content:{},_meta:{persist:"session"}});
});

test("an approval arriving after permission cancellation cannot grant native execution", async () => {
  const controller = new AbortController();
  const agent = {ctx:{userQuestions:{ask:async () => {
    controller.abort();
    return {answers:[{id:"decision",selected:["允许一次"]}]};
  }}}};
  await assert.rejects(codexInteraction(agent,"item/commandExecution/requestApproval",{
    availableDecisions:["accept","cancel"],command:"fixture",
  },controller.signal), {name:"AbortError"});
});

for (const fixture of [
  {method:"item/permissions/requestApproval",params:{permissions:{network:{enabled:true}}},id:"permissions",allow:"本会话允许",deny:"拒绝",expected:{permissions:{},scope:"turn"}},
  {method:"mcpServer/elicitation/request",params:{mode:"url",url:"https://unused.invalid/authorize"},id:"elicitation",allow:"已完成",deny:"拒绝",expected:{action:"decline",content:null}},
  {method:"mcpServer/elicitation/request",params:{message:"confirm"},id:"elicitation",allow:"确认",deny:"拒绝",expected:{action:"decline",content:{}}},
]) {
  test(`${fixture.method} ${fixture.id} does not take another question's permission`,async()=>{
    const agent={ctx:{userQuestions:{ask:async()=>({answers:[
      {id:"unrelated",selected:[fixture.allow]}, {id:fixture.id,selected:[fixture.deny]},
    ]})}}};
    assert.deepEqual(await codexInteraction(agent,fixture.method,fixture.params,new AbortController().signal),fixture.expected);
  });
}

for (const answers of [
  [{id:"decision",selected:["允许一次","拒绝并结束本轮"]}],
  [{id:"decision",selected:["允许一次"]},{id:"decision",selected:["拒绝并结束本轮"]}],
]) {
  test("ambiguous execution decisions never grant permission: "+JSON.stringify(answers),async()=>{
    const agent={ctx:{userQuestions:{ask:async()=>({answers})}}};
    assert.deepEqual(await codexInteraction(agent,"item/commandExecution/requestApproval",{
      availableDecisions:["accept","cancel"],
    },new AbortController().signal),{decision:"cancel"});
  });
}
