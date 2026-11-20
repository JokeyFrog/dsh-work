import { matchProjectMemories, projectKey } from "./project-memory-match.js";
export { projectKey } from "./project-memory-match.js";
import { gzipSync, gunzipSync } from "node:zlib";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ControllerArchive } from "./controller-archive.js";
import { digest } from "./digest.js";
import { ArchiveIndex } from "./archive-index.js";
import { contextState } from "./controller-context.js";
import { redactLogin } from "./controller-credentials.js";
import type { State, WorkProject } from "./types.js";

const text = z.string(),
  ids = z.array(text),
  timestamp = z.number().nonnegative();
const memory = z.object({
  fact: text,
  messageIds: ids,
  id: text.optional(),
  key: text.optional(),
  scope: text.optional(),
  createdAt: timestamp.optional(),
  expiresAt: timestamp.optional(),
  status: z.enum(["active", "superseded", "forgotten"]).optional(),
  replacedBy: text.optional(),
  style: z
    .object({
      dimension: z.enum(["tone", "brevity", "structure", "wording"]),
      basis: z.enum(["explicit", "observed"]),
    })
    .optional(),
});
const repository = z.object({
  host: z.string().max(320).regex(/^(?:(?:https?|ssh):\/\/)?[a-z0-9.-]+(?::[0-9]+)?$/),
  path: z.string().max(4096).regex(/^[\p{L}\p{N}_.-]+(?:\/[\p{L}\p{N}_.-]+)+$/u),
  directory: z.string().max(4096).refine(s => !/[\\\x00-\x1f]/.test(s) && (!s || s.split("/").every(p => p && p !== "." && p !== ".."))),
  providerId: z.string().regex(/^(github|gitlab):[1-9]\d{0,18}$/).optional(),
});
const project = z.object({ id: text, name: text, key: text, memory: text, repository: repository.optional() });
const round = z.object({
  sourceId: text,
  chatId: text,
  summary: text,
  todoIds: ids.default([]),
  time: timestamp,
});
const entry = z.object({
  id: text,
  role: z.enum(["user", "assistant", "summary"]),
  text,
  time: timestamp,
  input: z.boolean().optional(),
  sourceIds: ids.optional(),
});
const partial = z.object({
  entries: z.array(entry),
  offset: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  summary: text,
  updatedAt: timestamp,
});
const imageReading = z.object({
  key: text,
  detail: text,
  attemptedAt: timestamp,
});
const schema = z
  .object({
    version: z.literal(1),
    owner: text,
    preferences: text,
    memories: z.array(memory),
    projects: z.array(project),
    rounds: z.array(round),
    triaged: ids,
    completedInputs: ids,
    styleProcessed: ids,
    readImages: z.record(text, imageReading).default({}),
    partial: partial.optional(),
    since: timestamp,
    historyImportedAt: timestamp.optional(),
  })
  .strict();
export type ControllerCheckpoint = z.infer<typeof schema>;

async function summaryInProgress(p: WorkProject) {
  const progress = contextState(p).summaryProgress;
  if (!progress) return;
  const archive = new ControllerArchive(p.assistant.path);
  const original = await archive.get<
    import("./controller-context.js").NativeEntry[]
  >("sessions", "checkpoint:" + progress.id);
  if (!original || digest(original) !== progress.id)
    throw Error("未完成的整理缺少原始检查点");
  const saved = await archive.get<{
    offset: number;
    summary: string;
    digest: string;
  }>("checkpoints", "progress:" + progress.id);
  if (saved && saved.digest !== progress.id)
    throw Error("未完成的整理进度与原文不一致");
  const entries = original.map((e) => ({ ...e, text: redactLogin(e.text) }));
  const changed = entries.some((e, i) => e.text !== original[i]!.text);
  return {
    entries,
    offset: changed ? 0 : (saved?.offset ?? 0),
    total: progress.total,
    summary: changed ? "" : redactLogin(saved?.summary ?? ""),
    updatedAt: progress.updatedAt,
  };
}
export async function captureCheckpoint(
  s: State,
  p: WorkProject,
  prior?: ControllerCheckpoint,
  localBackup = false,
  owner = s.account!.username,
) {
  const c = p.controller!,
    context = contextState(p);
  const projects = new Map(prior?.projects.map((row) => [row.key, row]));
  const scopes = new Map<string, string>();
  const { matches, blocked } = matchProjectMemories(s.projects, prior?.projects ?? []);
  const protectedScopes = new Set<string>();
  const unrestored = new Set<string>();
  for (const item of s.projects.filter((row) => !row.controller)) {
    const key = projectKey(item);
    const remote = matches.get(item.id);
    // Preserve the prior row when there is no unambiguous binding or a new clone
    // hasn't restored its memory yet. Its local template is never authoritative.
    if (!localBackup && (blocked.has(item.id) || (remote && (remote.key !== key || item.memoryRestorePending)))) {
      unrestored.add(item.id);
      const saved = remote ?? projects.get(key);
      if (saved) protectedScopes.add(saved.id);
      continue;
    }
    const id = remote?.id ?? item.id;
    scopes.set(item.id, id);
    projects.set(key, {
      id,
      name: item.name,
      key,
      memory: redactLogin(item.memory),
      repository: item.repository ? { ...item.repository, providerId: item.repository.providerId ?? remote?.repository?.providerId } : remote?.repository,
    });
  }
  const rounds = new Map(prior?.rounds.map((row) => [row.sourceId, row]));
  for (const value of await new ArchiveIndex(
    p.assistant.path,
  ).roundSummaries()) {
    const row = round.parse(value);
    if ((rounds.get(row.sourceId)?.time ?? 0) > row.time) continue;
    rounds.set(row.sourceId, { ...row, summary: redactLogin(row.summary) });
  }
  const checkpoints = [
    ...context.sessions.map((segment) => segment.checkpoint),
    context.checkpoint,
  ];
  for (const checkpoint of checkpoints) {
    if (!checkpoint) continue;
    const sourceId = "session:" + checkpoint.id;
    rounds.set(sourceId, {
      sourceId,
      chatId: "controller",
      time: checkpoint.createdAt,
      summary: redactLogin(checkpoint.summary),
      todoIds: [],
    });
  }
  const readImages = { ...prior?.readImages };
  for (const m of s.messages)
    if (
      m.attachment?.kind === "image" &&
      m.attachment.reading?.state === "read"
    )
      readImages[m.id] = {
        key: m.attachment.key,
        detail: redactLogin(m.attachment.reading.detail),
        attemptedAt: m.attachment.reading.attemptedAt,
      };
  return schema.parse({
    version: 1,
    readImages,
    partial: await summaryInProgress(p),
    owner,
    preferences: redactLogin(c.preferences),
    memories: [
      ...c.memories.flatMap(f => {
        if (f.scope && unrestored.has(f.scope)) return [];
        const scope = f.scope && (scopes.get(f.scope) ?? f.scope);
        if (scope && protectedScopes.has(scope)) return [];
        return [{ ...f, scope, fact: redactLogin(f.fact) }];
      }),
      ...(prior?.memories.filter(f => f.scope && protectedScopes.has(f.scope)) ?? []),
    ],
    projects: [...projects.values()],
    rounds: [...rounds.values()],
    triaged: [...new Set([...(prior?.triaged ?? []), ...s.triaged])],
    completedInputs: context.completedInputs ?? [],
    styleProcessed: context.styleProcessed ?? [],
    since: c.since,
    historyImportedAt: c.historyImportedAt,
  });
}

export function encodeCheckpoint(data: ControllerCheckpoint) {
  const json = Buffer.from(JSON.stringify(data));
  if (json.length > 64 * 1024 ** 2) throw Error("主控记忆超过单份快照容量");
  const bytes = gzipSync(json);
  if (bytes.length > 8 * 1024 ** 2) throw Error("主控记忆压缩后超过 8 MiB");
  return bytes.toString("base64");
}
export function decodeCheckpoint(data: string, owner: string) {
  if (
    typeof data !== "string" ||
    data.length > 4 * Math.ceil((8 * 1024 ** 2) / 3)
  )
    throw Error("主控记忆快照超限");
  const value = schema.parse(
    JSON.parse(
      gunzipSync(Buffer.from(data, "base64"), {
        maxOutputLength: 64 * 1024 ** 2,
      }).toString("utf8"),
    ),
  );
  if (value.owner !== owner) throw Error("主控记忆账号不匹配");
  return value;
}
export async function preserveCheckpoint(s: State, p: WorkProject) {
  const local = await captureCheckpoint(s, p, undefined, true);
  const directory = join(p.assistant.path, "context", "before-cloud-restore");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, digest(local) + ".json.gz");
  try {
    await writeFile(path, gzipSync(JSON.stringify(local)), {
      mode: 0o600,
      flag: "wx",
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}
export function restoreImageReading(
  m: import("./types.js").Message,
  data: ControllerCheckpoint,
) {
  const saved = data.readImages[m.id];
  if (
    saved &&
    m.attachment?.kind === "image" &&
    m.attachment.key === saved.key &&
    !m.attachment.reading
  ) {
    m.attachment.reading = {
      state: "read",
      detail: saved.detail,
      attemptedAt: saved.attemptedAt,
    };
  }
}
async function saveMarkdown(p: WorkProject, value: string) {
  const path = join(p.assistant.path, "MEMORY.md"),
    temp = path + "." + randomUUID() + ".tmp";
  await mkdir(p.assistant.path, { recursive: true, mode: 0o700 });
  await writeFile(temp, value, { mode: 0o600, flag: "wx" });
  try {
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
  p.memory = value;
}
export async function restoreCheckpoint(
  s: State,
  p: WorkProject,
  data: ControllerCheckpoint,
  newBindingsOnly = false,
  owner = s.account?.username,
) {
  if (owner !== data.owner) throw Error("主控记忆账号不匹配");
  const c = p.controller!,
    ctx = contextState(p);
  const scopes = new Map<string, string>();
  const { matches } = matchProjectMemories(s.projects, data.projects);
  const adopted: [WorkProject, string][] = [];
  for (const item of s.projects) {
    const remote = matches.get(item.id);
    if (!remote || (newBindingsOnly && remote.key === projectKey(item) && !item.memoryRestorePending)) continue;
    scopes.set(remote.id, item.id);
    if (item.memory !== remote.memory) await saveMarkdown(item, remote.memory);
    adopted.push([item, remote.key]);
  }
  function recordBindings() {
    for (const [item, key] of adopted) {
      if (item.target.kind === "local" && key !== projectKey(item)) item.memorySourceKey = key;
      delete item.memoryRestorePending;
    }
  }
  if (newBindingsOnly) {
    const targets = new Set(scopes.values());
    c.memories = [
      ...c.memories.filter(f => !f.scope || (!targets.has(f.scope) && !scopes.has(f.scope))),
      ...data.memories.flatMap(f => {
        const scope = f.scope && scopes.get(f.scope);
        return scope ? [{ ...f, scope }] : [];
      }),
    ];
    recordBindings();
    return;
  }
  const memories = data.memories.map((f) => ({
    ...f,
    scope: f.scope && (scopes.get(f.scope) ?? f.scope),
  }));
  await saveMarkdown(
    p,
    JSON.stringify({ preferences: data.preferences, memories }, null, 2),
  );
  if (data.partial) {
    const { entries, offset, total, summary, updatedAt } = data.partial,
      id = digest(entries);
    const archive = new ControllerArchive(p.assistant.path);
    await archive.put("sessions", "checkpoint:" + id, entries);
    await archive.put("checkpoints", "progress:" + id, {
      offset,
      digest: id,
      summary,
    });
    ctx.summaryProgress = { id, offset, total, updatedAt };
  } else delete ctx.summaryProgress;
  c.preferences = data.preferences;
  if (c.pendingConfiguration)
    c.pendingConfiguration.preferences = data.preferences;
  c.memories = memories;
  c.since = data.since;
  c.historyImportedAt = data.historyImportedAt;
  ctx.completedInputs = [...data.completedInputs];
  ctx.styleProcessed = [...data.styleProcessed];
  s.triaged = [...new Set([...data.triaged, ...s.triaged])];
  // Remote summaries are recall evidence. Keep local full-fidelity round archives intact.
  ctx.remoteRounds = data.rounds;
  for (const m of s.messages) restoreImageReading(m, data);
  recordBindings();
}
