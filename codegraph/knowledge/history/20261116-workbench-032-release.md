---
status: historical
updated: 2026-11-16
---
# 工作台 0.3.2 发布

用户要求在 GitLab 发布新版本。基线为远端 develop `35b2c03466150bcb1324e2037576ca38cc9b5558`，任务分支 `codex/release-workbench-0.3.2-20261116`。当前稳定 0.3.1 已发布，增加补丁版本为 0.3.2，package 与 npm 锁文件同步。

本版包含已合入的 Codex 权限完整性修复、Windows 文件处理修复、原生模型隔离与推荐覆盖/草稿保留。按现有 release:prepare/release:publish 构建完整运行包，经检查、合入、远端字节回读后创建固定源码 Release。

验证与实际发布结果见[发布记录](../../../docs/verification/2026-11-16-workbench-032-release.md)。Windows 待验范围保留；本轮不更新本机运行链接或重启桌面。
