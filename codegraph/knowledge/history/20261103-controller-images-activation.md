---
status: historical
updated: 2026-11-03
---
# 2026-11-03 本机 DSH 主控读图生效

用户要求本机 DSH 实际加载最新插件。基线 develop / b72e172，已安装链接指向仓库；重新构建和原生重启后真实主控开始处理图片，但 8 张因 sharp/libvips 加载失败而明确标为 recognition_failed。

根因是安装包中平台二进制缺少 asar unpacked 标记，Electron 临时提取破坏相邻库路径；匹配的 unpacked 库已经随应用提供。修复位于 src/dsh.ts 的 readImage：只在 macOS Electron 按宿主平台包版本加载对应 unpacked 模块，再登记宿主 packed 模块缓存。不修改应用包、不绕过图片验证、不下载额外二进制。删除测试专用原生预加载路径，使同一 SDK 测试直接覆盖生产适配。

默认 SDK 入口修复前失败、修复后通过；134 项回归和构建通过。再次正常重启后，真实后台 5 张图片成功读取并生成非空摘要（记录时快照），旧失败继续按原策略重试。完整积压及逐图准确率不在本次验收范围。桌面配置摘要前后一致，未派发 worker、发信或修改凭据。

详见[生效验证](../../../docs/verification/2026-11-03-controller-images-activation.md)和[当前事实](../current/controller-images.md)。实现提交以包含本记录的 Git 提交为准。脱敏运行证据在忽略的 `.runtime/environment-operations/` 下。
