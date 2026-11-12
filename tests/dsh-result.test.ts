import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm,readFile} from "node:fs/promises";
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

test("controller recovers a normally finished DSML response with one JSON correction", async t=>{
  const root=await mkdtemp(join(tmpdir(),'controller-dsml-'));t.after(()=>rm(root,{recursive:true,force:true}));
  let calls=0;
  const dsml='<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="todo">\n<｜｜DSML｜｜ parameter name="id" string="true">fixture-todo</｜｜DSML｜｜ parameter>\n</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>';
  const host=new DshHost({on(){},tokenMeter:{estimateMessage:()=>1},llm:{
    resolveModelInfo:async()=>({context:{contextWindow:131072}}),
    stream:async function*(request:any){
      calls++;assert.deepEqual(request.tools,[]);
      assert.match(request.system,/JSON.*DSML/);
      if(calls===2) {
        const prompt=request.messages[0].content.map((block:any)=>block.text).join('\n');
        assert.match(prompt,/fixture-evidence/);assert.match(prompt,/fixture-todo/);assert.match(prompt,/contextRequests/);
      }
      yield {type:'text-delta',text:calls===1?dsml:JSON.stringify({answer:'需补读原事项',items:[],memories:[],contextRequests:[{kind:'todo',id:'fixture-todo'}]})};
      yield {type:'finish',reason:{kind:'stop'}};
    },
  }},root,resolve('.'));
  const result=await host.control({provider:'test',model:'test'} as any,'{"source":"fixture-evidence"}',new AbortController().signal);
  assert.deepEqual(result.contextRequests,[{kind:'todo',id:'fixture-todo'}]);
  assert.equal(calls,2);
});

for(const mode of ['permanent-syntax','syntax-then-schema','schema-then-syntax','caller-owned'] as const)
test(`JSON and schema corrections share one owner and one retry: ${mode}`,async t=>{
  const root=await mkdtemp(join(tmpdir(),'controller-json-bound-'));t.after(()=>rm(root,{recursive:true,force:true}));let calls=0;
  const malformed='<｜｜DSML｜｜ calls>fixture</｜｜DSML｜｜ calls>';
  const invalidSchema=JSON.stringify({answer:'保留原事实',items:[],memories:[],ownerAttention:null});
  const host=new DshHost({on(){},tokenMeter:{estimateMessage:()=>1},llm:{
    resolveModelInfo:async()=>({context:{contextWindow:131072}}),stream:async function*(){
      calls++;
      yield {type:'text-delta',text:mode==='schema-then-syntax' && calls===1 || mode==='syntax-then-schema' && calls===2 ? invalidSchema : malformed};
      yield {type:'finish',reason:{kind:'stop'}};
    },
  }},root,root);
  await assert.rejects(host.control({provider:'test',model:'test'} as any,'{}',new AbortController().signal,'只返回 JSON',undefined,mode==='caller-owned'?'caller':'host'));
  assert.equal(calls,mode==='caller-owned'?1:2);
});

test('independent evidence reviews correct non-JSON once and preserve the original input',async t=>{
  const root=await mkdtemp(join(tmpdir(),'controller-review-json-'));t.after(()=>rm(root,{recursive:true,force:true}));let calls=0;
  const host=new DshHost({on(){},tokenMeter:{estimateMessage:()=>1},llm:{
    resolveModelInfo:async()=>({context:{contextWindow:131072}}),stream:async function*(request:any){
      calls++;assert.match(request.system,/JSON.*DSML/);assert.deepEqual(request.tools,[]);
      assert.match(request.messages[0].content[0].text,/original-evidence/);
      if(calls===2)assert.match(request.messages[0].content[1].text,/上一候选/);
      yield {type:'text-delta',text:calls===1?'<｜｜DSML｜｜ calls>unavailable</｜｜DSML｜｜ calls>':JSON.stringify({sameTodo:false,reason:'来源不同，保留两个原事项'})};
      yield {type:'finish',reason:{kind:'stop'}};
    },
  }},root,root);
  const result=await host.reviewTodoIdentity({provider:'test',model:'test'} as any,'{"source":"original-evidence"}',new AbortController().signal);
  assert.equal(result.sameTodo,false);assert.equal(calls,2);
  const diagnostic=JSON.parse(await readFile(join(root,'.runtime/model-responses/latest.json'),'utf8'));
  assert.equal(diagnostic.syntaxRetried,true);
  assert.equal(diagnostic.response.sameTodo,false);
});

for(const mode of ['max-tokens','no-finish','transport','cancelled'] as const)
test(`non-JSON correction never retries an incomplete or cancelled model call: ${mode}`,async t=>{
  const root=await mkdtemp(join(tmpdir(),'controller-json-stop-'));t.after(()=>rm(root,{recursive:true,force:true}));let calls=0;
  const abort=new AbortController();
  const host=new DshHost({on(){},tokenMeter:{estimateMessage:()=>1},llm:{
    resolveModelInfo:async()=>({context:{contextWindow:131072}}),stream:async function*(){
      calls++;if(mode==='transport')throw new Error('fixture offline');
      yield {type:'text-delta',text:'<｜｜DSML｜｜ calls>incomplete'};
      if(mode==='cancelled')abort.abort();
      if(mode!=='no-finish')yield {type:'finish',reason:{kind:mode==='max-tokens'?'max-tokens':'stop'}};
    },
  }},root,root);
  await assert.rejects(host.reviewTodoIdentity({provider:'test',model:'test'} as any,'{}',abort.signal));
  assert.equal(calls,1);
});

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
