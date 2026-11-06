---
status: current
updated: 2026-11-06
---
# HikLink 登录恢复能力

适用于工作台 0.2.0 当前内置 CLI；源码、本地回归与真实只读失效探针已经核对；用户正常重新登录后的真实服务恢复已验证；自动等待新凭据恢复仍以本地模拟验证。

- [CLI](../../../vendor/hiklink-cli/src/cli.mjs) 的 resolveActiveToken 在令牌缺失或本地判定过期时读取系统凭据；runCommand 收到认证失效后尝试同步不同且未过期的令牌并重试一次。MOA scope 不采用此系统同步分支。
- [系统凭据适配](../../../vendor/hiklink-cli/src/auth.mjs) 在 macOS 按账号读取 HikLink-cli 钥匙串；JWT 使用 60 秒缓冲，opaque token 由服务端验证。
- 以上复用已有新令牌，不延长旧令牌有效期；当前路径没有定时 refresh-token 续期。系统无有效新令牌时需要重新登录。
- [Workbench](../../../src/workbench.ts) 同步收到 auth 错误后标记 expired 并暂停业务处理，保存 authRecovery 检查时间；约每分钟仅调用会话列表验证凭据。成功后清除恢复状态并恢复原同步流程。检查失败继续等待，普通网络失败不会开启认证恢复。
- 手动暂停和退出登录清除恢复状态；恢复标记保存在状态文件，重启保留。旧版只有 paused/expired 的状态不自动推断恢复意图，需手动恢复同步或重新登录一次。设置显示等待状态、停止自动恢复与重新登录入口。
- HikBot / MOA 是独立身份，不能用 HikLink 令牌替代；它失效仍需统一 OA 登录。

2026-11-03 本机只读探针确认：插件令牌与系统钥匙串令牌相同，JWT exp 为北京时间 04:51:20，二者请求均返回 HTTP 200 / errcode 40030。系统凭据读取成功，因此此次不是钥匙串读取权限失败。重启后 Bot 列表认证亦失效，触发 OA 登录页。未验证无密码重新换取有效令牌的能力。


同日 08:14（北京时间）用户完成 OA 登录后补验：插件和系统新令牌均通过只读接口验证，HTTP 200 / errcode 0；工作台 verified、paused=false、无错误，MOA 凭据账号匹配。真实 DSH 已显示主控菜单位于消息上方。详见 [补验记录](../../../docs/verification/2026-11-03-auth-recovery.md)。此结果不代表旧令牌被延长或无密码续期可用。

2026-11-06 发布目录 `66cad85888f9` 的重新登录故障已确认并修复：Git 忽略的 `HikLink-cli-darwin-x64` 未随独立 worktree 补入，底层报告“未找到内置认证引擎二进制程序 (darwin)”，页面仅显示通用退出码 1。经用户明确授权，仅补入来源摘要一致的官方文件；无需重启，用户重新登录后真实只读接口返回 HTTP 200 / errcode 0，工作台 verified、paused=false、无 lastError。临时脱敏诊断已还原，未保存密码。发布必须独立验证实际安装目录中的认证程序，详见[本机部署契约](../../../docs/environments/local-dsh.md)和[验收记录](../../../docs/verification/2026-11-06-hiklink-login.md)；此结果不证明无密码续期。
