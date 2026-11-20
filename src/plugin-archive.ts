import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import * as yauzl from "yauzl";
import { UpdateError } from "./github-release-client.js";

/** Extract into an owned, empty staging directory; reject links and cross-platform path aliases. */
export async function extractPlugin(bytes: Buffer, destination: string) {
  const zip = await new Promise<yauzl.ZipFile>((resolve, reject) => yauzl.fromBuffer(bytes,
    { lazyEntries: true, autoClose: false, validateEntrySizes: true, strictFileNames: true }, (error, value) => error || !value ? reject(error ?? Error("ZIP 无效")) : resolve(value)));
  let count = 0, total = 0;
  const seen = new Set<string>();
  try {
    await new Promise<void>((resolve, reject) => {
      zip.once("error", reject); zip.once("end", resolve);
      zip.on("entry", (entry: yauzl.Entry) => { void (async () => {
        const name = entry.fileName, parts = name.replace(/\/$/, "").split("/");
        const mode = entry.externalFileAttributes >>> 16;
        if (++count > 30000 || !name || name.includes("\\") || name.includes(":") || parts.some(p => !p || p === "." || p === ".." || /[. ]$|[<>"|?*\x00-\x1f]/.test(p) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p)) || (mode & 0o170000) === 0o120000)
          throw new UpdateError("UPDATE_ARCHIVE", "更新包包含无效路径或链接，未安装。");
        const key = parts.join("/").toLowerCase();
        if (seen.has(key)) throw new UpdateError("UPDATE_ARCHIVE", "更新包包含重复路径，未安装。");
        seen.add(key);
        total += entry.uncompressedSize;
        if (total > 512 * 1024 * 1024 || entry.uncompressedSize > 120 * 1024 * 1024) throw new UpdateError("UPDATE_SIZE", "更新包解压大小超过允许范围。");
        const file = join(destination, ...parts);
        if (name.endsWith("/")) await mkdir(file, { recursive: true, mode: 0o700 });
        else {
          await mkdir(dirname(file), { recursive: true, mode: 0o700 });
          const stream = await new Promise<NodeJS.ReadableStream>((resolve, reject) => zip.openReadStream(entry, (error, stream) => error || !stream ? reject(error ?? Error("ZIP 无效")) : resolve(stream)));
          const chunks: Buffer[] = []; let length = 0;
          for await (const chunk of stream as AsyncIterable<Buffer>) { length += chunk.length; if (length > entry.uncompressedSize) throw Error("ZIP 文件大小不符"); chunks.push(chunk); }
          if (length !== entry.uncompressedSize) throw Error("ZIP 文件不完整");
          await writeFile(file, Buffer.concat(chunks), { flag: "wx", mode: mode & 0o111 ? 0o700 : 0o600 });
        }
        zip.readEntry();
      })().catch(reject); });
      zip.readEntry();
    });
  } finally { zip.close(); }
}
