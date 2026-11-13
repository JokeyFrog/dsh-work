---
status: historical
updated: 2026-11-13
---
# HikLink 的 macOS 已有 OA 密码恢复

用户反馈 DSH 插件频繁登录失效，而且无法使用 macOS 钥匙串中已有 OA 密码自动恢复。任务从已查询的远端 develop `faead7d1404e` 建立 `codex/hiklink-auth-recovery-20261113`；当前安装版只读探针真实返回 `40030 / invalid_token`，令牌 exp 为北京时间 12:35:33。

原 macOS 后台令牌读取被全部跳过，密码适配只实现 Windows；官方 `pwd-Global-<uid><accountId>` 条目存在，但 ACL 尚未信任新读取程序。补齐 Security.framework 无交互读取组件，主动登录才可请求首次系统授权，密码仅经标准输入交给官方认证程序；同时处理服务端拒绝同令牌，并限制每个命令最多自动登录一次。

两项新增回归先失败后通过。最终 22 项认证测试在 Node 与已安装 DSH Electron 均通过，完整 892 项测试和构建通过；真实新组件无交互读取被 macOS 拒绝，尚未取得首次系统授权、未执行真实自动重登，也未重载 DSH。详见[验证原文](../../../docs/verification/2026-11-13-hiklink-auth-recovery.md)与[当前能力](../current/hiklink-auth.md)。

实现提交 `dfc813cea514cfa52838fdfc3ce1e4de8f2a1797`，交付 [MR !70](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/70)。本轮未包含本机部署授权。
