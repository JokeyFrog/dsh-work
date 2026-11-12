---
status: historical
updated: 2026-11-13
---
# 主控持续运行观察与重试补位缺口

用户要求继续只读观察本机 DSH 的消息整理、事项复核和推荐回复。本轮从 develop 的 7a533397f2c8fce9bc119db46304d665ea0585e5 建立 codex/controller-live-observation-20261113，运行源仍为 ec92e6c76505d6237c6dfeb44f82ce9b68d89b5c，没有重启、配置修改或业务验收发信。

原生活动和两秒状态采样显示复核保持两路在途，推荐两路并轮换；消息多次只有一路，其他同版本失败来源已到重试时间。隔离调用实际 Controller.runMessages/nextMessages/evidenceRetry/WorkPool 后复现：attempted 按整轮保留同版本排除，阻止到期失败来源利用慢任务旁的空位。没有读取真实进程内 attempted，保留实际逐条归因边界。

另捕获推荐“构建回复”195 秒超过 180 秒取消信号预算；真实 DshHost.control 在合成 SDK 不响应取消时也等待流返回，隔离失败确认外层没有独立中止等待的边界，但不据此断言真实单次的网络/SDK 根因。并记录排队数包含 blocked、顶部计时取共享 lastStartedAt 两项展示口径。证据、命令、检查及未修复边界见[持续观察验收](../../../docs/verification/2026-11-13-controller-live-observation.md)。本次只提交观察事实，没有将既有发布通过改写为持续运行全通过。
