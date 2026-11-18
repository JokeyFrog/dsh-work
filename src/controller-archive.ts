import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { Message } from "./types.js";
import { digest, relevance } from "./controller-context.js";
import { ArchiveIndex } from "./archive-index.js";

// All keys are hashed; model text and external IDs never become filesystem paths.
export class ControllerArchive {
  constructor(private root: string) {}
  get index() { return new ArchiveIndex(this.root); }
  async put(kind: "sessions" | "messages" | "checkpoints" | "handoffs" | "rounds", key: string, value: unknown) {
    const directory = join(this.root, "context", kind);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const path = join(directory, digest(key) + ".json");
    const text = JSON.stringify(value, null, 2);
    // Serial controller operations own this archive; publish a complete snapshot atomically.
    const temporary = path + "." + randomUUID() + ".tmp";
    await writeFile(temporary, text, { mode: 0o600 });
    await rename(temporary, path);
    if (kind === "sessions") await this.index.invalidateSession(key);
    return { path, digest: digest(value) };
  }
  async searchRounds(query: string) {
    const found: { sourceId: string; chatId: string; summary: string; todoIds: string[]; time: number }[] = [];
    for (const row of await this.index.search("rounds",query.toLowerCase().match(/[a-z0-9_-]{3,}|[\p{Script=Han}]{2}/gu) ?? [])) {
      if (typeof row.summary === "string" && relevance(row.summary, query) > 0)
        found.push({ sourceId: row.sourceId, chatId: row.chatId, summary: row.summary, todoIds: row.todoIds, time: row.time });
    }
    return found.sort((a, b) => relevance(b.summary, query) - relevance(a.summary, query) || b.time - a.time);
  }
  async searchMessages(query: string, exclude: Set<string>, max = 20, scope?: {chatId:string;accept:(m:Message)=>boolean}): Promise<Message[]> {
    if (!query.trim()) return [];
    const found = new Map<string, Message>();
    const rows:Message[]=await this.index.search("messages",query.toLowerCase().match(/[a-z0-9_-]{3,}|[\p{Script=Han}]{2}/gu) ?? [],scope?.chatId);
    for (const row of rows) if (!exclude.has(row.id) && (!scope || scope.accept(row))) found.set(row.id,row);
    return [...found.values()].sort((a,b)=>relevance(b.text,query)-relevance(a.text,query) || b.time-a.time || a.id.localeCompare(b.id)).slice(0,max);
  }
  async get<T>(kind: string, key: string): Promise<T | undefined> {
    try { return JSON.parse(await readFile(join(this.root,"context",kind,digest(key)+".json"),"utf8")); }
    catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return; throw e; }
  }
}
