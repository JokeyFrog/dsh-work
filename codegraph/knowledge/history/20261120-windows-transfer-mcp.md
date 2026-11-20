---
status: evidence
---
# DSH 工作台的传输 MCP 首轮启动

2026-11-20，[平台问题 #162](https://iris.hikvision.com.cn/chenzhijie5/amr-intellitest-platform/-/issues/162) 记录了 Windows 临时 uv 启动器在握手前退出。基于 `86417c31`，本项目的 Codex 和 Claude Code 配置都改用 [Home 共享启动入口](https://iris.hikvision.com.cn/chenzhijie5/czj-home/-/merge_requests/1)。Codex 将该服务标为必需，等待握手后建立线程；依赖首次准备较慢时，可在项目根目录运行 `node .agents/skills/environment-operations/scripts/start-transfer.mjs --prepare`。

本机 macOS 分别按两份配置启动 stdio 服务，完成初始化、工具枚举和 `deployment_transfer(plan)`。通过 DSH 插件的执行入口和 Codex CLI 0.169.0 新建项目线程，用回环模型在首轮调用同一工具，均返回 `planned`，SHA-256 与本项目测试文件一致。Windows 原机的更新与重开会话待复核。

4.5 秒握手夹具在 Codex CLI 0.169.0 的可选配置下未进入首轮，设为必需后进入首轮。32 秒夹具在旧插件的 30 秒接口超时处失败；调整线程启动预算后，首轮在约 32.2 秒发出并包含工具。Codex CLI 0.147.0 的 `node --import tsx tests/codex-native-runtime-contract.mjs --slow-mcp` 通过原生工具目录、真实工具调用、线程恢复和分支对照。工作台 1206 项测试及生产构建通过。
