---
status: historical
updated: 2026-11-16
---
# Codex 合入后权限完整性复审

从实际远端 develop cbf7f73c5b0437e92fe2b7509b51e6f9c9bd9ed3 建立 `codex/codex-windows-permission-audit-20261116`。核对 !114 已合入，审查线程/回合权限映射、Windows 路径/原子写入及原验收。用户要求先完成综合评审与当前环境优化，Windows 单独验收。

真实 SDK 发现直接访问 agent.ctx.sandboxPolicy 的 Cordis 作用域错误，改用精确上下文公共 get API，并修正 userQuestions。真实作用域回归先红后绿；MCP 按问题编号/允许范围匹配，所有问答返回后检查取消；退出先 EOF，再有界终止自有进程，Windows 包括 PID 子树。保留受限自动任务、RPC 释放与 unknown 回执。

SDK driver 用真实权限服务及 session 事件覆盖 full/never 写入、read-only/ask 审批取消。新增 CLI 分层矩阵，验证 Skill 正文/脚本、命令、MCP、项目内外读写；0.147.0 和 0.169.0 在本机均通过。Windows 1385、桌面生效、人工问答、整进程树与 NTFS ACL 不据此声明通过。

版本、红绿证据与后续命令见[综合评审](../../../docs/verification/2026-11-16-codex-permission-audit.md)，长期契约见[执行底座](../../../docs/project-harness.md)。原始日志在忽略的 `.runtime/permission-audit/`；本轮不发布、不重载，不修改用户权限或凭据。

实现提交 `cb875ab`；推送前复核远端发现 develop 推进至 `5f0c577d5d7128b01e8e5dd69890cce628b1b6e1`，其差异仅为推荐覆盖部署文档。保留两侧源映射并重导出文档图，生产代码与 1092 项最终验证版本一致。

交付入口为 [MR !117](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/117)，整合提交 `9e8b106`；Windows 剩余验收随综合报告交接。
