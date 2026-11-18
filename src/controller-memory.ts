import { z } from "zod";
import type { Workbench } from "./workbench.js";
import { memoryPaused } from "./memory-center.js";
import { digest } from "./digest.js";

export const controllerMemoryServices = {
  wiki: { path: "/mcp", tools: ["wiki_get_guide", "wiki_catalog", "wiki_lines", "wiki_overview", "wiki_search", "wiki_list", "wiki_read", "wiki_status"] },
  skills: { path: "/skill-mcp", tools: ["skill_list", "skill_catalog", "skill_search", "skill_read", "mcp_list_available", "skill_check_updates"] },
} as const;
export const controllerMemoryQuerySchema = z.object({
  service: z.enum(["wiki", "skills"]),
  tool: z.enum(["tools/list", ...controllerMemoryServices.wiki.tools, ...controllerMemoryServices.skills.tools]),
  arguments: z.record(z.string(), z.unknown()).default({}),
}).strict();
export type MemoryEvidence = {
  id: string; service: "wiki" | "skills"; tool: string; arguments: Record<string, unknown>; result: unknown; readAt: number;
};
export const memoryEvidenceId = (row: Omit<MemoryEvidence, "id" | "readAt">) => "memory:" + digest([row.service, row.tool, row.arguments, row.result]);

// Native tools and background evidence requests share the same read-only boundary.
export async function queryControllerMemory(w: Workbench, input: unknown, signal: AbortSignal) {
  const q = controllerMemoryQuerySchema.parse(input), service = controllerMemoryServices[q.service];
  if (q.tool !== "tools/list" && !(service.tools as readonly string[]).includes(q.tool)) throw Error("主控只能使用该 MCP 的查询能力");
  const owner = w.s.account?.username;
  const current = () => {
    signal.throwIfAborted();
    if (!owner || w.s.account?.username !== owner || memoryPaused(w.s)) throw Error("记忆中心查询的账号或运行状态已变化");
  };
  current();
  const result = q.tool === "tools/list"
    ? { tools: (await w.memory.rpc(service.path, "tools/list", {}, signal)).tools.filter((t: { name: string }) => (service.tools as readonly string[]).includes(t.name)) }
    : await w.memory.call(service.path, q.tool, q.arguments, signal);
  current();
  return result;
}

export function wikiDocumentEvidence(rows: MemoryEvidence[]) {
  return rows.filter(row=>row.service==="wiki" && (row.tool==="wiki_read" || row.tool==="wiki_lines") &&
    row.id===memoryEvidenceId(row));
}

export async function readControllerMemoryEvidence(w: Workbench, query: z.infer<typeof controllerMemoryQuerySchema>, signal: AbortSignal): Promise<MemoryEvidence> {
  const result=await queryControllerMemory(w,query,signal);
  return {...query,result,id:memoryEvidenceId({...query,result}),readAt:Date.now()};
}
