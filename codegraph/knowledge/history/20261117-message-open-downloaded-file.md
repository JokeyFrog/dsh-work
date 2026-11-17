---
status: historical
created: 2026-11-17
updated: 2026-11-17
---
# 下载后点击附件名打开

用户要求在前轮下载修复与小图标基础上，保存完成后直接点击文件名打开文件。基线为 develop 的 `dde353e23466c6e674b73c20f74fd75273b33f8e`，分支 `codex/message-open-downloaded-file-20261117`。

复用父端按账号保存的路径回执及原生 child session 服务，增加 open-file/open-result；文件名仅在真实保存后提供同字号按钮，打开不重新下载，失败恢复重试。浏览器不把 requested 当本机文件回执。公开契约、1139 项和浏览器结果见[本轮验收](../../../docs/verification/2026-11-17-message-open-downloaded-file.md)；真实加载另行追加。

经 MR !136 合入 2bcf6a5dea85，最终合并版 1139 项、构建及四项安装 SDK 通过，47 项制品仅客户端/页面三项变化。等待实际项目任务空闲时，用户明确改为自行重启；按既有原子更新流程准备下一次启动入口并保留原进程、安装配置备份和回滚链接，pendingRestart=true。未执行停机备份或实际重载/默认应用打开，未发信和删除；[准备证据](../../../docs/verification/2026-11-17-message-open-downloaded-file.md#本机更新已安装等待用户重启)记录边界。
