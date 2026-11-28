---
status: history
updated: 2026-11-28
---
# 外网仓库 Codex CLI 接入迁移

外网仓库基于 `e9f299ce4ce976c35abf2c2bc758980330f482ac`，按本地工作台 `4e20102c678b97b3b792cc2c4fcf4ed6244e2451` 的 Codex 原生方案适配本仓；保留小游戏工作台、GitHub 发布配置和平台身份边界。外部 CLI 只接入 Codex。

- DSH 会话委派原生 app-server 回合，迁入 Responses 模型目录、窗口及压缩、显式切换时的历史摘录、原生权限和问答、子线程、后台终端、归档、计划与目标；项目记忆 MCP 在请求时复核本机工作台用户和平台账号。
- 删除素材引擎原有的 `codex exec` 启动器。工作台生图经相同的 DSH 模型路由和 app-server 执行；独立素材引擎没有 DSH 宿主时使用 OpenAI 图片 API，Codex 生图必须从工作台发起。[当前契约](../../../docs/project-harness.md)
- 使用隔离目录与合成模型运行完整测试、构建、Codex 0.147.0 / 已安装 DSH SDK 驱动和浏览器验证。真实 DSH driver 与真实 CLI 的合成请求覆盖会话切换、权限、恢复、原生压缩及素材执行入口；浏览器使用 1920×1080、隔离服务和实际 DSH 界面组件。未调用真实付费生图服务，也未在 Windows 真机或运行中的桌面插件安装本次变更。
- 原始日志和截图保存在本任务工作区的 `.runtime/verification/`，不进入仓库；历史提交和此记录均不能代替远端生产验收。
