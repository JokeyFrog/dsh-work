---
status: historical
updated: 2026-11-18
---
# 主控进展先于系统消息造成冷恢复失败

基线为工作台 0.3.8 的 `3ad25c86`。本机验收的失败回合引用了一段旧日志，历史进展占用了 DSH 首个消息位置。工作台改用可忽略的进展事件，沿用原始投递标识和四类读取入口。恢复工具在副本上逐帧处理并使用宿主校验器完整恢复。模型差异另由原空白会话创建时间及持久化选模记录核实。

[复现及验证](../../../docs/verification/2026-11-18-controller-session-recovery.md) · [进展与恢复契约](../../../docs/controller-message-turn.md#主控进展与原生会话恢复)

首版通过 MR !156 合入并在本机修复 3708 个分段。随后真实请求复现暂停启动后主控缺少工具，补丁将当前主控的登记与运行时激活分开。详见[暂停启动回归](../../../docs/verification/2026-11-18-controller-session-recovery.md#暂停启动后的主控首轮)。

MR !157 合入后，本机主控恢复同步后的第一个模型请求携带两个记忆查询工具，两次目录调用成功。重新打开此前完成的 Codex 项目对话时发现最终回复缺少宿主持久化所需的两个字段。新写入和历史副本均纳入原生冷恢复验证。[Codex 旧对话验证](../../../docs/verification/2026-11-18-controller-session-recovery.md#codex-项目旧对话)

MR !158 修复 Codex 回复保存。最终本机加载 baedd4b1d845，原对话在保留原生线程的情况下完成第 2 轮只读查询。主控和 Codex 的实际会话均通过宿主持久化读取器的完整冷恢复。[最终验收](../../../docs/verification/2026-11-18-controller-session-recovery.md#本机最终验收)
