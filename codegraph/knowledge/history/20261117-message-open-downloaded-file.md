---
status: historical
created: 2026-11-17
updated: 2026-11-17
---
# 下载后点击附件名打开

用户要求在前轮下载修复与小图标基础上，保存完成后直接点击文件名打开文件。基线为 develop 的 `dde353e23466c6e674b73c20f74fd75273b33f8e`，分支 `codex/message-open-downloaded-file-20261117`。

复用父端按账号保存的路径回执及原生 child session 服务，增加 open-file/open-result；文件名仅在真实保存后提供同字号按钮，打开不重新下载，失败恢复重试。浏览器不把 requested 当本机文件回执。公开契约、1139 项和浏览器结果见[本轮验收](../../../docs/verification/2026-11-17-message-open-downloaded-file.md)；真实加载另行追加。
