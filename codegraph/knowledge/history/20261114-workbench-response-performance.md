---
status: historical
date: 2026-11-14
---
# 工作台响应性能修复

用户报告工作台响应慢及待办加载等待。任务分支 `codex/workbench-response-performance-20261114` 起于 develop `49207608222f`，后纳入 `38abd2e1e14a` 及文档更新 `57c3140`。源码、回归、契约和本文随本次提交交付，提交及合入以 Git 与 MR 为准。

真实 DSH 0.2.2-rc.2 / `eb0b32cb531c` 的性能采样定位 `readEvidence → allowed → controllerMessagePolicy`。可访问性筛选逐条计算完整待办关联，来源查询嵌套扫描消息，阻塞共享事件循环。实现将准入判断独立，完整关联使用当次来源集合，保留状态和证据边界。

固定副本的 60 条召回由 2243ms 降至 10–11ms，全部 4662 条召回 17ms；含 210 项待办的实际消息搜索路径重放 80ms。五项新回归及最新基线完整 900 项、构建和三项安装 SDK 通过；模拟与真实环境边界、额外检查的失败及原始日志引用见[本轮验收](../../../docs/verification/2026-11-14-workbench-response-performance.md)。本轮尚未安装至真实 DSH，合入和正式加载分别验收。
