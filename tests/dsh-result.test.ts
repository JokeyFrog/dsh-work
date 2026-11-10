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
