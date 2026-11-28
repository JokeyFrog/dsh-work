export const harnessIds = ["dsh", "codex"] as const;
export type Harness = typeof harnessIds[number];
export const harnessNames = { dsh: "DSH", codex: "Codex CLI" } as const;
export const harnessProtocols = { codex: "Responses" } as const;
export function externalHarness(harness?: Harness): harness is "codex" { return harness === "codex"; }
