function redact(text: string, secrets: string[]) {
  // Error messages may themselves contain an encoded JSON response body.
  const values = secrets.flatMap(value => [value, value.replace(/^Bearer\s+/i, "")])
    .filter(value => value.length >= 4).flatMap(value => [value, JSON.stringify(value).slice(1, -1)])
    .sort((a, b) => b.length - a.length);
  for (const value of values) text = text.split(value).join("[redacted]");
  return text.replace(/(Bearer\s+)[^\s"'\\,}]+/gi, "$1[redacted]")
    .replace(/((?:api[_-]?key|access[_-]?token|authorization|password)\s*["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, "$1[redacted]");
}
const bounded = (text: string, limit: number) => text.length > limit ? text.slice(0, limit) + "…[truncated]" : text;

/** Sanitize error fields without truncating native event envelopes or terminal identities. */
export function codexDiagnosticValue(value: unknown, secrets: string[] = []): any {
  if (value === undefined) return;
  return JSON.parse(JSON.stringify(value, (_key, entry) => typeof entry === "string" ? bounded(redact(entry, secrets), 65536) : entry));
}

/** Keep native diagnostic facts while removing transport credentials before persistence/display. */
export function codexDiagnostic(value: unknown, secrets: string[] = [], limit = 65536): string {
  if (typeof value === "string") {
    try { return bounded(JSON.stringify(codexDiagnosticValue(JSON.parse(value), secrets)), limit); }
    catch { return bounded(redact(value, secrets), limit); }
  }
  return bounded(JSON.stringify(codexDiagnosticValue(value, secrets)) ?? String(value), limit);
}
