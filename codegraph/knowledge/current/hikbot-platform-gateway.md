---
status: current
updated: 2026-11-03
---
# HikBot 集中网关

当前契约为[平台网关与主控对话同步](../../../docs/hikbot-platform-gateway.md)。插件不再直连 MOA Bot Gateway、不保留 Bot Secret；平台统一绑定归属、跨进程 socket 独占、持久去重中继。设置接受可重复查看和吊销的 DSH 专用凭证，无需 SSO。

主控以 DSH 0.2.1-rc.5 原生会话序号同步用户和助理实际文字、待办及执行记录，每次新关联只同步关联后的交互、断线增量续传，HikLink 输入不重复回流。每次新关联在线后介绍一次，重连/重启不重复。执行权限未变化。图片仅提示查看 DSH 附件。普通 HikLink 监听排除 Bot 通道和机器人输出，避免回环。[本地记录](../../../docs/verification/2026-11-03-hikbot-platform-gateway.md)与[原环境接入验收](../../../docs/verification/2026-11-03-hikbot-gateway-activation.md)分别记录模拟覆盖与真实配置、消息和恢复证据。
