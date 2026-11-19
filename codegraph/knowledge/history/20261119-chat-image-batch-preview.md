---
status: historical
created: 2026-11-19
updated: 2026-11-19
---
# 消息图片先发、正文随后与原图预览

基线为 develop 的 `e14c7c9`，任务分支为 `codex/chat-image-batch-preview`。隔离浏览器复现了本人手写的正文被隐式绑定到推荐回复、两张图片送达后建议失效、正文未送出。同一剪贴板里的图片还会拦截默认粘贴，使其中的文字丢失。

[消息编辑框](../../../web/composer.tsx)只在明确采用时绑定建议，同时粘贴的文字按光标或选区插入。混发时在第一条请求前确定正文作为普通消息，原有附件串行回执和未确认时的人工核对继续生效。[原图预览](../../../web/image-preview.tsx)复用账号内附件缓存，缩略图与弹窗引用同一份字节，保留独立下载操作。

在 1920×1080 Chromium 和本地模拟会话中验证了两张图先于正文送达、图文混合粘贴、图片及文字的未确认回执、原图预览、键盘关闭和焦点返回。PNG 与 BMP 的预览逐份对照上传字节摘要。[图文与建议回归](../../../tests/reply_suggestions_browser.py) · [发送队列回归](../../../tests/composer_queue_browser.py)

`npm test` 通过 1190 项，`npm run build` 通过类型检查与构建。`--message-polish-only` 在 Playwright 1.55 的减少动画断言一度失败，使用 1.65.2 重跑通过全部五组检查，包含引用原图加载失败后的重试。验证使用本地模拟联系人，真实 DSH 加载及 HikLink 投递留待插件发布后验证。
