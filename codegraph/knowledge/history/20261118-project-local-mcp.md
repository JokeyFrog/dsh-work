---
status: historical
updated: 2026-11-18
---
# 从项目目录启动的 MCP 验证

以 develop `9958ef9c` 为基线。Codex 的代码图和知识服务已使用本仓目录，Claude Code 此前缺少环境传输入口。 本次在 Claude Code 登记与 Codex 相同的服务。 项目入口为 [Codex](../../../.codex/config.toml) 和 [Claude Code](../../../.mcp.json)。

2026-11-18 从本仓根目录分别启动 Codex 与 Claude Code，使用临时客户端授权调用本地服务。两个客户端查询 `matchingPolicy` 均命中 `src/workbench.ts`，读取项目源映射返回的 SHA-256 均与本地文件一致（前 12 位 `5f1c59d6ba2c`）。

两端通过 `deployment_transfer` 对临时本地文件执行离线 `plan`，均返回 `planned`，核对了文件大小、SHA-256 和 8000 kbit/s 限速。临时目标和文件已清理。

本机原始回执位于 `.runtime/verification/20261118-project-mcp-scope/clients.json`。
