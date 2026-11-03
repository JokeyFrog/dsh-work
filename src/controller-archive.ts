import { mkdir, readFile, writeFile, rename, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Message } from "./types.js";
import { digest, relevance } from "./controller-context.js";

// All keys are hashed; model text and external IDs never become filesystem paths.
export class ControllerArchive {
  constructor(private root: string) {}
  async put(kind: "sessions" | "messages" | "checkpoints" | "handoffs", key: string, value: unknown) {
    const directory = join(this.root, "context", kind);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const path = join(directory, digest(key) + ".json");
    const text = JSON.stringify(value, null, 2);
    // Serial controller operations own this archive; publish a complete snapshot atomically.
    await writeFile(path + ".tmp", text, { mode: 0o600 });
    await rename(path + ".tmp", path);
    return { path, digest: digest(value) };
  }
  async searchMessages(query: string, exclude: Set<string>, max = 20): Promise<Message[]> {
    if (!query.trim()) return [];
    const dir = join(this.root, "context", "messages");
    let files: string[];
    try { files = await readdir(dir); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return []; throw e; }
    const found = new Map<string, Message>();
    for (const file of files.filter(f => f.endsWith(".json"))) {
      const rows: Message[] = JSON.parse(await readFile(join(dir,file),"utf8"));
      for (const row of rows) if (!exclude.has(row.id) && relevance(row.text, query)>0) found.set(row.id,row);
      if (found.size > max * 2) {
        const best=[...found.values()].sort((a,b)=>relevance(b.text,query)-relevance(a.text,query)).slice(0,max);
        found.clear(); for(const row of best) found.set(row.id,row);
      }
    }
    return [...found.values()].sort((a,b)=>relevance(b.text,query)-relevance(a.text,query)).slice(0,max);
  }
  async get<T>(kind: string, key: string): Promise<T | undefined> {
    try { return JSON.parse(await readFile(join(this.root,"context",kind,digest(key)+".json"),"utf8")); }
    catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return; throw e; }
  }
}
