import { randomUUID } from "node:crypto";
import type { CodexNotification } from "./codex-harness.js";
import { codexTerminalInput } from "./codex-terminal-input.js";

type Rpc = (method: string, params: object) => Promise<any>;
type CommandRow = {
  id: string; command: string; cwd: string; processId: string; pid?: number;
  cpuPercent?: number; rssKb?: number;
  startedAt: number; finishedAt?: number; exitCode?: number; text: string; gap: boolean;
  status: "running" | "stopping" | "completed" | "failed" | "killed";
};
export type TerminalRow = CommandRow & { outputLength: number };
type Candidate = { thread: string; itemId: string; row: CommandRow; visible: boolean; listed: boolean; missingSince?: number };
const tailLimit = 16 * 1024;

/** One app-server's terminal roster. Only Codex-confirmed background terminals enter the list. */
export class CodexTerminals {
  private commands = new Map<string, Candidate>();
  private unsupported = false;
  private stops = new Map<string, Promise<boolean>>();
  private reading?: Promise<void>;
  constructor(private rpc: Rpc, private secrets: string[] = []) {}
  private append(row: CommandRow, text: string) {
    const next = row.text + text;
    row.gap ||= next.length > tailLimit;
    row.text = next.slice(-tailLimit);
  }
  accept({ method, params: p }: CodexNotification) {
    if (this.unsupported || !p?.threadId) return;
    const item = p.item, key = p.threadId + "/" + (item?.id ?? p.itemId);
    if (method === "item/started" && item?.source === "unifiedExecStartup" && item.processId && !this.commands.has(key)) {
      this.commands.set(key, { thread: p.threadId, itemId: item.id, visible: false, listed: false, row: {
        id: "codex:" + randomUUID(), processId: item.processId, command: item.command, cwd: item.cwd,
        status: "running", text: "", gap: false, startedAt: p.startedAtMs ?? Date.now(),
      } });
    }
    const command = this.commands.get(key);
    if (!command) return;
    const row = command.row;
    if (method === "item/commandExecution/outputDelta" && typeof p.delta === "string") this.append(row, p.delta);
    if (method === "item/commandExecution/terminalInteraction" && typeof p.stdin === "string" && p.stdin)
      this.append(row, "\n[Codex 输入] " + codexTerminalInput(p.stdin, this.secrets));
    if (method !== "item/completed" || item?.type !== "commandExecution") return;
    if (!command.visible) { this.commands.delete(key); return; }
    row.finishedAt = Date.now();
    row.exitCode = item.exitCode ?? undefined;
    row.status = row.status === "stopping" ? "killed" : item.status === "completed" && !item.exitCode ? "completed" : "failed";
    if (item.aggregatedOutput && !row.text) {
      row.gap = item.aggregatedOutput.length > tailLimit;
      row.text = item.aggregatedOutput.slice(-tailLimit);
    }
    const settled = [...this.commands].filter(([, c]) => c.row.finishedAt !== undefined);
    for (const [old] of settled.slice(0, -32)) this.commands.delete(old);
  }
  private async refresh() {
    const active = [...this.commands.values()].filter(c => c.row.finishedAt === undefined);
    await Promise.all([...new Set(active.map(c => c.thread))].map(async thread => {
      const listed = new Set<Candidate>();
      let cursor: string | null = null;
      do {
        const page = await this.rpc("thread/backgroundTerminals/list", { threadId: thread, cursor, limit: 100 });
        for (const data of page.data) {
          const command = this.commands.get(thread + "/" + data.itemId);
          if (!command || command.row.processId !== data.processId || command.row.finishedAt !== undefined) continue;
          listed.add(command);
          command.visible = true;
          command.row.pid = data.osPid ?? undefined;
          command.row.cpuPercent = data.cpuPercent ?? undefined;
          command.row.rssKb = data.rssKb ?? undefined;
        }
        cursor = page.nextCursor;
      } while (cursor);
      for (const command of active) {
        if (command.thread !== thread || command.row.finishedAt !== undefined) continue;
        command.listed = listed.has(command);
        if (command.listed) delete command.missingSince;
        else if (command.visible) {
          command.missingSince ??= Date.now();
          if (Date.now() - command.missingSince > 30_000) this.commands.delete(thread + "/" + command.itemId);
        }
      }
    }));
  }
  get watching() { return [...this.commands.values()].some(c => c.row.finishedAt === undefined); }
  async list(observedId?: string) {
    this.reading ??= this.refresh().catch(error => {
      if (error.code !== -32601) throw error;
      this.unsupported = true;
      this.commands.clear();
    }).finally(() => { this.reading = undefined; });
    await this.reading;
    const commands = [...this.commands.values()];
    const rows: TerminalRow[] = commands.filter(c => c.visible && (c.listed || c.row.finishedAt !== undefined))
      .map(({ row }) => ({ ...row, text: row.id === observedId ? row.text : "", outputLength: row.text.length }));
    return { rows, watching: this.watching };
  }
  async stop(id: string) {
    const match = [...this.commands.values()].find(c => c.visible && c.row.id === id && c.row.finishedAt === undefined);
    if (!match) return false;
    if (match.row.status === "stopping") return true;
    const pending = this.stops.get(id);
    if (pending) return pending;
    const request = this.terminate(match).finally(() => this.stops.delete(id));
    this.stops.set(id, request);
    return request;
  }
  private async terminate(match: Candidate) {
    await this.list();
    if (!match.listed || match.row.finishedAt !== undefined) return false;
    const ack = await this.rpc("thread/backgroundTerminals/terminate", { threadId: match.thread, processId: match.row.processId });
    if (ack.terminated) {
      if (match.row.finishedAt === undefined) match.row.status = "stopping";
      else match.row.status = "killed";
    }
    return ack.terminated === true;
  }
}
