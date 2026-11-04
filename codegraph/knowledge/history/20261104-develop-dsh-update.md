---
status: evidence
updated: 2026-11-04
---
# develop 消息界面更新应用到本机 DSH

用户要求同步 develop 并应用到 DSH。本地从 c43d1da 快进至 3f5e265be856631f8e816b7bb93f71642b8d790d，应用上游消息布局、概览间距、模式按钮及图片点击放大改动，没有额外修改业务实现。

按[本机部署契约](../../../docs/environments/local-dsh.md)备份旧构建及停机后的持久数据，构建、安装并正常重新启动。226 项测试、构建和安装 SDK 主控/通道/插件契约通过；真实原生消息页、图片放大和启用插件卡片通过。4 个项目、128 个待办、4 条执行记录和 40 份会话日志原字节前缀保留；profile 与下载索引一致。截图、清单及私有备份留在 `.runtime/environment-operations/develop-3f5e265-20261104/`。

主控已有模型连接与通知错误仍按原设置重试，未作为本次修复范围或模型验收通过项。未人工发信、派发 worker、清理数据或操作远端。详细命令、进程与边界见[部署验证](../../../docs/verification/2026-11-04-develop-dsh-update.md)；当前界面事实更新于 [Work 页面](../current/work-surface.md)。
