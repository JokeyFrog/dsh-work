---
status: history
updated: 2026-12-06
---
# 修复 CodeGraph MCP 在线校验启动超时与首轮漏挂缺口

针对新开启会话（`session-3ae5e189`）中 `codegraph` MCP 报 `timed out after 120 seconds` 启动失败问题开展日志溯源与接入补齐。

- **根因证据**：本机 npm 日志（`2026-12-06T04_03_37_919Z-debug-0.log`）确认，`.codex/config.toml` 与 `.mcp.json` 原使用 `npx --yes @colbymchenry/codegraph@1.6.0` 启动时，`_npx` 缓存内记录的 `^1.6.0` 范围使每次会话启动均联网请求 `registry.npmmirror.com` 校验元数据，遇镜像 `ETIMEDOUT` 即耗尽 120 秒预算导致启动失败；同时因缺少 `required = true`，即便未超时也会在首轮首步因 9 秒启动延迟触发 `omitting pending optional MCP server server_name=codegraph`。
- **修复与接入完善**：新增 [scripts/codegraph/start-codegraph.mjs](../../../scripts/codegraph/start-codegraph.mjs) 直接定位本机已缓存的固定版本平台包（`@colbymchenry/codegraph-<platform>-<arch>@1.6.0`）免联网直启并透传 `CODEGRAPH_HOST_PPID`，仅首次缺失时安装至 `.runtime/codegraph/npm` 且在默认镜像超时时自动回退 `https://registry.npmjs.org`；同步更新 [.codex/config.toml](../../../.codex/config.toml)（为 `codegraph` 与 `codegraph-knowledge` 补齐 `required = true`）、[.mcp.json](../../../.mcp.json)、[scripts/codegraph/bootstrap.mjs](../../../scripts/codegraph/bootstrap.mjs)（兼容 Windows 活动守护进程持有 `codegraph.db` 文件锁场景）、[scripts/codegraph/mcp_smoke.py](../../../scripts/codegraph/mcp_smoke.py)（修复 Windows 下 `npx` 子进程启动报错）及 [src/codex-chat-client.ts](../../../src/codex-chat-client.ts)（MCP 失败折叠详情增加 `/mcp reload` 提示）。
- **验证结果**：`start-codegraph.mjs --version` 本地冷调用约 1.6 秒无网络请求；`python scripts/codegraph/mcp_smoke.py` 双服务 stdio 握手与真实工具查询 8.9 秒通过；`scripts/codegraph/test_*.mjs` 98/98、Codex 套件 135/135、`npm run build` 与 `knowledge.mjs audit --strict-all` 全部通过。
