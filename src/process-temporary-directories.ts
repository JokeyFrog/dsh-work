import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";

export async function cleanDeadProcessDirectories(root: string) {
  const entries = await readdir(root, { withFileTypes: true }).catch(error => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  for (const entry of entries) {
    const match = /^(\d+)-[A-Za-z0-9]{6}$/.exec(entry.name);
    if (!entry.isDirectory() || !match) continue;
    try { process.kill(Number(match[1]), 0); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") {
        await rm(join(root, entry.name), {recursive:true, force:true, maxRetries:5, retryDelay:100});
      }
    }
  }
}
