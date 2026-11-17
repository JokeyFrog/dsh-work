---
status: historical
updated: 2026-11-17
---
# Windows Codex 环境与统计补齐

从实际 origin/develop `ab6c9f6e38e6c49b165766939980eb67761b9e4d` 建立 `codex/codex-windows-runtime-metrics-20261117`。用户要求按 Windows session 诊断优化运行环境、显示 DSH 原生统计，并增加自动/手动 PowerShell 选择。

设置独立原子持久化；检测实际版本/PSHOME，优先最新稳定版，下一回合切换并 resume 原线程，旧临时终端结束。仅子进程 PATH/Python UTF-8 改变；运行提示放在本轮用户输入之前，不覆盖环境原有 developer instructions 或原生工具。

通过 SSE 旁路计时、原生累计 tokenUsage、持久投影与原生组件装饰恢复完整运行读数。同轮多请求原先只保存最后一次使用量，真实 CLI/SDK 两次合成请求从 360 修为 720 token。重复、resume、fork、迟到子线程与工具耗时分别处理。恢复旧用量进入新轮的反例先红后绿。

事实与验证边界见[验收](../../../docs/verification/2026-11-17-codex-runtime-metrics.md)和[契约](../../../docs/project-harness.md#windows-shell-与运行统计2026-11-17)。本轮本机 CLI 0.169.0 / DSH SDK 0.2.2-rc.2；Windows 桌面未重验，未发布或重载。

实现提交 `bae7daa07c6c0b4b82c5d80b3ca6df4ae6513360` 已推送到任务分支，[MR !138](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/138) 承载 develop 合入；随后只补充交付记录和文档图。全量 1147 项、构建、实际 CLI/SDK、配置浏览器及严格知识图检查均通过。
