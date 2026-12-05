---
status: history
updated: 2026-12-06
---
# Codex CLI 回环连接池韧性修复与 0.171.0 前端能力对齐

针对近期多轮 Codex 会话频繁出现 `502 Bad Gateway` 失败重试（12-05 单日触发 19 次 `1/2` 重试）及 Codex CLI 0.171.0 功能对接缺口开展诊断与补齐。

- **根因定位与连接池修复**：实测 DSH 配置的 `52.192.68.206.sslip.io` 在 Windows 下 IPv4 解析仅 14ms，而默认双栈 `AF_UNSPEC` 因 `AAAA` 查询超时稳定耗时约 11.5 秒，每当步骤间隔超过上游 Nginx Keep-Alive 空闲回收时间，重新建连即撞上 Undici 默认 10 秒 `UND_ERR_CONNECT_TIMEOUT`。新增 [src/codex-upstream-fetch.ts](../../../src/codex-upstream-fetch.ts) 并接入 [src/codex-relay.ts](../../../src/codex-relay.ts)、[src/codex-503.ts](../../../src/codex-503.ts) 与 [src/dsh-codex-model.ts](../../../src/dsh-codex-model.ts)，采用 IPv4 优先 50ms 错峰并发解析、25 秒空闲连接提前回收、陈旧复用套接字单次重放及 `timeoutMs` 透传，冷启动实测降至约 0.9 秒一次成功。
- **0.171.0 协议与前端投影补齐**：升级 [src/codex-install.ts](../../../src/codex-install.ts) 官方安装包 SHA-512 与 [src/codex-protocol.generated.ts](../../../src/codex-protocol.generated.ts) 至 `0.171.0`；在 [src/codex-chat-state.ts](../../../src/codex-chat-state.ts)、[src/codex-chat-client.ts](../../../src/codex-chat-client.ts) 与 [src/codex-header.ts](../../../src/codex-header.ts) 原生展示 `sleep`、`dynamicToolCall`（含内嵌图片）、`subAgentActivity`、`hookPrompt` 与 `mcpAppUi` 资源标识并过滤内部 `functionCallOutput`。
- **会话斜杠命令扩展**：新增 [src/codex-rpc-reports.ts](../../../src/codex-rpc-reports.ts) 并扩展 [src/codex-session-command.ts](../../../src/codex-session-command.ts)、[src/codex-harness.ts](../../../src/codex-harness.ts) 与 [src/dsh-codex-bridge.ts](../../../src/dsh-codex-bridge.ts)，支持免历史检查点直接运行 `/mcp [reload]`、`/skills [reload]` 与 `/diff-remote`（复用原生 Diff 视图且保留真实 `lastTurnId`）。详见[项目执行底座](../../../docs/project-harness.md)与[回归测试](../../../tests/codex-0171-alignment.test.ts)。
- **验证边界**：通过类型检查、全套单测与生产构建、文案校验、CodeGraph 严格审计及本机 `codexRelay` 对 `52.192.68.206.sslip.io` 实测；运行中的 DSH 桌面进程需重新加载或重启插件以使新版 `lib/` 内存实例生效。
