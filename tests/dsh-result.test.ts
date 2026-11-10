import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {DshHost} from "../src/dsh.js";

for(const mode of ["corrected","still-invalid","cancelled"] as const)test(`controller format correction is bounded: ${mode}`,async t=>{
  const root=await mkdtemp(join(tmpdir(),"controller-format-"));t.after(()=>rm(root,{recursive:true,force:true}));
  const abort=new AbortController();let calls=0;
  const host=new DshHost({on(){},tokenMeter:{estimateMessage:()=>1},llm:{
    resolveModelInfo:async()=>({context:{contextWindow:131072}}),
    stream:async function*(request:any){
      calls++;
      assert.deepEqual(request.tools,[]);
      const prompt=request.messages[0].content.map((b:any)=>b.text).join("\n");
      if(calls===2){assert.match(prompt,/ownerAttention/);assert.match(prompt,/additionalProperties/);assert.match(prompt,/fixture-evidence/);}
      yield {type:"text-delta",text:JSON.stringify({answer:"只读结论",items:[],memories:[],...(calls===1 || mode==="still-invalid"?{ownerAttention:null}:{})})};
      if(mode==="cancelled")abort.abort();
      yield {type:"finish",reason:{kind:"stop"}};
    },
  }},root,resolve("."));
  const work=host.control({provider:"test",model:"test"} as any,'{"source":"fixture-evidence"}',abort.signal);
  if(mode==="corrected")assert.equal((await work).answer,"只读结论");
  else await assert.rejects(work);
  assert.equal(calls,mode==="cancelled"?1:2);
});

for(const mode of ['empty','single','duplicate','ambiguous','conflict'] as const)test(`controller canonicalizes only unambiguous misplaced project matches: ${mode}`,async t=>{
  const root=await mkdtemp(join(tmpdir(),'controller-placement-'));t.after(()=>rm(root,{recursive:true,force:true}));let calls=0;
  const match={projectId:'11111111-1111-4111-8111-111111111111',score:.5,reason:'职责待核',messageIds:['m']};
  const item={topic:'skill',title:'技能触发',detail:'确认触发入口',action:'investigate',messageIds:['m'],steps:['核对入口'],suggestion:'先只读调查',needsClarification:false};
  const value={answer:'核对',items:mode==='empty'?[]:[{...item,...(mode==='duplicate'?{projectMatches:[match]}:mode==='conflict'?{projectMatches:[]}:{} )},...(mode==='ambiguous'?[{...item,topic:'another'}]:[])],memories:[],projectMatches:mode==='empty'?[]:[match]};
  const host=new DshHost({on(){},tokenMeter:{estimateMessage:()=>1},llm:{resolveModelInfo:async()=>({context:{contextWindow:131072}}),stream:async function*(){calls++;yield {type:'text-delta',text:JSON.stringify(value)};yield {type:'finish',reason:{kind:'stop'}};}}},root,resolve('.'));
  const work=host.control({provider:'test',model:'test'} as any,'{}',new AbortController().signal,undefined,undefined,'caller');
  if(mode==='ambiguous'||mode==='conflict')await assert.rejects(work);
  else {const result=await work;assert.ok(!Object.hasOwn(result,'projectMatches'));if(mode!=='empty')assert.deepEqual(result.items[0]!.projectMatches,[match]);}
  assert.equal(calls,1,'placement correction must preserve the same candidate without a new business decision');
});

import {controllerResultCandidate, controllerResultSchema} from "../src/controller-schema.js";

test("misplaced deployment request needs one matching item and preserves the exact quote",()=>{
  const notice={messageId:"request",quote:"上线后通知我"};
  const item={topic:"change",title:"需求",detail:"处理原请求",action:"investigate",messageIds:["request"],steps:[],suggestion:"",needsClarification:false};
  const candidate={answer:"已核对",items:[item],memories:[],deploymentNotice:notice};
  const parse=(value:unknown)=>controllerResultSchema.safeParse(controllerResultCandidate(value));
  assert.deepEqual(parse(candidate).data?.items[0]?.deploymentNotice,notice);
  assert.ok(parse({...candidate,items:[{...item,deploymentNotice:notice}]}).success);
  for(const items of [[],[item,item],[{...item,messageIds:["other"]}],[{...item,deploymentNotice:{...notice,quote:"不同请求"}}]]) {
    assert.equal(parse({...candidate,items}).success,false);
  }
  assert.equal(parse({...candidate,deploymentNotice:false}).success,false);
});
