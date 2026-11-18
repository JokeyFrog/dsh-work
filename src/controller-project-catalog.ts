import { WorkPool } from "./work-pool.js";
import { controllerAssistant } from "./controller-models.js";
import { digest } from "./controller-context.js";
import { availableProjects, todoInputKey } from "./controller-progression.js";
import { catalogReviewSchema } from "./controller-schema.js";
import type { State, Todo, WorkProject } from "./types.js";
import type { Workbench } from "./workbench.js";

export interface CatalogInput {
  projects: { projectId: string; name: string; sources: string[]; description: string }[];
  todos: { todoId: string; title: string; detail: string; action: string; sources: { id: string; text: string }[] }[];
}

async function catalog(w: Workbench) {
  return (await availableProjects(w)).map(p => ({
    projectId: p.id, name: p.name, sources: p.sources, description: p.description.slice(0, 2000),
  }));
}

function input(state: State, t: Todo, catalogKey: string) {
  const ids = [...new Set([...t.messageIds.slice(0, 3), ...t.messageIds.slice(-3)])];
  const sources = ids.flatMap(id => {
    const m = state.messages.find(m => m.id === id && m.chatId === t.chatId);
    if (!m) return [];
    const text = [m.text, m.quote?.text, m.attachment?.reading?.state === "read" ? m.attachment.reading.detail : ""].filter(Boolean).join("\n");
    return text ? [{ id, text: text.slice(0, 500) }] : [];
  });
  const row = {todoId: t.id, title: t.title, detail: t.detail.slice(0, 750), action: t.action, sources};
  return { t, row, key: digest([catalogKey, todoInputKey(t), row]) };
}

export type CatalogBatch = ReturnType<typeof input>[];

// Only an explicit handoff may reuse an intake recommendation for dispatch.
export async function applyDelegatedCatalogMatches(w: Workbench, todos: Todo[]) {
  const candidates = todos.filter(t => t.catalogReview && t.autoAdvance === true && !t.confirmedProject && !t.projectMatches?.length);
  if (!candidates.length) return;
  // Handoff is valid even when the host cannot currently verify a cached score.
  let catalogKey: string;
  try { catalogKey = digest(await catalog(w)); }
  catch { return; }
  for (const t of candidates) {
    const review = t.catalogReview!;
    if (t.controllerId === w.controller.project?.id && t.state === "pending" && !w.isTodoBlocked(t) &&
        review.key === input(w.s, t, catalogKey).key) t.projectMatches = review.matches;
  }
}

// Catalog reviews are advice on the existing backlog. A review alone never starts a worker.
export async function assessCatalogBatch(w: Workbench, controller: WorkProject, signal: AbortSignal, pool = new WorkPool<CatalogBatch>()) {
  if (!w.host.assessProjectCatalog) return;
  const state = w.s;
  const current = () => !signal.aborted && w.s === state && w.controller.project === controller &&
    !!controller.controller?.enabled && !!state.account && !state.paused;
  const projects = await catalog(w);
  if (!current() || !projects.length) return;
  const known = new Set(projects.map(p => p.projectId));
  const understood = state.projects.filter(p => known.has(p.id) && p.profile?.understanding);
  if (!understood.length) return;
  const cutoff = Math.max(...understood.map(p => p.profile!.updatedAt));
  const catalogKey = digest(projects);
  // A new request can miss intake matching even when the project profiles are current.
  const needsRoute = (t: Todo) => !t.projectMatches?.length &&
    (!t.recommendedProjectId || t.recommendedProjectId === t.catalogReview?.matches[0]?.projectId);
  const eligible = (t: Todo) => t.state === "pending" && t.controllerId === controller.id &&
    t.projectId === controller.id && !t.confirmedProject && t.autoAdvance !== false &&
    (t.createdAt <= cutoff || needsRoute(t)) && !w.isTodoBlocked(t);
  const attempted = new Set<string>();
  const take = () => {
    const due = state.todos.filter(eligible).map(t => input(state, t, catalogKey)).filter(({ t, row, key }) =>
      (t.createdAt <= cutoff || row.sources.length > 0) &&
      !attempted.has(key) && t.catalogReview?.key !== key && !(t.catalogRetry?.key === key && t.catalogRetry.after > Date.now()));
    const first = due[0];
    if (!first) return;
    const attempts = first.t.catalogRetry?.key === first.key ? first.t.catalogRetry.attempts : 0;
    const batch = due.slice(0, attempts > 1 ? 1 : attempts ? 2 : 4);
    for (const row of batch) attempted.add(row.key);
    return batch;
  };
  // Refill either of two request slots from live due work, including new arrivals.
  await pool.run(2, take, assess,
    () => current() && !controller.controller?.pendingConfiguration);

  async function assess(batch: ReturnType<typeof input>[]) {
    try {
      const result = catalogReviewSchema.parse(await w.host.assessProjectCatalog!(controllerAssistant(controller, "review"),
        { projects, todos: batch.map(b => b.row) }, signal));
      const reviews = new Map(result.reviews.map(r => [r.todoId, r.matches]));
      if (reviews.size !== batch.length || result.reviews.length !== batch.length) throw new Error("待办评分数量与本批不一致");
      for (const { row } of batch) {
        const matches = reviews.get(row.todoId);
        if (!matches || new Set(matches.map(m => m.projectId)).size !== matches.length ||
          matches.some(m => !known.has(m.projectId) || m.messageIds.some(id => !row.sources.some(s => s.id === id))))
          throw new Error("项目评分未引用本批项目或已读取的待办来源");
      }
      await w.serial(async () => {
        if (!current() || digest(await catalog(w)) !== catalogKey || !current()) return;
        for (const { t, key } of batch) {
          if (!state.todos.includes(t) || !eligible(t) || input(state, t, catalogKey).key !== key) continue;
          const matches = reviews.get(t.id)!.sort((a, b) => b.score - a.score);
          const previous = t.catalogReview?.matches[0];
          t.catalogReview = { key, at: Date.now(), matches };
          delete t.catalogRetry;
          if (t.autoAdvance === true && !t.projectMatches?.length) t.projectMatches = matches;
          if (!t.projectMatches?.length && (!t.recommendedProjectId || t.recommendedProjectId === previous?.projectId))
            t.recommendedProjectId = matches[0]?.projectId;
        }
        await w.store.save();
      });
    } catch (error) {
      if (!current()) return;
      for (const { t, key } of batch) {
        if (!state.todos.includes(t) || !eligible(t) || input(state, t, catalogKey).key !== key) continue;
        const attempts = (t.catalogRetry?.key === key ? t.catalogRetry.attempts : 0) + 1;
        t.catalogRetry = { key, attempts, after: Date.now() + Math.min(300000, 30000 * 2 ** Math.min(attempts - 1, 4)) };
      }
      await w.store.save();
      throw error;
    }
  }
}
