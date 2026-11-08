---
status: history
updated: 2026-11-08
---
# 主控自动调查和通知重构集成到 develop

从 develop 的 `7a46dfe` 起，按顺序集成人工合入调查和上线通知（`3e5f5d0`）与共享证据判定（`26cd3df`）。源分支另含独立登录改动，因此按本轮两个提交移植，并按 develop 的文档重新导出索引。

主控和插件的本地验证包含 419 项自动化测试、已安装 DSH 的隔离 SDK、浏览器流程和公司 GitLab 只读取证。验证对象、来源提交和复现入口见[集成验收](../../../docs/verification/2026-11-08-controller-refactor-develop.md)。
