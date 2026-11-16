---
status: historical
updated: 2026-11-16
---
# 项目通道对话关联与切换

用户确认仅在通道所属项目内选择对话。原普通项目通道由项目助理处理，未固定原生对话；主控使用主控自己的对话。

任务分支 `codex/hikbot-conversation-commands-20261116` 增加 `/bind`、`/switch` 及 `/bind off`。通道内保存活动关联，原始输入回执固定所选对话与稳定请求；原生适配保留模型、工具与 CLI，不借用主控无工具请求路径。项目设置、使用说明和[当前契约](../../../docs/hikbot-platform-gateway.md#普通项目对话关联与切换2026-11-16)同步更新。

代码入口：[通道选择](../../../src/bot-conversations.ts)、[原生续聊](../../../src/dsh-conversations.ts)、[工作台路由](../../../src/workbench.ts)。同时按用户截图将固定 100px 的命令列改为内容宽度，避免 `/bind`、`/switch` 参数折行。

999 项回归、类型检查与构建、两项安装 SDK 契约、九项 1920×1080 浏览器检查和文案检查通过。实际验证、提交和交付状态见[验收记录](../../../docs/verification/2026-11-16-hikbot-conversation-commands.md)。未重载真实插件或发送真实通道测试消息。

实现提交：`f4faa9986d339c04a61e4eb84af2a94e7ddc1111`，任务分支为 `codex/hikbot-conversation-commands-20261116`，目标 `develop`。
