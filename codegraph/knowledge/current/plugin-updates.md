---
status: current
updated: 2026-11-20
---
# 安装与更新来源

工作台稳定更新只读私有 [JokeyFrog/dsh-work](https://github.com/JokeyFrog/dsh-work) 的 GitHub Release（`workbench-v*`）。ZIP 与清单大小、散列、提交和平台约束通过后安装；正常重启桌面端后加载。GitHub 读取凭证留在 DSH 主机，使用验证 TLS；旧项目、Package Registry 和跳过 TLS 校验的开关不再参与更新。发布仍须有用户授权，上传限速为 8000 kbit/s。

来源：[安装与发布契约](../../../docs/plugin-updates.md)、[GitHub 客户端](../../../src/github-release-client.ts)、[更新服务](../../../src/plugin-updates.ts)。过去的 GitLab 发布和安装记录仅适用于对应历史版本，见[历史验收](../../../docs/verification/2026-11-20-workbench-0312-release.md)。
