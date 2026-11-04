export type TokenCounter = (value: unknown) => number;
export type ContextComplexity = "simple" | "standard" | "deep";
export const DEFAULT_OUTPUT_TOKENS = 8192;
export function inputBudget(capacity = 32768, output = DEFAULT_OUTPUT_TOKENS) {
  if (!Number.isFinite(capacity) || capacity <= 0 || !Number.isFinite(output) || output < 0)
    throw new Error("模型未声明有效上下文容量或输出预算");
  const limit = Math.floor(capacity * .7) - output - 2048;
  if (limit < 2048) throw new Error("主控模型上下文容量不足，请选择更大容量模型");
  return limit;
}
const levels: ContextComplexity[] = ["simple", "standard", "deep"];
export function contextComplexity(query: string, tasks: { contextComplexity?: ContextComplexity; action?: string; steps?: string[]; questions?: string[]; acceptance?: string[] }[] = []): ContextComplexity {
  let level = /深入|根因|跨(?:模块|项目|服务)|架构|性能回归|多(?:文件|模块)|root cause|cross[- ](?:module|service)/i.test(query) || tasks.length >= 4 ? 2 : 0;
  if (/调查|排查|分析|investigat|debug/i.test(query)) level = Math.max(level, 1);
  for (const t of tasks) {
    level = Math.max(level, levels.indexOf(t.contextComplexity ?? "simple"));
    if (["investigate", "test", "change"].includes(t.action ?? "") || (t.questions?.length ?? 0) > 0 || (t.steps?.length ?? 0) > 1) level = Math.max(level, 1);
    if ((t.steps?.length ?? 0) >= 6 || (t.acceptance?.length ?? 0) >= 6) level = 2;
  }
  return levels[level]!;
}
export function allocateTokens(ceiling: number, complexity: ContextComplexity, demand = 0) {
  // Evidence growth can promote any initial classification without a user setting.
  const fraction = { simple: .35, standard: .6, deep: .85 }[complexity];
  const limit = Math.min(ceiling, Math.max(Math.floor(ceiling * fraction), Math.ceil(demand * 1.2)));
  const effective = limit > ceiling * .6 ? "deep" : limit > ceiling * .35 ? "standard" : complexity;
  return { unit: "tokens" as const, ceiling, limit, complexity: effective as ContextComplexity };
}

/** Keep a Unicode prefix that fits the same counter used for its enclosing request. */
export function fitText(text: string, limit: number, count: TokenCounter) {
  if (count(text) <= limit) return text;
  const chars = Array.from(text);
  let low = 0, high = chars.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (count(chars.slice(0, mid).join("")) <= limit) low = mid;
    else high = mid - 1;
  }
  return chars.slice(0, low).join("");
}
