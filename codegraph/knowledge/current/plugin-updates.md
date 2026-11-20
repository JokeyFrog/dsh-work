---
status: current
updated: 2026-11-20
---
# 安装识别与插件更新

2026-11-20，0.3.12 已从 develop 的 `49ced07d6a18966f0871fb603e71362076046046` 发布并在本机 DSH 加载；远端包回读、实际运行、数据保留及草稿变化见[发布验收](../../../docs/verification/2026-11-20-workbench-0312-release.md)。Windows 桌面实机待验。

2026-11-19，0.3.11 已发布并在本机 DSH 加载，发布源为 `c47199152b91ee4afacc8a0c613260cac9f3802d`。运行状态、会话保留和中断影响见[发布验收](../../../docs/verification/2026-11-19-workbench-0311-release.md)。

当前源码在用户点击版本入口时重新检查稳定 Release，更新完整包可跨版本安装。待重启期间可继续准备更高版本，最终重启一次。见[更新契约](../../../docs/plugin-updates.md#版本来源和包)和[跨版本更新验证](../history/20261119-direct-latest-plugin-update.md)。

[0.3.10 已发布](../../../docs/verification/2026-11-18-workbench-0310-release.md)，源码 `908d52368dba23e14248b3d41f264a51873fd24d`。本机通过生产更新器安装并正常重启，Work 和插件页均显示 0.3.10，同步已恢复。实际文件、会话与业务状态保留见[本机安装](../../../docs/verification/2026-11-18-workbench-0310-release.md#本机安装与运行)。

[0.3.9 已发布](../../../docs/verification/2026-11-18-workbench-039-release.md)，源码 `d7c8aac994a67eea2b415559a2c323cf06d619f6`。远端包回读与真实 Release 驱动的隔离更新通过，Windows 桌面尚待实机验收。本机已从发布包安装并加载 0.3.9，原数据、会话与配置的验收见[本机安装](../../../docs/verification/2026-11-18-workbench-039-release.md#本机安装验收)。

2026-11-17 **稳定版 [0.3.5](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.5) 已发布**，源码 `6ff3c1d7998d40956134c93c4380edfb74f24e7b`，ZIP SHA-256 `35ed1ebbb18cccf16bb1cafa003e1f9df2a7bd49a4a99d65f462755e0806f65b`。1149 项、构建、文案、实际 ZIP 隔离安装、远端 Release 发现下载及数据配置保留通过；四目标声明、Mac 双架构登录组件及 Windows 随包投屏摘要已核对。Windows 桌面安装/验收尚未执行，见[发布回执](../../../docs/verification/2026-11-17-workbench-035-release.md)。

后续发布文件上传固定为 **8000 kbit/s（1,000,000 字节/秒）**，ZIP/清单及手工恢复统一遵守。release:publish 通过 Node 原生限速流串行上传，日志与成功回执记录速率；同版本一致性、完整回读和源码核对保留。项目入口和专属发布技能已同步，见[契约](../../../docs/plugin-updates.md#开发环境发布)与[验证](../../../docs/verification/2026-11-16-release-upload-rate-limit.md)。

2026-11-16 的[窗口优化](../../../docs/verification/2026-11-16-project-upgrade-ui.md)将账号区入口收紧为 26px，未发现更新时显示 currentVersion；下载、安装及完成窗口使用宿主主题、版本对照和有边框的确认操作。服务状态与发布规则沿用[原契约](../../../docs/plugin-updates.md)，本轮未新增 Release 或重载真实宿主。

2026-11-16 19:22，**稳定版 [0.3.2](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.2) 已发布**，固定源码 4867c5b5e5b6f7987ea3c8153285fae2da8e8f92，由 !118 合入 develop；1092 项、构建、文案与完整包隔离安装通过。首次上传超时后，按用户要求以 8000 kbit/s 限速复用原包，HTTP 201、两项文件逐字节回读、Release/标签源码与真实 0.3.1→0.3.2 更新发现均通过，见[最终回执](../../../docs/verification/2026-11-16-workbench-032-release.md#限速恢复与最终发布)。本机实际运行版本不随发布自动改变，Windows 实机权限和进程树仍待验。

工作台 0.3.0 的[安装与发布契约](../../../docs/plugin-updates.md)统一 Mac/Windows 系统能力和 Codex 入口查找，支持 Windows npm/pnpm cmd/ps1 映射到官方 Node 入口，目录安装采用 junction。原生 Codex 的工具、skills/MCP、审批、线程和模型路由继续沿用原底座。

Work 用户名右侧的新版本按钮按固定 GitLab 项目 9123 的 workbench-v 稳定 Release 工作。更新包自带运行依赖及 Windows 投屏分发程序，版本、Release 提交、大小、SHA256、路径和 Node 模块导入校验通过后切换插件链接和 profile 依赖；原数据、模型、会话和旧目录保留，正常重启 DSH 生效。开发者通过项目专属 release-dsh-workbench 技能或 release:prepare/release:publish 生成并发布 ZIP、清单和 GitLab Release，同版本不同内容拒绝覆盖。

[本轮验证](../../../docs/verification/2026-11-16-windows-plugin-updates.md)覆盖 977 项、实际 CLI/driver、六 SDK 和两种平台标识的浏览器回归。Windows 实机由用户后续验证，本轮未创建 GitLab 工作台 Release 或重载真实 DSH。

候选完整 ZIP 已经实际更新服务完成临时安装。因本机缺少公司 CA，用户明确允许忽略固定 GitLab 项目的证书校验；配置随包提供，其他来源与跳转仍拒绝。真实版本检测和原始文件下载已通过，正式 Release 包的远端安装及实际重启待发布后取证。

来源：[平台能力](../../../src/platform.ts)、[主机识别](../../../src/host-platform.ts)、[更新服务](../../../src/plugin-updates.ts)、[安装事务](../../../src/plugin-installation.ts)、[发布脚本](../../../scripts/release-plugin.ts)、[Windows 入口](../../../scripts/verify-windows.ts)。

2026-11-16，首个工作台稳定更新包 [0.3.1](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.1) 已发布，源码 9f34aa9ebaf11388e4e07ec28f5ee5af6c41d705 已经 MR !104 合入 develop。三项主控后台并发默认 1、上限 2，ZIP 与清单上传回读及标签源提交一致，包内依赖导入与 Mac 通用登录组件通过；本机已安装的 0.3.0 可检测此更新，实际安装重启及 Windows 实机后续验收。见[发布回执](../../../docs/verification/2026-11-16-controller-concurrency-release.md#实际发布回执)。
