---
status: historical
updated: 2026-11-19
---
# HikBot 项目开场语与命令帮助

在 develop 基线 `7ec36c0` 上复现。普通项目关联 HikBot 后，首次上线使用单独维护的文案，只提到 `/todos` 和 `/status`。分支 `codex/hikbot-welcome-commands` 将开场语与 `/help` 改为复用一份分组清单，涵盖七个斜杠命令及对话命令的带参、无参和解除用法。[工作台实现](../../../src/workbench.ts)

[项目通道回归](../../../tests/workspace.test.ts)通过模拟平台捕获首次关联的出站正文和随后请求的帮助答复。新增用例修改前因开场语缺少命令而失败，修改后通过。全量 1191 项测试、类型检查与插件构建通过。

本地 Markdown 渲染得到两个分组标题、两份列表和逐项突出显示的命令，已在 Chrome 的 1920×1080 视口检查排版。真实 HikLink 客户端显示待发布后核验。
