---
status: historical
updated: 2026-11-13
---
# HikLink 登录恢复能力

> 已退役。下文记录旧版本实现；当前 Work 消息页仅占位，OA/HikLink/HikBot 不再接入。

适用于工作台 0.2.0，宿主依赖 DSH / SDK 0.2.2-rc.2 的原生 credentials 服务。[当前契约](../../../docs/hiklink-auth.md)定义原生 grant 存储和官方加密表单认证：以 OA 密码取得响应的新令牌，通过会话只读验证再提交，并合并并发认证、停止错误密码自动尝试、退避网络故障及防止退出后复活。

OA、项目 SSH 和记忆中心统一通过[原生适配](../../../src/dsh-credential-store.ts)读写。Windows PowerShell、CredRead/CredWrite、@napi-rs/keyring、macOS 自定义钥匙串辅助程序及官方登录二进制调用已移除。默认提供方把值存于仅本人可读的本机 `.credentials.yaml`，不进行系统加密；用户明确更正选择为此原生方案。各账号、网络和数据目录仍隔离，客户端不收到凭据值。

本机先前已从 develop `33394c092251` 重载系统条目阶段，实现了两次真实本地过期恢复及一次受控 401 恢复；每次取得真实新令牌并读取会话，无系统提示。原生迁移与界面收敛在分支 codex/dsh-native-credentials-20261113：886 项、构建、六项 SDK（含原生存储跨进程契约）、Electron 16 项认证、1920×1080 设置与侧栏回归通过，三项旧插件凭据均可读取以待迁移。最终实际发布状态以[本轮验收](../../../docs/verification/2026-11-13-dsh-native-credentials-settings.md)和[环境契约](../../../docs/environments/local-dsh.md)为准。

原官方程序重建令牌 ACL/partition，撤销“始终允许”的旧问题见[此前发布](../../../docs/verification/2026-11-13-hiklink-upgrade-deployment.md)。独立系统条目阶段验证见[完整记录](../../../docs/verification/2026-11-13-dsh-owned-oa-autologin.md)，不将该阶段结果代替最终原生存储验收。

本机已实际从 !76 的 `901cbeff6d47` 加载原生方案，三项凭据迁移并读回一致，旧三项系统记录已移除。原生密码下两次真实过期与一次受控 401 均成功换令牌并读取会话，无系统提示。原数据及 1945 个会话前缀保留，详见最终验收。

最终运行源为 !77 的 `eb0b32cb531c`。43 项制品和原数据、模型、1946 个会话前缀通过；旧三个系统命名空间记录均为零、原生三项保留，重启后再次真实过期续登通过。实际图标、设置和同步已验收，环境锁释放，详见最终记录。
