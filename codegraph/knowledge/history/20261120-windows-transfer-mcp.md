---
status: evidence
---
# DSH 工作台的传输 MCP 首轮启动

基线 `86417c31` 的两份客户端配置都逐次运行 `uv run`。修复见[平台 #162](https://iris.hikvision.com.cn/chenzhijie5/amr-intellitest-platform/-/issues/162)。

macOS 上按本仓 Codex 和 Claude Code 配置分别执行 `deployment_transfer(plan)`，并通过 DSH 与 Codex CLI 0.169.0 在首轮执行同一工具。三次返回的 SHA-256 均与项目测试文件一致。

4.5 秒握手夹具在 Codex CLI 0.169.0 的可选配置下未进入首轮，设为必需后进入首轮。32 秒夹具在旧插件的 30 秒接口超时处失败；调整线程启动预算后，首轮在约 32.2 秒发出并包含工具。Codex CLI 0.147.0 的 `node --import tsx tests/codex-native-runtime-contract.mjs --slow-mcp` 通过原生工具目录、真实工具调用、线程恢复和分支对照。工作台 1206 项测试及生产构建通过。
