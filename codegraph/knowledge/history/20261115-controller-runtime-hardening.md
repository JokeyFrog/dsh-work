---
status: history
updated: 2026-11-15
---
# 主控输入恢复与通知五项补强

用户要求完整修复前轮分析确认的五项问题。起始基线为 develop `16acf93`，交付前快进整合 `bd5169e`，任务分支 `codex/controller-runtime-hardening-20261115`。接收回执先于正文持久化、恢复丢失交互及代次、原生进展依赖 Bot 和慢投递占据公共队列分别有合成复现。

完整输入和接收回执统一在 ControllerInbox 保存。恢复直接输入复用准入与交互队列，保留通道和答复阶段；稳定原生请求从 DSH 日志核对已完成回合。独立原生记录绑定原会话，通知组有界并发、取消和退避，原始分片顺序及 unknown 收口保留。另补齐迟到原生准入 ACK 的回合归属、已准入输入的保留，以及待答复/待写入目标的归档保护。

当前事实与字段见[运行契约](../../../docs/controller-runtime.md)、[消息回合](../../../docs/controller-message-turn.md)及[网关契约](../../../docs/hikbot-platform-gateway.md)。失败信号、回归结果、安装 SDK 及剩余验证边界见[补强验收](../../../docs/verification/2026-11-15-controller-runtime-hardening.md)。状态格式仍为 v2，新增字段可选；提交与 MR 以本记录所在任务提交及仓库合入记录为准。

本轮未部署或发送真实业务消息。前轮验收原文保持当时的范围。
