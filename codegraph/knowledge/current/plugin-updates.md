---
status: current
updated: 2026-11-16
---
# 安装识别与插件更新

工作台 0.3.0 的[安装与发布契约](../../../docs/plugin-updates.md)统一 Mac/Windows 系统能力和 Codex 入口查找，支持 Windows npm/pnpm cmd/ps1 映射到官方 Node 入口，目录安装采用 junction。原生 Codex 的工具、skills/MCP、审批、线程和模型路由继续沿用原底座。

Work 用户名右侧的新版本按钮按固定 GitLab 项目 9123 的 workbench-v 稳定 Release 工作。更新包自带运行依赖及 Windows 投屏分发程序，版本、Release 提交、大小、SHA256、路径和 Node 模块导入校验通过后切换插件链接和 profile 依赖；原数据、模型、会话和旧目录保留，正常重启 DSH 生效。开发者通过项目专属 release-dsh-workbench 技能或 release:prepare/release:publish 生成并发布 ZIP、清单和 GitLab Release，同版本不同内容拒绝覆盖。

[本轮验证](../../../docs/verification/2026-11-16-windows-plugin-updates.md)覆盖 968 项、实际 CLI/driver、六 SDK 和两种平台标识的浏览器回归。Windows 实机由用户后续验证，本轮未创建 GitLab 工作台 Release 或重载真实 DSH。

候选完整 ZIP 已经实际更新服务完成临时安装。因本机缺少公司 CA，用户明确允许忽略固定 GitLab 项目的证书校验；配置随包提供，其他来源与跳转仍拒绝。真实版本检测和原始文件下载已通过，正式 Release 包的远端安装及实际重启待发布后取证。

来源：[平台能力](../../../src/platform.ts)、[主机识别](../../../src/host-platform.ts)、[更新服务](../../../src/plugin-updates.ts)、[安装事务](../../../src/plugin-installation.ts)、[发布脚本](../../../scripts/release-plugin.ts)、[Windows 入口](../../../scripts/verify-windows.ts)。
