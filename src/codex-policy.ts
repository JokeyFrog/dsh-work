export type CodexPolicy = {
  sandbox: "read-only" | "workspace-write" | "danger-full-access";
  approvalPolicy: "never" | "on-request";
  writableRoots?: string[];
};

/** Read the exact Session's native knobs, never a menu label or ambient Codex config. */
export function codexSessionPolicy(agent: any): CodexPolicy {
  // Agent scopes do not inherit the plugin's injected services. Cordis get()
  // resolves optional, active services in that exact scope without a property trap.
  const ctx = agent.ctx;
  const sandboxService = typeof ctx?.get === "function" ? ctx.get("sandboxPolicy") : ctx?.sandboxPolicy;
  const approval = typeof ctx?.get === "function" ? ctx.get("approval") : ctx?.approval;
  const safe: CodexPolicy = { sandbox: "read-only", approvalPolicy: "never" };
  if (typeof sandboxService?.resolve !== "function" || typeof approval?.overrideOf !== "function") return safe;
  const resolved = sandboxService.resolve({ session: agent.session });
  if (!resolved?.mode) return safe;
  const sandbox = resolved.mode;
  if (!["read-only", "workspace-write", "danger-full-access"].includes(sandbox)) throw Error("无法识别当前 DSH 会话的文件权限");
  const approvalMode = approval.overrideOf(agent.session) ?? approval.config?.policy ?? "ask";
  if (!["ask", "never"].includes(approvalMode)) throw Error("无法识别当前 DSH 会话的审批设置");
  // DSH's Windows process executor does not honor additional file-tool roots.
  const roots = sandbox === "workspace-write" && resolved?.workspaceRoot
    ? [resolved.workspaceRoot, ...(process.platform === "win32" ? [] : resolved.additionalWritableRoots ?? [])]
    : undefined;
  return { sandbox, approvalPolicy: approvalMode === "ask" ? "on-request" : "never", ...(roots ? { writableRoots: [...new Set<string>(roots)] } : {}) };
}

export function codexThreadPolicy(policy?: CodexPolicy) {
  return policy ? { sandbox: policy.sandbox, approvalPolicy: policy.approvalPolicy } : {};
}

/** Codex uses a different, tagged sandbox protocol for each new turn. */
export function codexTurnPolicy(policy: CodexPolicy | undefined, cwd: string) {
  if (!policy) return {};
  const sandboxPolicy = policy.sandbox === "danger-full-access" ? { type: "dangerFullAccess" }
    : policy.sandbox === "read-only" ? { type: "readOnly", networkAccess: false }
    : { type: "workspaceWrite", writableRoots: policy.writableRoots ?? [cwd], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false };
  return { approvalPolicy: policy.approvalPolicy, sandboxPolicy };
}
