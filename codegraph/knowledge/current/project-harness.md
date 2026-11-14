---
status: current
updated: 2026-11-14
---
# 项目执行底座

Work 本地业务项目保存可选 `harness`，默认为 DSH。Codex CLI 同时覆盖项目原生新建/继续对话与派发任务，模型仍来自 DSH 的 Responses 路由，凭据由宿主解析。普通对话跟随项目下一次输入的配置，派发回合冻结底座并持久化至独立会话提示；进程失联的回执保留 unknown。

原生 `llm/stream` 桥接只接管带 SDK `isAgentLoopRequest` 身份的项目回合；模型目录和接口不暴露端点或认证数据。Codex 使用受令牌保护的回环 Responses 转接，工具调用回到 DSH 的作用域、执行器、守卫、审批和日志。无工具任务、调查和代码工作副本限制不变。

来源：[完整契约](../../../docs/project-harness.md)、[桥接器](../../../src/dsh-codex-bridge.ts)、[CLI 适配器](../../../src/codex-harness.ts)、[模型边界](../../../src/dsh-codex-model.ts)、[回环转接](../../../src/codex-relay.ts)、[验收](../../../docs/verification/2026-11-14-project-codex-harness.md)。本轮验证是 Codex CLI 0.147.0 + DSH SDK 0.2.2-rc.2 的隔离模型和浏览器验证，未证明真实第三方网关或已运行 DSH 已加载本轮实现。
