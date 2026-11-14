/** UI-only projection of native app-server items. Original items remain in the session log. */
export interface CodexItemState {
  item: any;
  status: "running" | "settled" | "interrupted";
  nativeMessage?: { seq: number; messageId: string; time: number };
}
export function reduceCodexItem(previous: CodexItemState | undefined, event: { method: string; params?: any }): CodexItemState {
  const p = event.params ?? {};
  let item = { ...(previous?.item ?? { id: p.itemId }) };
  let status = previous?.status ?? "running";
  if (event.method === "item/started" || event.method === "item/completed") {
    item = { ...item, ...p.item };
    status = event.method === "item/completed" ? "settled" : "running";
  } else if (event.method === "item/agentMessage/delta") {
    item.type = "agentMessage";
    item.text = (item.text ?? "") + p.delta;
  } else if (event.method === "item/reasoning/summaryTextDelta" || event.method === "item/reasoning/textDelta") {
    item.type = "reasoning";
    const key = event.method.includes("summary") ? "summary" : "content";
    const parts = [...(item[key] ?? [])];
    const index = p.summaryIndex ?? p.contentIndex ?? 0;
    parts[index] = (parts[index] ?? "") + p.delta;
    item[key] = parts;
  } else if (event.method === "item/commandExecution/outputDelta") {
    item.type = "commandExecution";
    item.aggregatedOutput = (item.aggregatedOutput ?? "") + p.delta;
  } else if (event.method === "amr/settled") {
    return { item, status: "settled", nativeMessage: p };
  } else if (event.method === "amr/interrupted" && status === "running") status = "interrupted";
  return { item, status, ...(previous?.nativeMessage ? { nativeMessage: previous.nativeMessage } : {}) };
}

/** The native UI's tool argument reader is presentation-only, never an executor. */
export class CodexToolArgs {
  readonly isSealed = true;
  constructor(private raw: Record<string, any>) {}
  closed() { return true; }
  keys() { return Object.keys(this.raw); }
  refresh() { return false; }
  textPrefix(name: string, limit: number) { return this.text(name)?.slice(0,Math.max(1,Math.floor(limit))); }
  stringExceeds(name: string, limit: number) { return (this.text(name)?.length ?? 0) > Math.max(0,Math.floor(limit)); }
  text(name: string) { const value = this.raw[name]; return typeof value === "string" ? value : undefined; }
  complete(name: string) { return this.has(name); }
  has(name: string) { return Object.hasOwn(this.raw, name); }
  string(name: string) { const value = this.raw[name]; return typeof value === "string" ? value : undefined; }
  number(name: string) { const value = this.raw[name]; return typeof value === "number" ? value : undefined; }
  boolean(name: string) { const value = this.raw[name]; return typeof value === "boolean" ? value : undefined; }
  stringLength(name: string) { return this.string(name)?.length; }
  value(name: string) { return typeof this.raw[name] === "string" ? undefined : this.raw[name]; }
}
