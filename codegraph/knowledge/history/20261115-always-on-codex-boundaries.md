---
status: history
updated: 2026-11-15
---
# 常驻运行与 Codex 边界修复

起因：用户要求吸收常驻 agent 文章，同时解决指定对话中的兼容再审问题。基线 develop `705e16550c4d0701f29713d17deee3f1224ea5c1`，任务分支 `codex/dsh-always-on-runtime`。

取舍：复用消息、生命周期、记忆和授权的数据真相，拆分 ControllerInbox、ControllerOutbox 与 PeriodicTask；不增加新 agent 循环。输入在模型排队前保存，通知有独立唤醒与持久退避，停止不复活定时器。Codex 适配层补齐取消窗口、问题清理、秘密输入、完整表单、路由快照及计划/媒体呈现。

实现见[运行契约](../../../docs/controller-runtime.md)、[执行底座](../../../docs/project-harness.md)、[输入准入](../../../src/controller-inbox.ts)、[投递](../../../src/controller-outbox.ts)和[周期任务](../../../src/periodic-task.ts)。前轮 4 项 P1、6 项 P2 的逐项证据与 941 项回归、生产构建、真实 CLI/SDK、1920×1080 原生组件验证见[本轮验收](../../../docs/verification/2026-11-15-always-on-codex-boundaries.md)。历史再审不重写为当前能力。

本轮不部署、不发送业务消息。实际桌面重载、第三方网关、长期运行与跨平台仍是独立验收边界。提交和 MR 以本文件所在任务提交及仓库合并记录为准。
