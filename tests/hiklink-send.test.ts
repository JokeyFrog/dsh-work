import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdir,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {Hiklink} from '../src/hiklink.js';

test('bundled HikLink CLI sends text and actual file bytes through its upload/send protocol',async t=>{
  await mkdir(resolve('.runtime'),{recursive:true});
  const root=await mkdtemp(resolve('.runtime/cli-send-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const seen:{url:URL;body:string}[]=[];
  const server=createServer(async(req,res)=>{
    let body='';for await(const chunk of req)body+=chunk;
    const url=new URL(req.url!,'http://localhost');seen.push({url,body});
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({errcode:0,data:url.pathname.endsWith('/upload')?[{name:'synthetic-file-id',originName:'副本.txt',flag:'BLUE'}]:{seqId:42}}));
  });
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close());
  const env={HIKLINK_TOKEN:'synthetic-token',HIKLINKCLI_BASE_URL:`http://127.0.0.1:${(server.address() as any).port}`};
  const cli=new Hiklink(join(root,'config'),resolve('.'));
  await cli.call(['im','send','--chat-no','private-chat','--content','你好\n--flag=原文'],env);
  assert.equal(seen[0]!.url.searchParams.get('chatNo'),'private-chat');
  assert.equal(seen[0]!.url.searchParams.get('content'),'你好\n--flag=原文');
  const file=join(root,'副本.txt');await writeFile(file,'synthetic attachment bytes');
  await cli.call(['im','send','--chat-no','group-chat','--file',file],env);
  assert.match(seen[1]!.url.pathname,/imfile\/upload$/);
  assert.match(seen[1]!.body,/synthetic attachment bytes/);
  assert.equal(seen[2]!.url.searchParams.get('msgType'),'file');
  assert.equal(seen[2]!.url.searchParams.get('chatNo'),'group-chat');
  assert.equal(JSON.parse(seen[2]!.url.searchParams.get('content')!).name,'副本.txt');
});
