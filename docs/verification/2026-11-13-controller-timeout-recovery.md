---
status: evidence
updated: 2026-11-13
---
# 历史整回合超时冻结恢复

承接[重试与取消修复](2026-11-13-controller-retry-timeouts.md)。首次固定版本 8f973fb252ce 重载后的实际核对发现 **1 项**历史复核，累计 **3 次**整回合超时，被旧版标为 evidence / blocked，因而不会进入新的到期重试路径。该发现来自原状态只读采样，没有人工修改业务记录。

本次从 origin/develop 的 8f973fb252cef2ac876bc63a0b383f04b8bb8533 建立 codex/controller-timeout-recovery-20261113，补充精确迁移：仅当 blocked 且错误完整匹配程序自己的“主控回合取证超过 N 分钟，入口保留待处理”时，改为 transient、立即就绪并重置同版本冻结计数；累计 attempts、事件/来源标识和既有证据均保留。解除后不会再次加速正常退避，真正缺少证据的冻结不动。

消息与复核两种恢复入口各新增一项回归，先捕获无法解除旧冻结，再全部通过；同时断言不清除累计次数、不反复提前下一次退避、不解除其他 evidence 冻结。加上既有 848 项，共 **850 项**；完整测试 850/850 与含类型检查的构建均通过。界面实现、模型、并发、发送和授权规则均未变更。

原始回归日志位于同任务忽略目录 `.runtime/verification/controller-retry-timeouts/` 的 recovery 前缀文件；本机历史记录的匿名基线位于主克隆 `.runtime/environment-operations/controller-retry-timeouts-20261113/legacy-timeouts-before.json`。后续固定发布、原记录实际接续与三路自然观察在最终部署记录统一登记。
