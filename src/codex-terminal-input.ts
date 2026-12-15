import { codexDiagnostic } from "./codex-diagnostics.js";

const inputLimit = 4096, writeLimit = 64;
export function codexTerminalInput(stdin: string, secrets: string[] = []) {
  return codexDiagnostic(stdin, secrets, inputLimit);
}
export function appendCodexTerminalInput(previous: string[] = [], stdin: unknown, secrets: string[] = []) {
  if (typeof stdin !== "string" || !stdin) return previous;
  const writes = [...previous, codexTerminalInput(stdin, secrets)].slice(-writeLimit);
  while (writes.join("").length > inputLimit && writes.length > 1) writes.shift();
  return writes;
}
export function codexTerminalInputText(stdin: string[] = []) {
  return stdin.length ? "Codex 输入：\n" + stdin.join("") : "";
}
