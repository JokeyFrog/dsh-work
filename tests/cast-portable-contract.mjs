// Real built artifact through the production HTTP handler. Never runs a Windows executable.
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { createHandler } from "../src/http.ts";
import { PORTABLE_CAST } from "../src/cast-portable.ts";

const root=await mkdtemp(join(tmpdir(),"portable-cast-contract-"));
const workbench={store:{root},wondercast:{openProjection:()=>assert.fail("must not launch on Host"),downloadAndOpen:()=>assert.fail("must not install on Host")}};
const server=createServer(createHandler(workbench,resolve(".")));
try {
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  const url=`http://127.0.0.1:${server.address().port}/amr-test-work/api/cast/portable-download`;
  assert.equal((await fetch(url)).status,403);
  const response=await fetch(url,{headers:{"X-Hikwork-Client":"1"}});
  assert.equal(response.status,200);
  assert.equal(response.headers.get("Content-Disposition"),'attachment; filename="AmrMeetingCast.exe"');
  const bytes=Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.length,PORTABLE_CAST.bytes);
  assert.equal(createHash("sha256").update(bytes).digest("hex"),PORTABLE_CAST.sha256);
  assert.deepEqual(bytes,await readFile(".runtime/artifacts/AmrMeetingCast.exe"));
  console.log(`PASS: ${bytes.length} original executable bytes served to the browser; SHA256 ${PORTABLE_CAST.sha256}; no Host process started`);
} finally {
  server.closeAllConnections();await new Promise(r=>server.close(r));await rm(root,{recursive:true,force:true});
}
