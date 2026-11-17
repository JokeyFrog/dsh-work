/** Keep native diagnostic facts while removing transport credentials before persistence/display. */
export function codexDiagnostic(value: unknown, secrets: string[] = [], limit = 65536): string {
  let text = typeof value === "string" ? value : JSON.stringify(value) ?? String(value);
  for (const secret of secrets.flatMap(value => [value, value.replace(/^Bearer\s+/i, "")]).filter(value => value.length >= 4).sort((a,b) => b.length - a.length)) text = text.split(secret).join("[redacted]");
  text = text.replace(/(Bearer\s+)[^\s"'\\,}]+/gi, "$1[redacted]")
    .replace(/((?:api[_-]?key|access[_-]?token|authorization|password)\s*["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, "$1[redacted]");
  return text.length > limit ? text.slice(0, limit) + "…[truncated]" : text;
}
