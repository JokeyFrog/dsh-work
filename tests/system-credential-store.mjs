// Run locally on Windows or macOS. Each operation uses a new process and a unique temporary entry.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [operation, id, adapter] = process.argv.slice(2);
if (operation) {
  const {systemCredentialEntry} = await import(pathToFileURL(adapter));
  const entry = systemCredentialEntry("amr-test-work.test.system-credential", id);
  if (operation === "delete") await entry.deleteCredential();
  else if (operation === "absent") assert.equal(await entry.getPassword(), null);
  else {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const password = Buffer.concat(chunks).toString("utf8");
    if (operation === "write") await entry.setPassword(password);
    else if (operation === "read") assert.ok(await entry.getPassword() === password, "系统凭据读取不匹配");
    else throw Error("未知验证操作");
  }
} else {
  const entryId = randomUUID();
  const root = resolve(".runtime/system-credentials");
  await mkdir(root, { recursive:true });
  const dir = await mkdtemp(join(root,"test-")), adapter = join(dir,"store.mjs");
  await build({ entryPoints:["src/system-credential-store.ts"], outfile:adapter, platform:"node", format:"esm", bundle:true });
  function run(action, input) {
    const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), action, entryId, adapter], {input, timeout:30000});
    assert.equal(result.status, 0, "系统凭据库操作失败：" + action);
  }
  try {
    for (const value of ["临时 $ " + randomUUID(), randomUUID() + " !"]) {
      run("write", value);
      run("read", value);
    }
  } finally { run("delete"); }
  run("absent");
  await rm(dir, { recursive:true });
  console.log(process.platform, process.arch, "系统凭据新增、跨进程读取、更新和删除通过");
}
