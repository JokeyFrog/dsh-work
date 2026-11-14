---
status: historical
updated: 2026-11-14
---
# 项目 Codex CLI 底座

用户要求 Work 项目可在默认 DSH 与 Codex CLI 之间选择，模型继续使用 DSH 已配置的第三方 Responses API；进一步明确派发任务、手动新建及继续对话均需覆盖。

实现采用原生会话入口与 `llm/stream` 扩展点承载 Codex agent 循环，复用 DSH 工具执行与审批。底座和执行模型原子保存，派发任务记录快照。凭据留在宿主的回环转接层，Codex 内置工具被过滤，未取得完成回执的执行保持待核对。

开发分支为 `codex/project-codex-harness-20261114`，起点 `e9a3287372bdc20a397124c56c3d443f9700eb03`；最终提交与合入状态由 Git/MR 及交付说明追溯。完整接口与取舍见[当前契约](../../../docs/project-harness.md)，实际检查和未验证范围见[验收](../../../docs/verification/2026-11-14-project-codex-harness.md)。未执行部署或外部消息发送。
