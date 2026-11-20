import { z } from "zod";
import type { ControllerCheckpoint } from "./controller-checkpoint.js";

const key = z.string().min(1).max(8192);
export const memoryQuery = z.discriminatedUnion("part", [
  z.object({ part: z.literal("index") }).strict(),
  z.object({ part: z.literal("habits") }).strict(),
  z.object({ part: z.literal("project"), key }).strict(),
  z.object({ part: z.literal("rounds"), search: z.string().max(200), page: z.number().int().positive() }).strict(),
  z.object({ part: z.literal("round"), key }).strict(),
]);

function preview(summary: string, needle: string) {
  const match = needle ? summary.toLowerCase().indexOf(needle) : 0;
  const start = Math.max(0, match - 32);
  const text = summary.slice(start, start + 160).replace(/\s+/g, " ").trim();
  return (start ? "…" : "") + text + (start + 160 < summary.length ? "…" : "");
}

export function browseMemory(data: ControllerCheckpoint, query: z.infer<typeof memoryQuery>, revision: number) {
  switch (query.part) {
    case "index":
      return { part: query.part, revision, projects: data.projects.map(({ key, name, repository }) => repository ? { key, name, repository } : { key, name }),
        habits: data.memories.length, rounds: data.rounds.length, completed: data.triaged.length,
        partial: data.partial && { offset: data.partial.offset, total: data.partial.total } };
    case "project":
      return { part: query.part, text: data.projects.find(row => row.key === query.key)?.memory };
    case "habits":
      return { part: query.part, preferences: data.preferences,
        habits: data.memories.map(({ fact, status, expiresAt }) => ({ fact, status, expiresAt })) };
    case "round":
      return { part: query.part, text: data.rounds.find(row => row.sourceId === query.key)?.summary };
    case "rounds": {
      const needle = query.search.trim().toLowerCase();
      const matches = data.rounds.filter(row => !needle || row.summary.toLowerCase().includes(needle));
      matches.sort((a, b) => b.time - a.time || a.sourceId.localeCompare(b.sourceId));
      const size = 12;
      const pages = Math.max(1, Math.ceil(matches.length / size));
      const page = Math.min(query.page, pages);
      const rows = matches.slice((page - 1) * size, page * size).map(({ sourceId, time, summary }) => ({
        key: sourceId, time, preview: preview(summary, needle),
      }));
      return { part: query.part, total: matches.length, pages, page, rows };
    }
  }
}
export type MemoryQuery = z.infer<typeof memoryQuery>;
export type MemoryResult = ReturnType<typeof browseMemory>;
