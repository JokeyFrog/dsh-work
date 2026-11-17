import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { FileTransfers } from "../src/files.js";
import { createHandler, type RequestAccess } from "../src/http.js";
import type { Workbench } from "../src/workbench.js";

async function fixture(t: any, access?: RequestAccess) {
  const root=await mkdtemp(join(tmpdir(),"browser-files-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  let count=0, afterDownload:()=>void=()=>{};
  const cli={call:async(args:string[])=>{count++;await writeFile(args.at(-1)!,Buffer.from([0,255,20,42]));afterDownload();return {filename:"导出文档.docx"};}};
  const files=new FileTransfers(root,cli as any);
  files.reveal=async()=>assert.fail("browser download must never open a host file");
  const state={account:{username:"owner"}};
  const w={store:{root},s:state,files,requireLogin(){if(!state.account)throw Error("请登录");}} as unknown as Workbench;
  const server=createServer(createHandler(w,resolve("."),access));
  await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));
  t.after(()=>new Promise<void>(r=>{server.closeAllConnections();server.close(()=>r());}));
  const base=`http://127.0.0.1:${(server.address() as any).port}/amr-test-work/api/`;
  return {w,files,base,count:()=>count,afterDownload:(fn:()=>void)=>{afterDownload=fn;}};
}

for(const source of ["im","doc"] as const) {
  test(`browser receives original ${source} bytes and a safe filename; cache and owner isolation remain`,async t=>{
    const f=await fixture(t);
    f.files.register("owner",{key:"fixture",source,fileId:"remote-id",kind:"file",name:"../../测试报告\r\n.md",size:4});
    const read=()=>fetch(f.base+"files/content?key=fixture",{headers:{"X-Hikwork-Client":"1"}});
    let response=await read();
    assert.equal(response.status,200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),Buffer.from([0,255,20,42]));
    assert.match(response.headers.get("content-disposition")!,/^attachment; filename\*=UTF-8''/);
    const filename=decodeURIComponent(response.headers.get("content-disposition")!.split("''")[1]!);
    assert.equal(filename,source==="doc" ? "导出文档.docx" : "测试报告__.md");
    assert.equal(response.headers.get("content-length"),"4");
    response=await read();await response.arrayBuffer();assert.equal(f.count(),1);
    f.w.s.account!.username="other";
    response=await read();assert.equal(response.status,409);assert.match((await response.json()).error,/重新加载/);
  });
}

test("PDF downloads declare the original file type so DSH keeps the .pdf extension",async t=>{
  const f=await fixture(t);
  const name='关于开展“智汇党建·AI赋能”主题征集活动的通知.pdf';
  f.files.register('owner',{key:'pdf',source:'im',fileId:'remote-pdf',kind:'file',name,size:4});
  const response=await fetch(f.base+'files/content?key=pdf',{headers:{'X-Hikwork-Client':'1'}});
  assert.equal(response.status,200);
  assert.equal(response.headers.get('content-type'),'application/pdf');
  assert.equal(decodeURIComponent(response.headers.get('content-disposition')!.split("''")[1]!),name);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),Buffer.from([0,255,20,42]));
});

test("account switch during download cannot deliver the previous account's bytes",async t=>{
  const f=await fixture(t);
  f.files.register("owner",{key:"fixture",source:"im",fileId:"remote-id",kind:"file",name:"a",size:4});
  f.afterDownload(()=>{f.w.s.account!.username="other";});
  const response=await fetch(f.base+"files/content?key=fixture",{headers:{"X-Hikwork-Client":"1"}});
  assert.equal(response.status,409);assert.match((await response.json()).error,/账号已变化/);
});

test("remote Work routes use DSH admission and still require the client marker",async t=>{
  let admitted=0;
  const f=await fixture(t,req=>{admitted++;return req.headers.authorization==="fixture-owner" ? undefined : 401;});
  f.files.register("owner",{key:"fixture",source:"im",fileId:"remote-id",kind:"file",name:"a",size:4});
  const url=f.base+"files/content?key=fixture";
  assert.equal((await fetch(url,{headers:{"X-Hikwork-Client":"1"}})).status,401);
  assert.equal((await fetch(url,{headers:{Authorization:"fixture-owner"}})).status,403);
  const response=await fetch(url,{headers:{Authorization:"fixture-owner","X-Hikwork-Client":"1",Host:"dsh.internal",Origin:"https://dsh.internal"}});
  assert.equal(response.status,200);await response.arrayBuffer();assert.equal(admitted,3);
});
