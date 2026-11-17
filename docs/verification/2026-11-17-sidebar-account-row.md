---
status: evidence
updated: 2026-11-17
---
# 侧栏账号行尺寸与退出图标

用户在本机升级后指出用户名、版本和文字退出按钮比例不协调，要求退出仅保留图标，并统一这一行的信息尺寸。基线为远端 develop 的 `f9115e60725fe9d0574f62f2e8eb196c851f199d`，任务分支 `codex/local-dsh-latest-20261117`。

## 实现与本地验证

账号行采用 28px 控件高度和 6px 间距；用户名 13px/20px，次级版本号 12px/20px，退出按钮为 28×28px、16px 线性图标。继续使用原生 Button 和既有退出请求，保留名称、提示、键盘焦点、忙碌禁用及失败恢复。长用户名优先省略，不挤压版本或更新操作。样式契约见[界面规范](../ui-style.md#项目悬浮卡与退出按钮2026-11-17)。

- `npm test`：1136/1136 通过。
- `npm run build`：类型检查与宿主、客户端、页面构建通过。
- 配置入口 `work_surface_browser.py --sidebar-appearance-only`：使用 1920×1080 视口验证浅色、深色、返回浅色，图标按钮、同排对齐及等高、长用户名省略、当前版本和可用更新、键盘退出、在途禁用及失败恢复。
- `work_surface_browser.py --plugin-updates-only`：复核 Mac/Windows 宿主替身的版本入口、更新进度及重试流程。

浏览器服务使用 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4339 npm run test:browser`，退出只作用于合成账号。截图位于 `.runtime/verification/work-surface/`；构建、测试及浏览器原始日志位于任务工作树 `.runtime/upgrade-evidence/`。本轮不重复全站样式检查，已登记字号基线问题仍见[前轮验证](2026-11-17-sidebar-appearance.md)。

## 本机升级边界

本会话先按用户升级请求，将本机插件从发布包源码 `323c09850065e0f4303e43b9f88b75918015049f` 更新到 develop 的 `f9115e60725f`，版本号仍为 0.3.3。1136 项、构建、真实安装 SDK 的主控/通道/插件契约通过；原生应用重启后工作台正常、文字退出按钮边框可见。47 项运行文件核对一致，原 9 项目、226 事项、4397 消息、98 执行、62 回复以及 6060 个会话文件前缀保留，账号、模型、工作习惯、记忆、凭据及主动答复关闭状态保持。

该次停机完整备份为 3,935,864,320 字节，SHA-256 `171503b9efe1e68feba7c10e8f4fd0b7fb45bfb042c8ee7dc380967e1657a829`，保存在主克隆 `.runtime/environment-operations/local-dsh-latest-20261117/`；旧发布目录与回滚入口保留。以上是图标调整前的加载记录；本次图标版的实际加载在合入后追加，不能用前轮运行代验。
