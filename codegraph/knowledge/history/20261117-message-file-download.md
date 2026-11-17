---
status: historical
created: 2026-11-17
updated: 2026-11-17
---
# 消息文件下载与紧凑图标

基线 `a9414023935ec4bb7d4a5f84123c49b18578172f`，分支 `codex/message-file-download-icons-20261117`。真实 PDF 内容完整，但通用二进制 MIME 触发 DSH 保存器将 `.pdf` 改为 `.bin`；接口回归先复现，再修正返回文件类型。

同时将下载及客户端文件夹操作改为公共图标控件，文件夹使用桌面真实保存回执，不允许 iframe 指定路径；浏览器保留仅下载的边界。1138 项、构建、真实安装 SDK 文件名契约及配置浏览器验证以[验收记录](../../../docs/verification/2026-11-17-message-file-download.md)为准；公开契约见[文件接口与保存](../../../docs/browser-files-and-cast.md#文件接口与保存)，实际宿主效果在后续加载后追加。

MR !133 合入并重载 9f6952b0c3a2 后，原文件实际保存为正确 `.pdf`，262,793 字节及摘要保持；目录按钮未显示，按原生 SDK 补齐 remote/remote.session 的 child 注入，并收紧根上下文替身。最终目录操作以实际重载验证为准。
