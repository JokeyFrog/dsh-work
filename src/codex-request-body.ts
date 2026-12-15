import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, open, rm, type FileHandle } from "node:fs/promises";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { join } from "node:path";
import { addAbortSignal, type Readable } from "node:stream";

const memoryLimit = 2 * 1024 * 1024;
const remove = (path: string) => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

export { cleanDeadProcessDirectories as cleanDeadRequestBodies } from "./process-temporary-directories.js";

/** Spill by observed bytes. The key for a spill exists only in the live host. */
export async function captureRequestBody(req: Readable, root: string, signal: AbortSignal) {
  const chunks: Buffer[] = [];
  let size = 0, dir: string | undefined, file: FileHandle | undefined;
  const key = randomBytes(32), nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const dispose = async () => {
    key.fill(0);
    if (dir) await remove(dir).catch(() => {}); // Encrypted leftovers are reaped at the next host startup.
  };
  try {
    for await (const chunk of addAbortSignal(signal, req)) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (!file && size <= memoryLimit) { chunks.push(bytes); continue; }
      if (!file) {
        await mkdir(root, { recursive: true, mode: 0o700 });
        dir = await mkdtemp(join(root, process.pid + "-"));
        file = await open(join(dir, "body"), "wx", 0o600);
        for (const previous of chunks) await file.writeFile(cipher.update(previous));
        chunks.length = 0;
      }
      await file.writeFile(cipher.update(bytes));
    }
    if (!file) return { size, bytes: new Uint8Array(Buffer.concat(chunks)), dispose };
    await file.writeFile(cipher.final());
    const tag = cipher.getAuthTag(), path = join(dir!, "body");
    return { size, stream: () => createReadStream(path).compose(createDecipheriv("aes-256-gcm", key, nonce).setAuthTag(tag)), dispose };
  } catch (error) {
    await file?.close(); file = undefined;
    await dispose();
    throw error;
  } finally { await file?.close(); }
}
