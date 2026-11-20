import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Hiklink, IntegrationError, normalizeMessages } from "../src/hiklink.js";

test("HikLink preserves UTF-8 characters split across child output chunks", async t => {
  const root = await mkdtemp(join(tmpdir(), "hiklink-output-"));
  t.after(() => rm(root, {recursive: true, force: true}));
  const bin = join(root, "vendor/hiklink-cli/bin");
  await mkdir(bin, {recursive: true});
  await writeFile(join(bin, "hiklink.mjs"), `
    import { setTimeout as delay } from "node:timers/promises";
    const fail = process.argv.includes("error");
    const stream = fail ? process.stderr : process.stdout;
    const text = fail ? "未登录" : JSON.stringify({data: [{seqId: 1, content: "@测试员5 收到📩"}]});
    const bytes = Buffer.from(text);
    const offset = bytes.indexOf(Buffer.from(fail ? "登" : "试")) + 2;
    stream.write(bytes.subarray(0, offset));
    await delay(75);
    stream.write(bytes.subarray(offset));
    process.exitCode = fail ? 1 : 0;
  `);
  const cli = new Hiklink(join(root, "config"), root);
  const page = await cli.call(["im", "messages"]);
  assert.equal(normalizeMessages(page, "group", "owner")[0]?.text, "@测试员5 收到📩");
  await assert.rejects(cli.call(["error"]), (error: unknown) =>
    error instanceof IntegrationError && error.kind === "auth");
});
