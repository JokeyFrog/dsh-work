---
status: history
updated: 2026-11-09
---
# 钥匙串修复纳入 develop 完整发布

用户要求消除本机部署中的独立源码修复。将 `c4bf488` 移植到最新 develop，得到 `fc63cb2`。428 项回归、构建及三项 SDK 检查通过，认证模块与原已验证修复一致。

本机 DSH 正常重启到干净的 develop 发布目录。实际安装模块在 Node/Electron 各 10 项通过，3 个独立 CLI 的过期检查未启动凭据进程，当前账号只读请求成功。部署来源约定写入[本机契约](../../../docs/environments/local-dsh.md)，实际组成和数据保留见[验收](../../../docs/verification/2026-11-09-keychain-develop.md)。
