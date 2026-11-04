---
status: reference
updated: 2026-11-04
---
# Agent 协作设计入口

2026-11-04 基于 caf57ca / amr-test-work 0.2.0 制作[交互协作图](../../../docs/architecture/agent-collaboration.html)与[独立 SVG](../../../docs/architecture/agent-collaboration.svg)。这是设计阅读入口，不是新增运行契约。

核对事实：主控仅整理与协调，插件校验后使用 Host.start / Cloud.start 派发；本地高匹配度推进与云端人工/规则派发是不同路径。当前云端客户端读取平台对话终态并提供结果链接，不代表结构化业务验收通过。依据[主控契约](../../../docs/controller.md)、[推进契约](../../../docs/controller-progression.md)及 [Cloud 实现](../../../src/cloud.ts)（catalog 128–146 行、start 147–166 行、observe 167–191 行）。

云端通用 Agent 内部结构、统一验收、取消/事件和跨目标依赖编排在页面内明确标为建议。实际本地浏览器证据与未执行项见[验证报告](../../../docs/verification/2026-11-04-agent-collaboration-design.md)。
