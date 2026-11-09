import test from "node:test";
import assert from "node:assert/strict";
import { BotGateway } from "../src/gateway.js";
import { randomUUID } from "node:crypto";

const fence = () => ({ connector_id: randomUUID(), generation: randomUUID(), instance_id: randomUUID() });
const message = { id: randomUUID(), session: "owner", sender: "owner", text: "/task work", unsupported: false };
const until = async (predicate: () => boolean) => {
  const deadline = Date.now() + 2000;
  while (!predicate()) { if (Date.now() > deadline) throw new Error("timed out"); await new Promise(r => setTimeout(r, 5)); }
};

test("relay keeps renewing while processing, retries failed polls and ACKs without duplicate execution", async t => {
  let polls = 0, executions = 0, receipts = 0, accepted = false;
  let release!: () => void;
  const waiting = new Promise<void>(r => { release = r; });
  const bodies: any[] = [];
  const cloud = {request: async (path: string, body?: unknown) => {
    bodies.push(body);
    if (path.endsWith('/polls')) {
      polls++;
      if (polls === 2) throw new Error('network lost');
      return {data:{gateway_online:true,messages:accepted ? [] : [message]}};
    }
    if (path.endsWith('/receipts')) { receipts++; accepted=true; return {data:{acknowledged:true}}; }
    throw new Error(path);
  }};
  const identity = fence();
  const g = new BotGateway(cloud,"channel",identity,async () => { executions++; await waiting; },()=>{},5);
  t.after(()=>g.stop());
  g.start();
  await until(()=>polls >= 4);
  assert.equal(executions,1);
  release();
  await until(()=>receipts===1);
  assert.equal(executions,1);
  assert.ok(bodies.every(b=>b.generation===identity.generation));
});

test("revoked credentials and transferred bindings stop polling and outbound writes", async t => {
  for (const error of [Object.assign(new Error('revoked'),{status:401}), Object.assign(new Error('changed'),{status:409,code:'HIKBOT_BINDING_CHANGED'})]) {
    let requests=0;
    const states:string[]=[];
    const g = new BotGateway({request:async()=>{requests++;throw error;}},"channel",fence(),async()=>{assert.fail('no delivery');},s=>states.push(s),5);
    t.after(()=>g.stop());
    g.start();
    await until(()=>states.includes('failed'));
    await new Promise(r=>setTimeout(r,20));
    assert.equal(requests,1);
    await assert.rejects(g.send('stale'),/尚未连接/);
  }
});

test("lost outbound response reuses the durable reply identity; stop fences pending receive", async t => {
  let sent=0;
  const identities:string[]=[];
  const g=new BotGateway({request:async(path,body:any)=>{
    if(path.endsWith('/polls')) return {data:{gateway_online:true,messages:[]}};
    identities.push(body.key); sent++;
    if(sent===1)throw new Error('reply response lost');
    return {data:{state:'pending'}};
  }},"channel",fence(),async()=>{},()=>{},5);
  t.after(()=>g.stop());g.start();await new Promise(r=>setTimeout(r,5));
  await assert.rejects(g.send('answer','stable-id'),/response lost/);
  await g.send('answer','stable-id');
  assert.deepEqual(identities,['stable-id','stable-id']);
  g.stop();await assert.rejects(g.send('late','stable-id'),/尚未连接/);
});

test('a queued HikBot reply keeps its poll time while earlier messages finish', async t => {
  let clock = 1000;
  t.mock.method(Date,'now',()=>clock);
  const times: number[] = [];
  const messages = [message,{...message,id:'second'}];
  const gateway = new BotGateway({request:async path => path.endsWith('/polls')
    ? {data:{gateway_online:true,messages}} : {data:{}}},'channel',fence(),async (_message, receivedAt)=>{
    times.push(receivedAt);
    clock = 5000;
  },()=>{},60000);
  t.after(()=>gateway.stop());
  gateway.start();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(times,[1000,1000]);
});
