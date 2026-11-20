import { randomUUID } from "node:crypto";
import { z } from "zod";
import { analyzeSelection, gameModelStatus, MAX_SELECTED, MAX_SUGGESTIONS } from "./game-library-model.js";
import type { GameAnalysis, GameLibraryProjects, GameLibrarySnapshot, GameSource, GameSuggestion } from "./game-library-types.js";
import type { State, Todo, WorkProject } from "./types.js";
import type { Workbench } from "./workbench.js";

const MAX_SOURCES = 100, MAX_ANALYSES = 20;
const MAX_TOTAL_SOURCES = 1000, MAX_TOTAL_ANALYSES = 200;
const text = (max: number) => z.string().trim().min(1).max(max);
const sourceInput = z.object({ category: z.enum(["case", "asset", "news"]), title: text(120), body: text(6000),
  sourceUrl: text(1500).refine(s => {
    if (!/^https?:\/\//i.test(s) || /[\s\\\x00-\x1f]/u.test(s)) return false;
    try { const u = new URL(s); return !u.username && !u.password && !!u.hostname; } catch { return false; }
  }).optional(), assetRef: text(500).optional(),
}).strict();
const ids = (max: number) => z.array(z.uuid()).min(1).max(max).refine(list => new Set(list).size === list.length);
const analyzeInput = z.object({ sourceIds: ids(MAX_SELECTED) }).strict();
const confirmInput = z.object({ analysisId: z.uuid(), suggestionIds: ids(MAX_SUGGESTIONS), confirmed: z.literal(true) }).strict();
const canCollect = (p: WorkProject) => p.target.kind === "local" && !p.controller;
const libraryFor = (s: State, projectId: string): GameLibrarySnapshot =>
  s.gameLibraries?.find(row => row.projectId === projectId) ?? { projectId, sources: [], analyses: [] };

function capacity(s: State, lib: GameLibrarySnapshot, kind: "sources" | "analyses") {
  const sources = kind === "sources";
  if (lib[kind].length >= (sources ? MAX_SOURCES : MAX_ANALYSES))
    throw Error(sources ? "本项目最多保存 100 条资料，请先清理不再使用的来源" : "本项目最多保存 20 次分析，请先清理旧分析");
  const total = (s.gameLibraries ?? []).reduce((n, row) => n + row[kind].length, 0);
  if (total >= (sources ? MAX_TOTAL_SOURCES : MAX_TOTAL_ANALYSES)) throw Error("本机资料库容量已满，请先清理不再使用的资料或分析");
}

// Run inside the workbench mutation queue. The native Todo and its confirmation receipt
// publish in the SAME atomic state file; a failed save never becomes a successful retry.
async function persist(w: Workbench, next: GameLibrarySnapshot, todos: Todo[] = []) {
  const s = w.s, prev = s.gameLibraries;
  const remaining = (prev ?? []).filter(row => row.projectId !== next.projectId);
  s.gameLibraries = next.sources.length || next.analyses.length ? [...remaining, next] : remaining;
  s.todos.push(...todos);
  try { await w.store.save(); }
  catch (error) {
    s.gameLibraries = prev;
    if (todos.length) s.todos = s.todos.filter(t => !todos.includes(t));
    throw error;
  }
}

function toTodo(w: Workbench, project: WorkProject, lib: GameLibrarySnapshot, analysis: GameAnalysis, row: GameSuggestion): Todo {
  const sources = row.sourceIds.map(id => {
    const source = lib.sources.find(s => s.id === id);
    if (!source) throw Error("行动建议的来源已失效，请重新分析");
    const { body, ...reference } = source;
    return { ...reference, excerpt: body.slice(0, 240) };
  });
  return { id: randomUUID(), title: row.title, detail: row.detail, action: "investigate", messageIds: [],
    chatId: `game-library:${project.id}`, senderId: w.s.account!.username, senderName: "小游戏工作台",
    state: "pending", autoAdvance: false, createdAt: Date.now(), projectId: project.id, target: structuredClone(project.target),
    gameLibraryOrigin: { projectId: project.id, analysisId: analysis.id, suggestionId: row.id, sources } };
}

async function confirm(w: Workbench, project: WorkProject, lib: GameLibrarySnapshot, input: z.infer<typeof confirmInput>) {
  const analysis = lib.analyses.find(a => a.id === input.analysisId);
  const created = new Map<GameSuggestion, Todo>();
  const todoIds = input.suggestionIds.map(id => {
    // The Todo retains the receipt after closure, dismissal, or explicit removal of the old analysis.
    const existing = w.s.todos.find(t => t.gameLibraryOrigin?.projectId === project.id &&
      t.gameLibraryOrigin.analysisId === input.analysisId && t.gameLibraryOrigin.suggestionId === id);
    if (existing) return existing.id;
    const row = analysis?.suggestions.find(s => s.id === id);
    if (!analysis || !row || row.todoId) throw Error("分析或所选行动建议已不存在，请刷新后重新选择");
    const todo = toTodo(w, project, lib, analysis, row);
    created.set(row, todo);
    return todo.id;
  });
  if (analysis && created.size) {
    const updated = { ...analysis, suggestions: analysis.suggestions.map(row => created.has(row) ? { ...row, todoId: created.get(row)!.id } : row) };
    await persist(w, { ...lib, analyses: lib.analyses.map(a => a === analysis ? updated : a) }, [...created.values()]);
  }
  return { todoIds };
}

// Reject overlapping analyses in one project rather than submitting duplicate model work.
// Other projects and ordinary state mutations never wait for model I/O.
const active = new WeakMap<Workbench, Set<string>>();
export async function gameLibraryRoute(w: Workbench, route: string, read: boolean, readInput: () => Promise<unknown>) {
  if (!route.startsWith("game-library/")) return;
  w.requireLogin();
  const state = w.s, account = state.account, accountSignal = w.accountSignal;
  const sameAccount = () => {
    if (accountSignal.aborted || w.s !== state || w.s.account !== account) throw Error("工作台身份已变化，请刷新");
  };
  if (route === "game-library/projects" && read) {
    const model = await gameModelStatus(w);
    sameAccount();
    return { projects: state.projects.filter(canCollect).map(({ id, name }) => ({ id, name })), model } satisfies GameLibraryProjects;
  }
  const match = /^game-library\/projects\/([\w-]{1,128})(?:\/(sources|analyses|confirm|remove-source|remove-analysis))?$/.exec(route);
  if (!match || read !== !match[2]) return;
  const [, projectId, action] = match;
  const project = state.projects.find(p => p.id === projectId && canCollect(p));
  if (!project) throw Error("请选择已登记的本地业务项目");
  const target = project.target;
  const current = () => {
    sameAccount();
    if (!state.projects.includes(project) || !canCollect(project) || project.target !== target) throw Error("项目已变化，请刷新");
    return libraryFor(state, projectId);
  };
  if (read) return w.serial(async () => current());
  const input = await readInput();
  if (action === "analyses") {
    const { sourceIds } = analyzeInput.parse(input);
    const lib = current();
    capacity(state, lib, "analyses");
    const sources = sourceIds.map(id => {
      const source = lib.sources.find(s => s.id === id);
      if (!source) throw Error("所选来源不在当前项目，请刷新后重选");
      return source;
    });
    const inFlight = active.get(w) ?? new Set<string>();
    if (inFlight.has(projectId) || inFlight.size >= 3) throw Error("资料分析正在进行，请稍后重试");
    inFlight.add(projectId); active.set(w, inFlight);
    try {
      const { analysis, check } = await analyzeSelection(w, sources, () => {
        const latest = current();
        if (sources.some(s => !latest.sources.includes(s))) throw Error("所选来源已变化，请刷新后重新分析");
      });
      return await w.serial(async () => {
        check();
        const latest = current();
        capacity(state, latest, "analyses");
        await persist(w, { ...latest, analyses: [analysis, ...latest.analyses] });
        return { analysis };
      });
    } finally { inFlight.delete(projectId); }
  }
  return w.serial(async () => {
    const lib = current();
    if (action === "sources") {
      const value = sourceInput.parse(input);
      capacity(state, lib, "sources");
      const source: GameSource = { ...value, id: randomUUID(), createdAt: Date.now() };
      await persist(w, { ...lib, sources: [source, ...lib.sources] });
      return { source };
    }
    if (action === "confirm") return confirm(w, project, lib, confirmInput.parse(input));
    if (action === "remove-analysis") {
      const { analysisId } = z.object({ analysisId: z.uuid() }).strict().parse(input);
      if (!lib.analyses.some(a => a.id === analysisId)) throw Error("该分析不在当前项目");
      await persist(w, { ...lib, analyses: lib.analyses.filter(a => a.id !== analysisId) });
    } else {
      const { sourceId } = z.object({ sourceId: z.uuid() }).strict().parse(input);
      if (!lib.sources.some(s => s.id === sourceId)) throw Error("该来源不在当前项目");
      if (lib.analyses.some(a => a.sourceIds.includes(sourceId))) throw Error("分析仍在引用此来源，请先移除相关分析");
      await persist(w, { ...lib, sources: lib.sources.filter(s => s.id !== sourceId) });
    }
    return { ok: true };
  });
}
