---
status: current
updated: 2026-11-03
---
# HikLink 登录恢复能力

适用于工作台 0.2.0 当前内置 CLI；以下为源码核对，不是真实过期恢复验收。

- [CLI](../../../vendor/hiklink-cli/src/cli.mjs) 的 resolveActiveToken 在令牌缺失或本地判定过期时读取系统凭据；runCommand 收到认证失效后尝试同步不同且未过期的令牌并重试一次。MOA scope 不采用此系统同步分支。
- [系统凭据适配](../../../vendor/hiklink-cli/src/auth.mjs) 在 macOS 按账号读取 HikLink-cli 钥匙串；JWT 使用 60 秒缓冲，opaque token 由服务端验证。
- 以上复用已有新令牌，不延长旧令牌有效期；当前路径没有定时 refresh-token 续期。系统无有效新令牌时需要重新登录。
- [Workbench](../../../src/workbench.ts) 同步收到 auth 错误后标记 expired 并暂停；暂停时后续同步跳过，不会持续后台轮询恢复。

本次用户的真实账号失效原因未复现，不能据此断定是钥匙串权限或令牌问题。
