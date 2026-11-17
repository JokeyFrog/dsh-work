---
status: evidence
updated: 2026-11-17
---
# 保存后点击文件名打开

用户要求 DSH 消息附件下载后，点击文件名直接打开。基线 `dde353e23466c6e674b73c20f74fd75273b33f8e`，任务分支 `codex/message-open-downloaded-file-20261117`。

## 行为及边界

桌面真实保存后文件名成为原字号、无额外占位的文字按钮，用系统默认应用打开本次下载文件；下载和目录小图标保留。共享父端保存回执，当前账号和 iframe 校验、禁止任意路径、失败恢复重试及 busy 互斥沿用。浏览器 requested 和后台下载缓存不视为本机回执；当前客户端重载后需重新保存。

已只读核对安装的 DSH 0.2.2-rc.2 `dsh-api-session-controller`：openWorkspacePath 在非 reveal 且未指定 application 时调用默认 openPath。插件仍在 remote/remote.session 注入 child 中调用，不修改应用归档。事件与消费者同步至[文件契约](../browser-files-and-cast.md#文件接口与保存)。

## 本地验证

- `npm test`：1139/1139，包含打开前无回执、恶意来源/iframe/路径、切换账号及打开失败后重试。
- `pnpm build`：类型检查、宿主/客户端及页面构建通过。
- 配置的 `work_surface_browser.py --file-download-only`：1920×1080，保存后文件名鼠标/Enter 打开、相同真实回执、打开失败恢复且不重复下载、取消保留回执和明暗布局通过；此为受控原生服务，不打开实际文件。
- 配置的 `work_surface_browser.py --browser-files-only`：普通浏览器下载保留原字节、无本机文件名打开或文件夹入口，云文档上传/下载等既有边界通过。
- 真实 DSH 加载与默认应用打开结果在部署后追加。

运行命令和截图来自生产构建配合 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4342 pnpm run test:browser`；原始日志在 `.runtime/file-open/`，截图在 `.runtime/verification/work-surface/`。浏览器回归首次使用错误的样本文件名定位，改为当前卡片的可访问文件名后通过；没有用测试替身结果代替实际桌面打开。
