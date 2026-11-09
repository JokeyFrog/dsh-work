---
status: history
updated: 2026-11-09
---
# 关注提醒合入与本机部署

用户明确要求合入 develop 和重载本机 DSH。合并 `d66ae74` 后以 develop 提交 `fa3f42b0fa47` 构建独立发布目录，正常退出并备份旧版数据后完成切换。全部合并测试与 DSH SDK 契约通过，重启后插件启用、工作台可用、通道在线，记录按 ID 保留。真实业务消息轮次与客户端格式尚未单独验收。证据和依赖镜像回退说明见[本机部署验收](../../../docs/verification/2026-11-09-hikbot-attention-deployment.md)。
