import test from "node:test";
import assert from "node:assert/strict";
import { newRequestId } from "../web/request-id.js";

test("browser request IDs remain valid UUIDs when LAN HTTP lacks randomUUID",()=>{
  let reads=0;
  const id=newRequestId({getRandomValues:bytes=>{reads++;bytes.fill(255);return bytes;}});
  assert.match(id,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.equal(reads,1);
  assert.equal(new Set(Array.from({length:10},()=>newRequestId({getRandomValues:bytes=>crypto.getRandomValues(bytes)}))).size,10);
});
