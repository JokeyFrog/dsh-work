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
- 真实 DSH 加载与默认应用打开未执行；用户随后明确自行重启，最终安装状态见下节。

运行命令和截图来自生产构建配合 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4342 pnpm run test:browser`；原始日志在 `.runtime/file-open/`，截图在 `.runtime/verification/work-surface/`。浏览器回归首次使用错误的样本文件名定位，改为当前卡片的可访问文件名后通过；没有用测试替身结果代替实际桌面打开。

## 本机更新已安装，等待用户重启

功能经 [MR !136](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/136) 合入 develop 固定提交 **2bcf6a5dea85402dabfea97782891cd09b80b2da**，独立发布目录 `.runtime/releases/2bcf6a5dea85/` 干净且锁定。最终合并版 1139/1139、构建及实际安装 SDK 的主控、通道、插件登记、文件下载四项契约均通过。47 项制品完整；与运行中的 3a3311dd8ace 相比，仅 lib/client.js、dist/app.js、dist/app.css 三项变化。

原计划正常退出重载时发现一项实际项目任务正在执行，未打断。用户随后明确“我自己重启 你收尾吧”，因此改为当前更新功能同样使用的 `updateLock` / `switchPlugin` 原子安装流程，仅准备下一次启动的 profile 依赖和安装链接。安装前后 DSH 应用及宿主进程仍为 22432 / 22455，未退出、重启或热重载；profile 除插件依赖外及 cordis.patch.yml 摘要保持，安装链接和 47 项制品核对通过。普通浏览器的无文件名打开断言统一为卡片当前可访问名称后再次通过。

安装记录为 0.3.3 本地源码 2bcf6a5dea85，`pendingRestart=true`，activation=user-manual-restart；实际运行仍为原 3a3311dd8ace，点击文件名的真实默认应用打开尚未验收。未执行停机数据备份，不宣称完成重载后的数据保留验收；本轮安装不写业务持久数据、模型或凭据。旧发布、原安装配置备份及回滚链接保留，未发信、清理零删除。

准备、组件摘要与回滚证据位于主克隆 `.runtime/environment-operations/message-open-downloaded-file-20261117/manual-staging.json` 及其 installation 目录，原始最终版测试/SDK 日志位于发布目录 `.runtime/file-open/`。用户正常退出并重新打开 DSH 后，下载完成即可点击文件名；已有客户端内存回执随重启释放，需在新客户端重新保存一次。
