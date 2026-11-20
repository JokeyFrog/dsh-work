import { redactLogin, sshEndpoint } from "./controller-credentials.js";
import { controllerAuthority } from "./controller-authority.js";
import { controllerAutoReplyEnabled } from "./controller-reply-policy.js";
import { replyHistory } from "./reply-feedback.js";
import { digest } from "./digest.js";
import { awaitsMergeReview, matchesMergeTarget } from "./merge-state.js";
import type { HikBotInput, Message, State, WorkProject } from "./types.js";
import { controllerMessagePolicies, isTodoBlocked } from "./message-context.js";
import { fitText, type TokenCounter, type ContextComplexity } from "./context-budget.js";

export { digest } from "./digest.js";

export interface MemoryFact {
  fact: string;
  messageIds: string[];
  id?: string;
  key?: string;
  scope?: string;
  createdAt?: number;
  expiresAt?: number;
  status?: "active" | "superseded" | "forgotten";
  replacedBy?: string;
  style?: { dimension: "tone" | "brevity" | "structure" | "wording"; basis: "explicit" | "observed" };
}
export interface NativeEntry {
  id: string;
  role: "user" | "assistant" | "summary";
  text: string;
  time: number;
  input?: boolean;
  sourceIds?: string[];
}
export interface ContextCheckpoint {
  id: string;
  summary: string;
  sourceIds: string[];
  archive: string;
  digest: string;
  createdAt: number;
}
export interface ControllerContextState {
  remoteRounds?: import("./controller-checkpoint.js").ControllerCheckpoint["rounds"];
  retrievalPlans?: Record<string, {at:number; requests:import("./controller-schema.js").ContextRequest[]}>;
  lifecycle?: import("./controller-lifecycle.js").LifecycleState;
  messageRetries?: Record<string, import("./controller-retries.js").EvidenceRetry>;
  selectionCount?: number;
  messageChatOrder?: string[];
  messagePriority?: string[];
  todoPriority?: string[];
  completedRound?: { sourceId: string; sessionId: string; summary: string; record: string; archive: string };
  captureSince?: number;
  completedInputs?: string[];
  styleProcessed?: string[];
  sessions: { id: string; startedAt: number; archivedAt?: number; checkpoint?: ContextCheckpoint; nativeArchivedAt?:number; nativeArchiveRetryAt?:number }[];
  checkpoint?: ContextCheckpoint;
  summaryProgress?: { id: string; offset: number; total: number; updatedAt: number };
  rotation?: { id: string; from: string; to: string; checkpoint: ContextCheckpoint; stage: "prepared" | "created" };
  lastBudget?: { unit: "tokens"; limit: number; ceiling: number; complexity: ContextComplexity; estimated: number; omitted: Record<string, number> };
  maintenanceError?: string;
  maintenanceRetryAt?: number;
}
export function contextState(p: WorkProject): ControllerContextState {
  return p.controller!.context ??= { captureSince: Date.now(), sessions: p.chatSessionId ? [{ id: p.chatSessionId, startedAt: p.createdAt }] : [] };
}
export function activeMemories(facts: MemoryFact[], now = Date.now()) {
  return facts.filter(m => (!m.status || m.status === "active") && (!m.expiresAt || m.expiresAt > now));
}
export function communicationStyle(facts: MemoryFact[]) {
  return activeMemories(facts).filter(m => m.style).map(m => ({
    id: m.id, dimension: m.style!.dimension, basis: m.style!.basis, fact: m.fact,
  }));
}
export function migrateMemories(facts: MemoryFact[]) {
  for (const m of facts) {
    m.id ??= digest([m.fact, m.messageIds]).slice(0, 24);
    m.status ??= "active";
    m.scope ??= "user";
    m.key ??= m.id;
  }
}
export function updateMemories(facts: MemoryFact[], updates: (MemoryFact & { replaces?: string[]; forget?: boolean })[], evidence: Map<string, Message>, owner: string, projects: WorkProject[]) {
  const next = structuredClone(facts); migrateMemories(next);
  for (const update of updates) {
    if (update.key?.startsWith("communication-style:")) throw new Error("表达习惯请通过 communicationStyles 更新");
    if (!update.messageIds.length || update.messageIds.some(id => { const m = evidence.get(id); return !m || (!m.own && m.senderId !== owner); })) throw new Error("工作习惯缺少用户本人证据");
    const scope = update.scope ?? "user";
    if (scope !== "user" && !projects.some(p => !p.controller && p.id === scope)) throw new Error("记忆适用范围无效");
    const replaced = (update.replaces ?? []).map(id => next.find(m => m.id === id && m.scope === scope && m.status === "active"));
    if (replaced.some(m => !m)) throw new Error("记忆替代引用无效");
    const sameKey = update.key ? next.filter(m => m.key === update.key && m.scope === scope && m.status === "active") : [];
    if ([...replaced, ...sameKey].some(m => m?.style)) throw new Error("表达习惯请通过 communicationStyles 更新");
    if (update.forget && !replaced.length && !sameKey.length) throw new Error("忘记记忆需要有效引用");
    const sources = update.messageIds.map(id => evidence.get(id)!);
    const timestamp = Math.max(...sources.map(m => m.time));
    if ([...replaced, ...sameKey].some(m => (m!.createdAt ?? 0) > timestamp)) throw new Error("旧消息不能覆盖较新的工作记忆");
    const id = digest([scope, update.fact, [...update.messageIds].sort(), update.forget ?? false]).slice(0, 24);
    if (next.some(m => m.id === id)) continue;
    if (!update.forget && !replaced.length && next.some(m => m.status === "active" && m.scope === scope && m.fact === update.fact && m.expiresAt === update.expiresAt && (!update.key || m.key === update.key))) continue;
    for (const old of new Set([...replaced, ...sameKey])) { old!.status = update.forget ? "forgotten" : "superseded"; old!.replacedBy = id; }
    next.push({ id, fact: update.fact, messageIds: update.messageIds, key: update.key ?? replaced[0]?.key ?? id, scope, createdAt: timestamp, expiresAt: update.expiresAt, status: update.forget ? "forgotten" : "active" });
  }
  return next;
}
export function relevance(text: string, query: string) {
  const words = query.toLowerCase().match(/[a-z0-9_-]{3,}|[\p{Script=Han}]{2}/gu) ?? [];
  return words.reduce((n, w) => n + Number(text.toLowerCase().includes(w)), 0);
}
// Only traffic submitted to this binding before the incoming message can explain a reply.
function hikbotHistory(s: State, p: WorkProject, scope: HikBotInput) {
  const bot = p.bot;
  if (bot?.mode !== "local" || bot.generation !== scope.generation) return [];
  const cutoff = scope.receivedAt - 7 * 86400000;
  const outgoing = (s.channelNotices ?? []).flatMap(n => {
    const at = n.queuedAt ?? n.createdAt;
    if (n.projectId !== p.id || n.appId !== bot.appId || n.generation !== scope.generation ||
        n.state !== "queued" || n.native || !n.text || at < cutoff || at > scope.receivedAt) return [];
    const target = n.mergeReview;
    const todo = target && s.todos.find(t => t.id === target.todoId);
    if (target && (!todo || isTodoBlocked(s, todo))) return [];
    const tracked = todo && target && matchesMergeTarget(todo, target) ? todo.requestTracking : undefined;
    const mergeReview = target && {
      ...target, projectName: s.projects.find(project => project.id === target.projectId)?.name,
      status: tracked && todo && awaitsMergeReview(todo) ? "awaiting_review" : tracked?.state ?? "superseded",
      hasConflicts: tracked?.hasConflicts,
    };
    return [{ at, role: "assistant", text: redactLogin(n.text).slice(0, 750), mergeReview }];
  });
  // A single relay poll can admit consecutive user messages at the same instant.
  const current = s.messages.findIndex(m => m.id === scope.messageId);
  const incoming = s.messages.filter((m, i) => m.chatId === `bot:${p.id}` &&
    m.hikbotGeneration === scope.generation && m.time >= cutoff &&
    (m.time < scope.receivedAt || m.time === scope.receivedAt && i < current))
    .map(m => ({ at: m.time, role: "user", text: redactLogin(m.text).slice(0, 750),
      ...(m.quote && {quote: {...m.quote, text: m.quote.text && redactLogin(m.quote.text).slice(0, 750),
        imageReading: m.attachment?.reading && redactLogin(m.attachment.reading.detail).slice(0, 750)}}) }));
  return [...outgoing, ...incoming].sort((a,b) => a.at-b.at).slice(-12);
}

export function assembleContext(s: State, p: WorkProject, messages: Message[], history: Message[], conversation: NativeEntry[], budget: { limit: number; ceiling: number; complexity: ContextComplexity; count: TokenCounter }, queryOverride?: string, projects?: { id: string; name: string; description?: string }[], styleSamples: Message[] = [], hikbot?: HikBotInput) {
  const { limit, count } = budget;
  const c = p.controller!, query = queryOverride || messages.map(m => m.text).join("\n") || conversation.slice(-3).map(e => e.text).join("\n");
  const policies=controllerMessagePolicies(s, messages, p.id);
  const linkedIds=new Set(policies.flatMap(policy=>[...policy.updateTodoIds, ...(policy.quotedTodoIds ?? [])]));
  const sources = new Map(s.messages.map(m => [m.id, m]));
  const visible = s.todos.filter(t => !isTodoBlocked(s, t));
  const scores = new Map(visible.map(t => {
    const ids = [...t.messageIds, t.closure?.resolutionMessageId, t.closure?.confirmationMessageId];
    const subject = [t.id, t.title, t.topic].join("\n");
    const detail = [t.detail, ...(t.questions ?? []), ...(t.answers ?? []).map(a => a.text),
      ...ids.map(id => id && sources.get(id)?.text)].join("\n");
    return [t.id, 3 * relevance(subject,query) + relevance(detail,query)];
  }));
  const catalog = projects ?? s.projects.filter(x => !x.controller).map(x => ({ id: x.id, name: x.name, sshLogin: sshEndpoint(x.sshLogin), description: x.profile?.summary, available: x.profile?.available }));
  const channelSource = !messages.length && hikbot && p.bot?.mode === "local" && p.bot.generation === hikbot.generation
    ? s.messages.find(m => m.id === hikbot.messageId && m.chatId === "bot:" + p.id &&
        m.hikbotGeneration === hikbot.generation && m.time === hikbot.receivedAt) : undefined;
  const input = {
    authority: controllerAuthority,
    replyDelivery: controllerAutoReplyEnabled(s) ? "automatic" : "recommendation",
    owner: s.account!.username, now: Date.now(), preferences: c.preferences,
    communicationStyle: communicationStyle(c.memories), styleSamples: [] as (Message & { styleFresh: boolean })[],
    hikbotQuote: channelSource?.quote && {...channelSource.quote, attachment: channelSource.attachment},
    hikbotHistory: hikbot ? [] as ReturnType<typeof hikbotHistory> : undefined,
    newMessages: messages, history: [] as Message[], conversation: [] as NativeEntry[],
    replyHistory: [] as ReturnType<typeof replyHistory>,
    messagePolicies: policies,
    checkpoint: contextState(p).checkpoint ? { id: contextState(p).checkpoint!.id, summary: contextState(p).checkpoint!.summary, archive: contextState(p).checkpoint!.archive, digest: contextState(p).checkpoint!.digest } : undefined,
    existingTodos: [] as object[], todoCandidates: [] as object[], memories: [] as MemoryFact[], workHistory: [] as object[],
    chats: s.chats.filter(chat => messages.some(m => m.chatId === chat.id)).map(({ id, name, kind }) => ({ id, name, kind })),
    projects: catalog.map(x => ({ ...x, description: undefined as string | undefined })),
    omitted: {} as Record<string, number>,
  };
  // Reserve bookkeeping space. Required evidence and explicit preferences are never silently cut.
  if (count(input) > limit - 512) throw new Error("当前输入或固定上下文超过 token 预算，请拆分消息或缩短偏好设置");
  const add = <T>(key: "history" | "conversation" | "existingTodos" | "memories" | "workHistory" | "styleSamples" | "replyHistory", rows: T[]) => {
    const target = input[key] as T[];
    const before = count(input);
    const quota = key === "existingTodos" ? Math.floor(limit * .35) : key === "styleSamples" ? Math.floor(limit * .15) : key === "conversation" ? Math.floor(limit * .2) : key === "memories" ? Math.floor(limit * .2) : limit;
    for (const row of rows) {
      target.push(row);
      if (count(input) > limit - 512 || count(input) - before > quota) { target.pop(); input.omitted[key] = (input.omitted[key] ?? 0) + 1; }
    }
  };
  const remoteRounds = contextState(p).remoteRounds ?? [];
  add("workHistory", remoteRounds.filter(row => !s.blockedChatIds?.includes(row.chatId) && row.time >= (s.chatResumedAt?.[row.chatId] ?? 0) && relevance(row.summary,query)>0)
    .sort((a,b)=>relevance(b.summary,query)-relevance(a.summary,query) || b.time-a.time).slice(0,12));
  const todos = visible
    .map(t => ({ answers:t.answers, questionResolutions:t.questionResolutions, id: t.id, chatId: t.chatId, latestEvidenceAt: Math.max(0, ...t.messageIds.map(id => sources.get(id)?.time ?? 0)), title: t.title, topic: t.topic, state: t.state, closure: t.closure, transitions: t.transitions, projectId: t.projectId, detail: t.detail, steps: t.steps, suggestion: t.suggestion, questions: t.questions, sourceQuestions: t.sourceQuestions, sourceClarification:t.sourceClarification, autoAdvance: t.autoAdvance, feedbackOnly: t.feedbackOnly, deploymentNoticeHistory:t.deploymentNoticeHistory, followupAction: t.followupAction, confirmedProject: t.confirmedProject, clarificationHistory: s.replies.filter(r => r.clarification?.todoId === t.id).slice(-5).map(r => ({ state:r.state, text:r.text, sentAt:r.sentAt, review:r.clarification?.review })), acceptance: t.acceptance, contextComplexity: t.contextComplexity, progression: t.progression, needsClarification: t.needsClarification, messageIds: t.messageIds }));
  // Identity and current content of tracked work are mandatory. The caller can
  // shrink the message batch; it must never mark a follow-up handled without them.
  input.existingTodos.push(...todos.filter(t => linkedIds.has(t.id)));
  if (count(input) > limit - 512) throw new Error("本轮关联待办超过上下文预算，尚未处理，请缩小批次或使用更大容量模型");
  if (hikbot && input.hikbotHistory) {
    // Prefer the latest exchange when the available model context is small.
    const before = count(input), quota = Math.floor(limit * .25);
    for (const entry of hikbotHistory(s, p, hikbot).reverse()) {
      input.hikbotHistory.unshift(entry);
      if (count(input) <= limit - 512 && count(input) - before <= quota) continue;
      input.hikbotHistory.shift();
      input.omitted.hikbotHistory = (input.omitted.hikbotHistory ?? 0) + 1;
    }
  }
  // Durable user preferences must not be starved by a long conversation or a large todo list.
  const facts = activeMemories(c.memories).filter(m => !m.style)
    .sort((a,b) => relevance(b.fact,query) - relevance(a.fact,query));
  const primaryChats = new Set([...messages.map(m => m.chatId), ...todos.filter(t => linkedIds.has(t.id)).map(t => t.chatId)]);
  const primaryScopes = new Set([...todos.filter(t => linkedIds.has(t.id)).map(t => t.projectId),
    ...s.bindings.filter(b => primaryChats.has(b.chatId)).map(b => b.projectId)]);
  add("memories", facts.filter(m => !m.scope || m.scope === "user" || primaryScopes.has(m.scope)));
  const styleProcessed = new Set(contextState(p).styleProcessed ?? []);
  add("styleSamples", styleSamples.map(m => ({ ...m, styleFresh: !styleProcessed.has(digest([m.id, m.text])) })));
  // Project descriptions use remaining tokens after required work and preferences.
  const descriptionBudget = Math.max(0, Math.floor(Math.min(limit * .2, limit - 512 - count(input)) / Math.max(1, catalog.length)) - 24);
  catalog.forEach((project, i) => {
    if (!project.description) return;
    const description = fitText(project.description, descriptionBudget, text => count(JSON.stringify(text)));
    if (description) input.projects[i]!.description = description;
    if (description !== project.description) input.omitted.projectDescriptions = (input.omitted.projectDescriptions ?? 0) + 1;
  });
  // Recent exchanges resolve pronouns; task identity precedes supporting background.
  const summarized = new Set([...(contextState(p).checkpoint?.sourceIds ?? []), ...contextState(p).sessions.flatMap(s => s.checkpoint?.sourceIds ?? [])]);
  const uncovered = conversation.filter(e => !summarized.has(e.id));
  const recent = uncovered.slice(-12);
  const retrieved = uncovered.slice(0,-12).filter(e => relevance(e.text, query)>0).sort((a,b)=>relevance(b.text,query)-relevance(a.text,query)).slice(0,8);
  add("conversation", [...recent.toReversed(), ...retrieved]); input.conversation.sort((a,b)=>a.time-b.time);
  todos.sort((a,b) => scores.get(b.id)! - scores.get(a.id)! ||
    Number(["pending","running"].includes(b.state)) - Number(["pending","running"].includes(a.state)));
  // The mention's surrounding replies precede unrelated optional tasks.
  const recentHistory=new Set(history.slice(-12).map(m=>m.id));
  const focusedHistory=history.filter(m=>recentHistory.has(m.id) || relevance(m.text,query)>0 ||
    messages.some(source=>source.chatId===m.chatId && Math.abs(source.seq-m.seq)<=15));
  input.omitted.unrelatedHistory=history.length-focusedHistory.length;
  add("history", focusedHistory.toReversed()); input.history.reverse();
  const optional=todos.filter(t=>!linkedIds.has(t.id));
  const related=optional.filter(t=>scores.get(t.id)! > 0);
  input.omitted.unrelatedTodos=optional.length-related.length;
  input.omitted.relatedTodos=Math.max(0,related.length-6);
  add("existingTodos", related.slice(0,6));
  // Candidate identities are discovery hints; their bodies and runs are not preloaded.
  const loadedIds=new Set(input.existingTodos.map(t=>(t as {id:string}).id));
  const loaded = todos.filter(t => loadedIds.has(t.id));
  const chats = new Set([...messages.map(m => m.chatId), ...loaded.map(t => t.chatId)]);
  const projectIds = new Set([...loaded.map(t => t.projectId),
    ...s.bindings.filter(b => chats.has(b.chatId)).map(b => b.projectId)]);
  add("memories", facts.filter(m => !!m.scope && m.scope !== "user" && !primaryScopes.has(m.scope) && projectIds.has(m.scope)));
  add("replyHistory", replyHistory(s,[...chats]).reverse());
  input.replyHistory.reverse();
  const candidates=optional.filter(t=>!loadedIds.has(t.id));
  for(const t of candidates.slice(0,12)){
    input.todoCandidates.push({id:t.id,title:t.title,state:t.state,projectId:t.projectId});
    if(count(input)>limit-512){input.todoCandidates.pop();break;}
  }
  input.omitted.todoCandidates=candidates.length-input.todoCandidates.length;
  const runs=s.runs.toSorted((a,b)=>b.createdAt-a.createdAt);
  const currentRuns=[...new Set(s.todos.filter(t=>loadedIds.has(t.id)).flatMap(t=>{
    const run=runs.find(r=>r.id===t.runId && r.todoIds.includes(t.id))??runs.find(r=>r.todoIds.includes(t.id));
    return run?[run]:[];
  }))];
  add("workHistory", currentRuns.slice(0,10).map(r => ({ id:r.id, todoIds:r.todoIds, projectId:r.projectId, state:r.state, error:r.error, result:r.result?.slice(0,2000) })));
  contextState(p).lastBudget = { unit: "tokens", limit, ceiling: budget.ceiling, complexity: budget.complexity, estimated: count(input), omitted: input.omitted };
  return input;
}
