import type { CodexSessionCommand } from "./codex-session-command.js";

export type DirectCodexCommand = Extract<CodexSessionCommand, { name: "mcp" | "skills" | "diff-remote" }>;

export interface DirectCommandContext {
  request: (method: string, params: unknown, timeoutMs?: number) => Promise<any>;
  threadId: string;
  cwd: string;
}

const runtimeLabels: Record<string, string> = {
  ready: "已连接",
  connected: "已连接",
  connecting: "连接中",
  starting: "启动中",
  disconnected: "已断开",
  failed: "启动失败",
};

const authLabels: Record<string, string> = {
  unsupported: "免认证",
  notLoggedIn: "未登录",
  bearerToken: "令牌认证",
  oAuth: "OAuth 已授权",
};

export function formatMcpReport(servers: any[], reloaded: boolean): string {
  const header = reloaded ? "**Codex MCP 服务状态（已重新加载配置）**" : "**Codex MCP 服务状态**";
  if (!servers.length) return header + "\n- 当前未配置任何 MCP 服务。";
  const lines = servers.map(server => {
    const statusText = server?.runtimeStatus ? (runtimeLabels[server.runtimeStatus] ?? String(server.runtimeStatus)) : "按需加载";
    const toolCount = server?.tools && typeof server.tools === "object" ? Object.keys(server.tools).length : 0;
    const authText = server?.authStatus ? (authLabels[server.authStatus] ?? String(server.authStatus)) : "";
    const parts = [statusText, `${toolCount} 个工具`, authText].filter(Boolean);
    const errorSuffix = server?.toolsError ? ` · 错误：${server.toolsError}` : "";
    return `- \`${server?.name ?? "unknown"}\`：${parts.join(" · ")}${errorSuffix}`;
  });
  return [header, ...lines].join("\n");
}

export function formatSkillsReport(entries: any[], reloaded: boolean): string {
  const header = reloaded ? "**Codex 工作区技能（已重新扫描磁盘）**" : "**Codex 工作区技能**";
  const seen = new Set<string>();
  const skills: any[] = [];
  const errors: any[] = [];
  for (const entry of entries ?? []) {
    for (const skill of entry?.skills ?? []) {
      const key = `${skill?.name ?? ""}:${skill?.path ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      skills.push(skill);
    }
    for (const err of entry?.errors ?? []) errors.push(err);
  }
  if (!skills.length && !errors.length) return header + "\n- 当前工作区未检测到技能。";
  const enabled = skills.filter(skill => skill?.enabled !== false);
  const disabled = skills.filter(skill => skill?.enabled === false);
  const lines: string[] = [
    header,
    `- 已启用 ${enabled.length} 项${disabled.length ? `，已禁用 ${disabled.length} 项` : ""}`,
  ];
  for (const skill of enabled.slice(0, 40)) {
    const scope = skill?.scope ? `（${skill.scope}）` : "";
    lines.push(`- \`${skill.name}\`${scope}`);
  }
  if (enabled.length > 40) lines.push(`- 其余 ${enabled.length - 40} 项已启用技能略`);
  for (const err of errors.slice(0, 10)) {
    lines.push(`- 加载异常 \`${err?.path ?? "unknown"}\`：${err?.message ?? "未知错误"}`);
  }
  return lines.join("\n");
}

export function formatDiffRemoteReport(sha: string, diff: string): string {
  const shortSha = sha ? sha.slice(0, 12) : "unknown";
  if (!diff.trim()) return `当前工作区与远端基准提交 \`${shortSha}\` 无差异。`;
  let files = 0;
  let additions = 0;
  let deletions = 0;
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) files++;
    else if (line.startsWith("+") && !line.startsWith("+++")) additions++;
    else if (line.startsWith("-") && !line.startsWith("---")) deletions++;
  }
  return `**远端差异对比**（基准提交 \`${shortSha}\`）：涉及 ${files} 个文件，新增 +${additions} 行 / 删除 -${deletions} 行。`;
}

export async function executeCodexDirectCommand(
  command: DirectCodexCommand,
  ctx: DirectCommandContext,
): Promise<{ report: string; diff?: string }> {
  if (command.name === "mcp") {
    if (command.reload) await ctx.request("config/mcpServer/reload", {});
    const servers: any[] = [];
    let cursor: string | null = null;
    for (let pageIndex = 0; pageIndex < 10; pageIndex++) {
      const page = await ctx.request("mcpServerStatus/list", {
        threadId: ctx.threadId,
        detail: "toolsAndAuthOnly",
        cursor,
      });
      if (Array.isArray(page?.data)) servers.push(...page.data);
      cursor = typeof page?.nextCursor === "string" && page.nextCursor ? page.nextCursor : null;
      if (!cursor) break;
    }
    return { report: formatMcpReport(servers, command.reload) };
  }
  if (command.name === "skills") {
    const response = await ctx.request("skills/list", {
      cwds: [ctx.cwd],
      ...(command.reload ? { forceReload: true } : {}),
    });
    return { report: formatSkillsReport(response?.data ?? [], command.reload) };
  }
  const diffResult = await ctx.request("gitDiffToRemote", { cwd: ctx.cwd });
  const rawDiff = typeof diffResult?.diff === "string" ? diffResult.diff : "";
  const sha = typeof diffResult?.sha === "string" ? diffResult.sha : "";
  return {
    report: formatDiffRemoteReport(sha, rawDiff),
    ...(rawDiff.trim() ? { diff: rawDiff } : {}),
  };
}
