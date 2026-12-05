import { codexProfile } from "./dsh-codex-model.js";

export interface StudioImageConfig {
  openaiApiKey?: string;
  openaiBaseUrl?: string;
  geminiApiKey?: string;
  geminiBaseUrl?: string;
  geminiHeaders?: Record<string, string>;
  geminiModel?: string;
}

export async function resolveCredentialValue(ctx: any, name: string): Promise<string | undefined> {
  try {
    const hit = await ctx?.credentials?.resolve?.(name);
    if (typeof hit?.value === "string" && hit.value.trim()) return hit.value.trim();
    const rec = await ctx?.credentials?.readRecord?.(name);
    if (rec?.kind === "api-key" && typeof rec.key === "string" && rec.key.trim()) return rec.key.trim();
  } catch { /* fall through */ }
  const envVal = process.env[name];
  return typeof envVal === "string" && envVal.trim() ? envVal.trim() : undefined;
}

function fallbackGeminiProfile(ctx: any): {
  baseURL: string;
  apiKeyEnv?: string;
  headers?: Record<string, string>;
  models?: { id: string }[];
} | undefined {
  try {
    if (typeof ctx?.llm?.listConfigurableProviders === "function" && typeof ctx?.settings?.describe === "function") {
      const profile = codexProfile(ctx, "gemini");
      if (profile) return profile;
    }
  } catch { /* fall through */ }
  try {
    const forms = typeof ctx?.settings?.describe === "function" ? ctx.settings.describe() : [];
    for (const form of Array.isArray(forms) ? forms : []) {
      const candidate = form?.value?.providers?.gemini;
      if (!candidate || typeof candidate.baseURL !== "string") continue;
      const url = new URL(candidate.baseURL);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) continue;
      return candidate;
    }
  } catch { /* fall through */ }
  return undefined;
}

export async function resolveStudioImageConfig(ctx?: any): Promise<StudioImageConfig> {
  const openaiApiKey = await resolveCredentialValue(ctx, "OPENAI_API_KEY");
  const openaiBaseUrl = process.env.OPENAI_BASE_URL?.trim() || undefined;

  const profile = fallbackGeminiProfile(ctx);
  const geminiKeyName = profile?.apiKeyEnv || "GEMINI_API_KEY";
  const geminiApiKey = await resolveCredentialValue(ctx, geminiKeyName);
  const geminiBaseUrl = profile?.baseURL?.replace(/\/+$/, "") || process.env.GEMINI_BASE_URL?.trim()?.replace(/\/+$/, "") || undefined;
  const geminiHeaders = profile?.headers && Object.keys(profile.headers).length ? { ...profile.headers } : undefined;
  const configuredModel = process.env.STUDIO_GEMINI_IMAGE_MODEL?.trim()
    || profile?.models?.find(m => typeof m?.id === "string" && /image/i.test(m.id))?.id;

  return {
    openaiApiKey,
    openaiBaseUrl,
    geminiApiKey,
    geminiBaseUrl,
    geminiHeaders,
    geminiModel: configuredModel || "gemini-3.1-flash-image",
  };
}
