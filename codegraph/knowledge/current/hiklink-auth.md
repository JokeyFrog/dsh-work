---
status: current
updated: 2026-11-09
---
# HikLink 登录恢复能力

适用于工作台 0.2.0 当前内置 CLI。钥匙串修复已合入 develop 的 `fc63cb2`。本机 DSH 已从该提交的干净发布目录启动，认证代码完整来自 develop。实际安装模块在 Node 和 Electron 各 10 项测试通过，3 个独立过期 CLI 探针未启动凭据进程；当前账号只读检查 errcode 为 0。见[集成与部署验收](../../../docs/verification/2026-11-09-keychain-develop.md)。

- [CLI](../../../vendor/hiklink-cli/src/cli.mjs) 的 resolveActiveToken 在令牌缺失或本地判定过期时尝试非交互系统凭据同步；runCommand 收到认证失效后同样只作非交互同步，取得不同且未过期的令牌时重试一次。MOA scope 不采用此系统同步分支。
- [系统凭据适配](../../../vendor/hiklink-cli/src/auth.mjs) 默认不允许交互。macOS 默认直接返回空，不启动会弹窗的 `security find-generic-password`；只有用户主动 `login` 在官方认证成功后显式传入 `interactive: true`，按账号读取 HikLink-cli 钥匙串。拒绝本次授权后，后台不会继续请求钥匙串。Windows 原有系统凭据同步路径保留，本轮仅模拟验证。
- JWT 使用 60 秒缓冲，opaque token 由服务端验证。macOS 旧令牌失效后需主动重新登录，或等待插件配置中已有令牌被正常更新；不再通过定时探针自动导入 macOS 系统钥匙串令牌。
- 以上复用已有新令牌，不延长旧令牌有效期；当前路径没有定时 refresh-token 续期。系统无有效新令牌时需要重新登录。
- [Workbench](../../../src/workbench.ts) 同步收到 auth 错误后标记 expired 并暂停业务处理，保存 authRecovery 检查时间；约每分钟仅调用会话列表验证凭据。macOS 此检查不读取系统钥匙串。成功后清除恢复状态并恢复原同步流程。检查失败继续等待，普通网络失败不会开启认证恢复。
- 手动暂停和退出登录清除恢复状态；恢复标记保存在状态文件，重启保留。旧版只有 paused/expired 的状态不自动推断恢复意图，需手动恢复同步或重新登录一次。设置显示等待状态、停止自动恢复与重新登录入口。
- HikBot / MOA 是独立身份，不能用 HikLink 令牌替代；它失效仍需统一 OA 登录。

原修复的[验证记录](../../../docs/verification/2026-11-08-hiklink-keychain.md)覆盖本地过期、HTTP 401、服务端提前失效、钥匙串拒绝、缺失凭据、主动重新登录及独立身份边界；模拟系统调用断言直接检查凭据读取进程数量，不将无 UI 弹窗的人工观测当作已验证。

2026-11-03 本机只读探针确认：插件令牌与系统钥匙串令牌相同，JWT exp 为北京时间 04:51:20，二者请求均返回 HTTP 200 / errcode 40030。系统凭据读取成功，因此此次不是钥匙串读取权限失败。重启后 Bot 列表认证亦失效，触发 OA 登录页。未验证无密码重新换取有效令牌的能力。


同日 08:14（北京时间）用户完成 OA 登录后补验：插件和系统新令牌均通过只读接口验证，HTTP 200 / errcode 0；工作台 verified、paused=false、无错误，MOA 凭据账号匹配。真实 DSH 已显示主控菜单位于消息上方。详见 [补验记录](../../../docs/verification/2026-11-03-auth-recovery.md)。此结果不代表旧令牌被延长或无密码续期可用。

2026-11-06 发布目录 `66cad85888f9` 的重新登录故障已确认并修复：Git 忽略的 `HikLink-cli-darwin-x64` 未随独立 worktree 补入，底层报告“未找到内置认证引擎二进制程序 (darwin)”，页面仅显示通用退出码 1。经用户明确授权，仅补入来源摘要一致的官方文件；无需重启，用户重新登录后真实只读接口返回 HTTP 200 / errcode 0，工作台 verified、paused=false、无 lastError。临时脱敏诊断已还原，未保存密码。发布必须独立验证实际安装目录中的认证程序，详见[本机部署契约](../../../docs/environments/local-dsh.md)和[验收记录](../../../docs/verification/2026-11-06-hiklink-login.md)；此结果不证明无密码续期。
