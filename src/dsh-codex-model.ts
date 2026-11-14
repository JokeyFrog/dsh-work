import { z } from "zod";
import type { Assistant } from "./types.js";

// DSH 0.2.2-rc.2: settings directory + live form + authoritative credential seam.
const profileSchema = z.object({
  api: z.literal("openai-responses"),
  baseURL: z.url(),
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
export interface CodexModel {
  model: string;
  baseURL: string;
  headers: Record<string, string>;
  effort?: string;
  contextWindow?: number;
  maxTokens?: number;
  inputModalities?: string[];
}
function parseProfile(entry: any, forms: any[]) {
  if (!entry) return;
  const form = forms.find((s: any) => s.ns === entry.settingsNs);
  let value = form?.value;
  for (const key of entry.settingsPath) value = value?.[key];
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
export function codexProfile(ctx: any, provider: string) {
  const entry = ctx.llm
    .listConfigurableProviders?.()
    .find((p: any) => p.provider === provider);
  if(!entry)return;
  return parseProfile(entry, ctx.settings?.describe() ?? []);
}
export function codexProviders(ctx: any): Set<string> {
  const entries = ctx.llm.listConfigurableProviders?.() ?? [];
  if (!entries.length) return new Set();
  const forms = ctx.settings?.describe() ?? [];
  return new Set(
    entries
      .filter((entry: any) => parseProfile(entry, forms))
      .map((entry: any) => entry.provider),
  );
}
export async function resolveCodexModel(
  ctx: any,
  assistant: Assistant,
): Promise<CodexModel> {
  const profile = codexProfile(ctx, assistant.provider);
  if (!profile)
    throw Error(
      "Codex CLI 仅支持 DSH 中已配置 API 地址的 Responses 协议模型，请重新选择执行模型",
    );
  const selected = await ctx.llm.resolveCallConfig({
    provider: assistant.provider,
    model: assistant.model,
    reasoningEffort: assistant.reasoningEffort,
  });
  const info = await ctx.llm.resolveModelInfo(
    selected.provider,
    selected.model,
  );
  const headers = { ...profile.headers };
  if (profile.apiKeyEnv) {
    const credential = await ctx.credentials.resolve(profile.apiKeyEnv);
    if (!credential?.value)
      throw Error("DSH 模型凭据不可用，请在 DSH 模型设置中更新");
    headers.Authorization = "Bearer " + credential.value;
  }
  // Validate headers here; native fetch errors can otherwise echo a secret value.
  try {
    new Headers(headers);
  } catch {
    throw Error("DSH 模型请求头无效，请检查模型设置");
  }
  const mapping =
    profile.modelOverrides?.[selected.model]?.reasoningEfforts ??
    profile.models?.find((m) => m.id === selected.model)?.reasoningEfforts;
  const effort =
    selected.reasoningEffort === "off"
      ? undefined
      : mapping && typeof mapping === "object"
        ? (mapping[selected.reasoningEffort] ?? undefined)
        : selected.reasoningEffort;
  return {
    model: selected.model,
    baseURL: profile.baseURL.replace(/\/+$/, ""),
    headers,
    effort,
    contextWindow: info.context?.contextWindow,
    maxTokens: info.defaultMaxTokens,
    inputModalities: info.inputModalities,
  };
}
