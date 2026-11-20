import type { ProjectRepository, WorkProject } from "./types.js";

export interface MemoryProjectRef {
  key: string;
  repository?: ProjectRepository;
}

export function projectKey(project: WorkProject) {
  const t = project.target;
  return t.kind === "cloud" ? JSON.stringify(["cloud", t.projectId, t.agentId])
    : project.memorySourceKey ?? JSON.stringify(["local", project.id]);
}

export function sameRepository(a: ProjectRepository, b: ProjectRepository) {
  if (a.host !== b.host || a.directory !== b.directory) return false;
  if (a.providerId && b.providerId) return a.providerId === b.providerId;
  return a.path === b.path;
}

export function canLinkMemory(project: WorkProject, row: MemoryProjectRef) {
  return !project.controller && project.target.kind === "local" && !project.repositoryChanged &&
    row.key.startsWith('["local",') &&
    (!project.repository || !row.repository || sameRepository(project.repository, row.repository));
}

/** Resolve saved registrations first. A repository inference must be unique on both terminals. */
export function matchProjectMemories<T extends MemoryProjectRef>(projects: WorkProject[], rows: T[]) {
  const locals = projects.filter(p => !p.controller);
  const matches = new Map<string, T>();
  const blocked = new Set<string>();
  const occupied = new Set<string>();
  for (const p of locals) {
    const key = projectKey(p);
    const direct = rows.find(row => row.key === key);
    if (direct) occupied.add(key);
    if (p.repositoryChanged || locals.some(other => other !== p && projectKey(other) === key)) {
      blocked.add(p.id);
    } else if (direct) {
      if (p.target.kind === "local" && !canLinkMemory(p, direct)) blocked.add(p.id);
      else matches.set(p.id, direct);
    }
  }
  for (const p of locals) {
    if (p.target.kind !== "local" || !p.repository || matches.has(p.id) || blocked.has(p.id) || p.memorySourceKey) continue;
    const candidates = rows.filter(row => row.repository && canLinkMemory(p, row));
    const [row] = candidates;
    if (!row) continue;
    const others = locals.some(other => other !== p && other.repository && canLinkMemory(other, row));
    if (candidates.length === 1 && !occupied.has(row.key) && !others) matches.set(p.id, row);
    else blocked.add(p.id);
  }
  return { matches, blocked };
}
