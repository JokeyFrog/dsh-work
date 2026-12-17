import { findPackageJSON } from "node:module";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import type { Assistant, Harness, Model, ModelProviderFilter } from "./types.js";

// DSH 0.2.2-rc.2: settings directory + live form + authoritative credential seam.
const profileSchema = z.object({
  api: z.enum(["openai-responses", "anthropic-messages"]),
  baseURL: z.url(),
  timeoutMs: z.number().positive().optional(),
  apiKeyEnv: z
    .string()
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
    .optional(),
  headers: z.record(z.string(), z.string()).optional(),
  models: z
    .array(
      z.object({
        id: z.string(),
        reasoningEfforts: z
          .union([
            z.literal(false),
            z.record(z.string(), z.string().nullable()),
          ])
          .optional(),
      }),
    )
    .optional(),
  modelOverrides: z
    .record(
      z.string(),
      z.object({
        reasoningEfforts: z
          .union([
            z.literal(false),
            z.record(z.string(), z.string().nullable()),
          ])
          .optional(),
      }),
    )
    .optional(),
});
export interface DshCatalogModel {
  model: string;
  name?: string;
  contextWindow?: number;
  inputModalities?: string[];
}
export interface CliModel extends DshCatalogModel {
  credentialEnv?: string[];
  provider?: string;
  baseURL: string;
  timeoutMs?: number;
  headers: Record<string, string>;
  effort?: string;
  catalogPeers?: () => Promise<DshCatalogModel[]>;
}
export type CodexModel = CliModel;
type BuiltinModel = { id: string; api: string; baseUrl?: string; thinkingLevelMap?: Record<string, string | null> };
export type BuiltinModels = (provider: string) => readonly BuiltinModel[];

/** Use the ESM export from the same pi-ai installation as the host adapter. */
export async function loadBuiltinModels(adapterEntry: string): Promise<BuiltinModels> {
  const file = findPackageJSON("@earendil-works/pi-ai", pathToFileURL(adapterEntry));
  if (!file) throw Error("缺少 DSH 的 pi-ai 模型目录");
  const pkg = JSON.parse(await readFile(file, "utf8"));
  const target = pkg.exports["./providers/all"] ?? pkg.exports["./providers/*"];
  const entry = typeof target === "string" ? target : target.import;
  const catalog = await import(new URL(entry.replace("*", "all"), pathToFileURL(file)).href);
  return catalog.getBuiltinModels;
}

function parseProfile(value: unknown) {
  const parsed = profileSchema.safeParse(value);
  if (!parsed.success) return;
  const url = new URL(parsed.data.baseURL);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    return;
  return parsed.data;
}
function providerProfiles(entry: any, value: any, builtins?: BuiltinModels) {
  if (value?.api && (value.baseURL !== undefined || value.api !== "anthropic-messages")) {
    const explicit = parseProfile(value);
    return { lookup: (_id?: string) => explicit, models: [] as readonly BuiltinModel[] };
  }
  const models = builtins?.(entry.provider) ?? [];
  const byId = new Map(models.map(model => [model.id, model]));
  const commonApi = models.every(m => m.api === models[0]?.api) ? models[0]?.api : undefined;
  const profiles = new Map<string, ReturnType<typeof parseProfile>>();
  const lookup = (id?: string) => {
    const known = id === undefined ? undefined : byId.get(id);
    const api = value?.api ?? known?.api ?? commonApi ?? (entry.provider === "anthropic" ? "anthropic-messages" : undefined);
    if (api !== "anthropic-messages") return;
    const baseURL = value?.baseURL ?? known?.baseUrl ?? entry.defaultBaseURL ??
      (entry.provider === "anthropic" ? "https://api.anthropic.com" : undefined);
    if (!baseURL) return;
    if (!profiles.has(baseURL)) profiles.set(baseURL, parseProfile({ ...value, api, baseURL }));
    return profiles.get(baseURL);
  };
  return { lookup, models };
}

function settingsValue(entry: any, forms: any[]) {
  let value = forms.find(form => form.ns === entry.settingsNs)?.value;
  for (const key of entry.settingsPath) value = value?.[key];
  return value;
}

function modelDirectory(ctx: any) {
  const providers: any[] = ctx.llm.listConfigurableProviders?.() ?? [];
  return { providers, forms: providers.length ? ctx.settings?.describe() ?? [] : [] };
}

/** Describe protocol membership only. The native directory owns model enumeration and display metadata. */
export function modelMenuProviders(ctx: any, harness: "codex", builtins?: BuiltinModels): ModelProviderFilter[] {
  const api = "openai-responses";
  const { providers, forms } = modelDirectory(ctx);
  const names = new Map<string, string>((ctx.llm.listProviders?.() ?? []).map((p: any) => [p.id, p.name]));
  const filters: ModelProviderFilter[] = [];
  for (const entry of providers) {
    const value = settingsValue(entry, forms);
    if (value != null && (typeof value !== "object" || Array.isArray(value))) continue;
    const { lookup, models } = providerProfiles(entry, value, builtins);
    const includeByDefault = lookup()?.api === api;
    const exceptions = models.filter(m => (lookup(m.id)?.api === api) !== includeByDefault).map(m => m.id);
    if (includeByDefault || exceptions.length)
      filters.push({ provider: entry.provider, name: names.get(entry.provider), includeByDefault, exceptions });
  }
  return filters;
}

/** A shared snapshot for one menu refresh, rebuilt on every admitted turn. */
export function cliProfiles(ctx: any, builtins?: BuiltinModels, { providers, forms } = modelDirectory(ctx)) {
  const routes = new Map<string, ReturnType<typeof providerProfiles>["lookup"]>();
  return (provider: string, model?: string) => {
    let lookup = routes.get(provider);
    if (!lookup) {
      const entry = providers.find(p => p.provider === provider);
      if (!entry) return;
      const value = settingsValue(entry, forms);
      if (value != null && (typeof value !== "object" || Array.isArray(value))) return;
      lookup = providerProfiles(entry, value, builtins).lookup;
      routes.set(provider, lookup);
    }
    return lookup(model);
  };
}

export function codexProfile(ctx: any, provider: string) {
  const profile = cliProfiles(ctx)(provider);
  if (profile?.api === "openai-responses") return profile;
}

export async function resolveCliModel(ctx: any, assistant: Assistant, api: "openai-responses", builtins?: BuiltinModels): Promise<CliModel> {
  const directory = modelDirectory(ctx);
  const profiles = cliProfiles(ctx, builtins, directory);
  const requireProfile = (provider: string, model: string) => {
    const profile = profiles(provider, model);
    if (profile?.api !== api)
      throw Error("Codex CLI 仅支持 DSH 中已配置 API 地址的 Responses 协议模型，请重新选择执行模型");
    return profile;
  };
  let profile = requireProfile(assistant.provider, assistant.model);
  const selected = await ctx.llm.resolveCallConfig({
    provider: assistant.provider,
    model: assistant.model,
    reasoningEffort: assistant.reasoningEffort,
  });
  if (selected.provider !== assistant.provider || selected.model !== assistant.model) profile = requireProfile(selected.provider, selected.model);
  const effectiveModel = selected.model;
  const info = await ctx.llm.resolveModelInfo(selected.provider, effectiveModel);
  const headers = { ...profile.headers };
  if (profile.apiKeyEnv) {
    const credential = await ctx.credentials.resolve(profile.apiKeyEnv);
    if (!credential?.value) throw Error("DSH 模型凭据不可用，请在 DSH 模型设置中更新");
    for (const name of Object.keys(headers)) if (name.toLowerCase() === "authorization") delete headers[name];
    headers.Authorization = "Bearer " + credential.value;
  } else if (/^[a-z][a-z0-9-]*$/.test(selected.provider) &&
      !Object.keys(headers).some(name => /^(authorization|x-api-key|api-key)$/i.test(name))) {
    const entry = directory.providers.find(p => p.provider === selected.provider);
    if (entry && (!entry.defaultBaseURL || URL.parse(entry.defaultBaseURL)?.origin === new URL(profile.baseURL).origin)) {
      const record = await ctx.credentials?.readRecord?.("llm-pi-ai/" + selected.provider);
      if (record?.kind === "grant") throw Error("请为 Codex CLI 配置 DSH API 密钥引用或认证头");
      const ref = !record && entry.defaultBaseURL && entry.nativeAuth?.env?.find((name: string) => name.endsWith("_API_KEY"));
      const key = record?.kind === "api-key" ? record.key : ref && (await ctx.credentials?.resolve?.(ref))?.value;
      if (key) headers.Authorization = "Bearer " + key;
    }
  }
  // Validate headers here; native fetch errors can otherwise echo a secret value.
  try {
    new Headers(headers);
  } catch {
    throw Error("DSH 模型请求头无效，请检查模型设置");
  }
  const mapping =
    profile.modelOverrides?.[effectiveModel]?.reasoningEfforts ??
    profile.models?.find((m) => m.id === effectiveModel)?.reasoningEfforts;
  const effort =
    selected.reasoningEffort === "off"
      ? "none"
      : mapping && typeof mapping === "object"
        ? (mapping[selected.reasoningEffort] ?? undefined)
        : selected.reasoningEffort;
  const { providers, forms } = directory;
  // Resolve peer metadata only when starting an app-server. Turns on a live thread use its loaded catalog.
  const catalogPeers = async () => {
    const peers = new Map<string, string>();
    for (const { provider } of providers) {
      const profile = profiles(provider);
      if (profile?.api !== "openai-responses") continue;
      const ids = [...(profile.models ?? []).map(m => m.id), ...Object.keys(profile.modelOverrides ?? {})];
      for (const id of ids) {
        if (id !== effectiveModel && (!peers.has(id) || provider === selected.provider)) peers.set(id, provider);
      }
    }
    const models: DshCatalogModel[] = [];
    for (const [model, provider] of peers) {
      try {
        const info = await ctx.llm.resolveModelInfo(provider, model);
        models.push({ model, name: info.name, contextWindow: info.context?.contextWindow, inputModalities: info.inputModalities });
      } catch (error) {
        if ((error as { code?: string }).code !== "UNKNOWN_MODEL") throw error;
      }
    }
    return models;
  };
  return {
    provider: selected.provider,
    model: effectiveModel,
    baseURL: profile.baseURL.replace(/\/+$/, ""),
    ...(profile.timeoutMs ? { timeoutMs: profile.timeoutMs } : {}),
    headers,
    effort,
    name: info?.name,
    contextWindow: info?.context?.contextWindow,
    catalogPeers,
    inputModalities: info?.inputModalities,
  };
}

export function resolveCodexModel(ctx: any, assistant: Assistant) {
  return resolveCliModel(ctx, assistant, "openai-responses");
}

export function supportsCliModelCatalog(ctx: any) {
  return typeof ctx.sessionController?.modelCatalog === "function" ||
    typeof ctx.llm?.listProviders === "function" && typeof ctx.llm?.listModels === "function";
}

// `followup` was renamed to `queue` when the Session prompt contract moved to
// the LLM registry. Keep the legacy spelling only on hosts exposing the old
// SessionController model catalog.
export function sessionPromptMode(ctx: any): "followup" | "queue" {
  return typeof ctx.sessionController?.modelCatalog === "function" ? "followup" : "queue";
}

export async function cliModelCatalog(ctx: any, builtins?: BuiltinModels): Promise<Model[]> {
  let groups: { id: string; name?: string; models: Pick<Model, "id" | "name" | "reasoning">[] }[];
  let defaultModel: { provider: string; model: string; reasoningEffort?: string } | undefined;
  if (typeof ctx.sessionController?.modelCatalog === "function") {
    const catalog = await ctx.sessionController.modelCatalog();
    groups = catalog.groups;
    defaultModel = catalog.default;
  } else {
    defaultModel = ctx.get?.("agentDefaultModel")?.currentSelection?.();
    const providers = ctx.llm?.listProviders?.() ?? [];
    groups = await Promise.all(providers.map(async (provider: any) => ({
      id: provider.id,
      name: provider.name,
      models: await Promise.all((await ctx.llm.listModels(provider.id)).map(async (model: any) => {
        let info = model;
        try { info = await ctx.llm.resolveModelInfo(provider.id, model.id); } catch { /* Selection reports unresolved model details. */ }
        return { id: model.id, name: model.name || info.name || model.id, reasoning: info.reasoning };
      })),
    })));
  }
  const profile = cliProfiles(ctx, builtins);
  return groups.flatMap((group) =>
    group.models.map(({ id, name, reasoning }) => {
      const api = profile(group.id, id)?.api;
      const harnesses: Harness[] = ["dsh"];
      if (api === "openai-responses") harnesses.push("codex");
      const isDefault = defaultModel?.provider === group.id && defaultModel.model === id;
      return { provider: group.id, providerName: group.name?.trim() || group.id, id, name, reasoning, harnesses,
        ...(isDefault ? { deploymentDefault: { reasoningEffort: defaultModel?.reasoningEffort } } : {}) };
    }),
  );
}
