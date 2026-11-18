// Prepare a repaired copy using the installed DSH V4 codec. The input is opened read-only.
import { link, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { controllerRecordMessage, controllerRecordType } from "../src/controller-record.js";

export async function controllerSessionRecovery(sdk: string) {
  const source = resolve(sdk, "@deepseek-ai/dsh-session-persistence-jsonl/src");
  const { scanZstdFrames, decompressZstdFrame, compressZstdFrame } = await import(pathToFileURL(join(source, "zstd.ts")).href);
  const { verifyJsonlCurrentGeneration } = await import(pathToFileURL(join(source, "generation.ts")).href);
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  return async (input: string, output: string) => {
    const bytes = await readFile(input);
    const { frames, tornStart } = scanZstdFrames(bytes);
    if (tornStart !== undefined || !frames.length) throw Error("会话压缩帧不完整");
    const chunks: Buffer[] = [];
    const changed: number[] = [];
    let sessionId: string | undefined, prefix = true, count = 0;
    for (const { start, end } of frames) {
      const original = bytes.subarray(start, end);
      const plain = utf8.decode(await decompressZstdFrame(original));
      if (!plain.endsWith("\n")) throw Error("会话记录不完整");
      const lines = plain.slice(0, -1).split("\n");
      if (start === 0) {
        const header = JSON.parse(lines[0]!);
        if (lines.length !== 1 || header.type !== "session" || header.version !== 4 || typeof header.id !== "string")
          throw Error("不支持的会话头");
        if (header.isSeeded || header.parentSession) return [];
        sessionId = header.id;
        chunks.push(original);
        continue;
      }
      count += lines.length;
      if (!prefix) { chunks.push(original); continue; }
      let modified = false;
      for (const [index, line] of lines.entries()) {
        if (!prefix) break;
        const event = JSON.parse(line);
        if (event.surfaceOp === undefined) continue;
        const { surfaceOp, ...rest } = event;
        const record = { ...rest, type: controllerRecordType, ignorable: true };
        if (event.type !== "user/message" || surfaceOp !== "append" || !controllerRecordMessage(record)) {
          prefix = false;
          continue;
        }
        lines[index] = JSON.stringify(record);
        changed.push(event.seq);
        modified = true;
      }
      chunks.push(modified ? await compressZstdFrame(lines.join("\n") + "\n") : original);
    }
    if (!changed.length) return [];
    // V4's verifier checks the event count, surface relationships and a complete cold restore.
    // A compact encoding with a different logical event count is refused.
    const result = Buffer.concat(chunks);
    const temp = await mkdtemp(join(dirname(output), ".controller-recovery-"));
    try {
      const file = join(temp, "session.v4.jsonl.zstd");
      await writeFile(file, result, { mode: 0o600 });
      await verifyJsonlCurrentGeneration(file, "zstd", sessionId, count);
      await link(file, output); // Publish exclusively after verification, including when output equals input.
      return changed;
    } finally { await rm(temp, { recursive: true, force: true }); }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [sdk, input, output] = process.argv.slice(2);
  if (!sdk || !input || !output) throw Error("用法：node --import tsx scripts/recover-controller-session.ts <DSH node_modules> <原日志> <新副本>");
  const recover = await controllerSessionRecovery(sdk);
  console.log(JSON.stringify({ changed: await recover(input, output) }));
}
