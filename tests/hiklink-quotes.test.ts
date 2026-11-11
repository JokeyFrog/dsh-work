import test from "node:test";
import assert from "node:assert/strict";
import { normalizeMessages } from "../src/hiklink.js";
import { resolveBotQuote } from "../src/gateway.js";

const quote = {chatNo:"im-chat",seqId:4,senderName:"张工",msgType:"image",content:JSON.stringify({fileid:"pic.png",imageSize:123,flag:"RED"})};
const row = {chatNo:"im-chat",seqId:8,senderUid:"owner",msgType:"quote_message",status:"ENABLE",content:JSON.stringify({text:"核对这张图",quoteMessage:quote})};
test("quoted image retains the reply body and fetchable original metadata", () => {
  const m=normalizeMessages([row],"im-chat","owner")[0]!;
  assert.equal(m.text,"核对这张图"); assert.equal(m.quote?.sourceId,"im-chat:4");
  assert.equal(m.attachment?.fileId,"pic.png"); assert.equal(m.attachment?.flag,"RED");
  for (const invalid of [{...quote,chatNo:"other"},{...quote,status:"REVOKED"},{...quote,seqId:9},null]) {
    const broken=normalizeMessages([{...row,content:{text:"我的回复",quoteMessage:invalid}}],"im-chat","owner")[0]!;
    assert.equal(broken.quote?.kind,"unavailable"); assert.equal(broken.text,"我的回复"); assert.equal(broken.attachment,undefined);
  }
});
test("sequence-only robot callback recovers only the bound owner's exact quote", async () => {
  const inbound={id:"receipt",session:"owner",sender:"owner",text:"",unsupported:true,quoteSeq:8};
  const peer={chatType:"HIKLINK_ROBOT",chatBizNo:"robot,owner",chatNo:"im-chat"};
  let candidate=row;
  const calls:string[][]=[];
  const cli={call:async (args:string[])=>{calls.push(args);return {data:args[1]==="chat" ? [peer,{...peer,chatBizNo:"robot2,owner"}] : [candidate]};},login:async()=>{},logout:async()=>{},importToken:async()=>{}};
  const resolved=await resolveBotQuote(cli,"robot","owner",inbound);
  assert.deepEqual(calls[1],["im","messages","--chat-no","im-chat","--begin-seq","8","--end-seq","8"]);
  assert.deepEqual(resolved.quoteMessage,quote); assert.equal(resolved.text,"核对这张图"); assert.equal(resolved.unsupported,false);
  for (candidate of [{...row,senderUid:"other"},{...row,seqId:7},{...row,chatNo:"other"},{...row,content:"broken"}]) {
    assert.equal(await resolveBotQuote(cli,"robot","owner",inbound),inbound);
  }
});
