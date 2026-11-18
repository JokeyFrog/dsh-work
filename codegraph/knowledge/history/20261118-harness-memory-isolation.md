---
status: historical
updated: 2026-11-18
---
# 主控默认记忆查询与执行底座隔离修正

本轮处理 0.3.6 隔离审查发现的问题。记忆工具按当前账号的安装记录、工作区成员及有效配置启用。Codex 会话按需适配，CLI 选择驱动统计、前端刷新。Work 后置验收，图片按原生输入提交，普通文件显示实际提交路径。

任务分支为 `codex/harness-memory-fixes-20261118`，起点为 develop `5afdfdb3`，主体实现提交为 `fffd35fb`。复核补充了旧授权回执的可信服务地址、安装执行方、历史会话切换及失败验收证据检查。独立目录的真实模型、CLI、SDK 与浏览器验证见[验证记录](../../../docs/verification/2026-11-18-harness-memory-isolation.md)。发布状态按后续版本记录核对。
