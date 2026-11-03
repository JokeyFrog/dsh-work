---
status: history
updated: 2026-11-03
---
# 后续回复修复部署

用户明确要求本机升级。部署 35bbe6b，备份旧构建与持久数据，正常退出并重启 DeepSeek Harness 0.2.1-rc.5，保留账号、模型、项目、124 项待办与 66 份会话文件。171 项测试、构建、两项安装 SDK 契约通过；真实 Work 页面可用，主控已恢复自动整理。

[升级验证](../../../docs/verification/2026-11-03-controller-followup-deployment.md)区分安装检查与业务结果：记录时模型仍在运行，原待办后续回复更新尚未验收。未启动 worker、未手工改写事项，无回滚和清理。部署证据在忽略的 environment-operations 目录。
