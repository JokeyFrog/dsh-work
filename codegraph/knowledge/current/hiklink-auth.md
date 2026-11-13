---
status: current
updated: 2026-11-13
---
# HikLink 登录恢复能力

适用于工作台 0.2.0 当前内置 CLI。2026-11-13 修复与验证见[本轮验收](../../../docs/verification/2026-11-13-hiklink-auth-recovery.md)。当前源码能力及实机加载分别以本页和环境契约为准。

- [CLI](../../../vendor/hiklink-cli/src/cli.mjs) 在令牌缺失、本地到期或服务端返回认证失效时，先同步当前 OA 用户的系统令牌；无有效新令牌时读取该用户已有 OA 密码，调用原始官方认证程序。服务端拒绝与系统相同但本地尚未到期的令牌时也可重新认证。每次业务命令至多自动登录一次，成功后重试一次请求；没有 refresh-token 续期路径。
- [系统适配](../../../vendor/hiklink-cli/src/auth.mjs) 依据官方 `user-info.json` 中匹配 uid 的 accountId，定位 `HikLink-cli` 服务的 `Global-<uid><accountId>` 令牌与 `pwd-Global-<uid><accountId>` 密码，不扫描或借用其他账号。密码只传入官方进程的标准输入，不另存于插件配置。
- [macOS 读取组件](../../../native/HiklinkKeychain.swift) 随构建进入 `lib/hiklink-keychain`。后台同时禁用传统 Keychain 交互和 LAContext 交互，最多等待 5 秒；缺组件、缺凭据、拒绝访问均返回空，不启动 `/usr/bin/security`。主动登录才允许系统授权，并读取令牌与密码以建立后续后台访问权限。官方钥匙串条目的访问控制仍由 macOS 执行。
- 主动 OA 登录会通过同一原生组件更新官方钥匙串中已有的 OA 密码条目，不新增条目；读写保持相同代码身份，后台写入禁止交互。令牌与密码是独立记录，系统分别授权；“始终允许”针对该组件的代码身份和记录，组件代码变化时仍需正常确认。[密码更新验证](../../../docs/verification/2026-11-13-hiklink-keychain-password-update.md)
- [Workbench](../../../src/workbench.ts) 在认证错误后持久化 expired、paused 和 authRecovery，约每分钟验证一次会话列表；服务验证通过才恢复原同步流程。手动暂停或退出登录清除恢复意图，网络失败不新建恢复状态。
- HikBot / MOA 是独立身份，不使用 HikLink 系统凭据自动恢复。Windows 保留原有凭据管理器路径；本轮为模拟回归，没有 Windows 实机验收。
- 实机已确认原令牌到期、接口返回 `40030 / invalid_token`，并且 OA 密码条目的访问控制未信任新读取组件。无交互真实读取返回拒绝；尚未获得首次系统授权，没有将模拟成功认定为真实自动登录成功。

原修复的[验证记录](../../../docs/verification/2026-11-08-hiklink-keychain.md)覆盖本地过期、HTTP 401、服务端提前失效、钥匙串拒绝、缺失凭据、主动重新登录及独立身份边界；模拟系统调用断言直接检查凭据读取进程数量，不将无 UI 弹窗的人工观测当作已验证。

2026-11-03 本机只读探针确认：插件令牌与系统钥匙串令牌相同，JWT exp 为北京时间 04:51:20，二者请求均返回 HTTP 200 / errcode 40030。系统凭据读取成功，因此此次不是钥匙串读取权限失败。重启后 Bot 列表认证亦失效，触发 OA 登录页。未验证无密码重新换取有效令牌的能力。


同日 08:14（北京时间）用户完成 OA 登录后补验：插件和系统新令牌均通过只读接口验证，HTTP 200 / errcode 0；工作台 verified、paused=false、无错误，MOA 凭据账号匹配。真实 DSH 已显示主控菜单位于消息上方。详见 [补验记录](../../../docs/verification/2026-11-03-auth-recovery.md)。此结果不代表旧令牌被延长或无密码续期可用。

2026-11-06 发布目录 `66cad85888f9` 的重新登录故障已确认并修复：Git 忽略的 `HikLink-cli-darwin-x64` 未随独立 worktree 补入，底层报告“未找到内置认证引擎二进制程序 (darwin)”，页面仅显示通用退出码 1。经用户明确授权，仅补入来源摘要一致的官方文件；无需重启，用户重新登录后真实只读接口返回 HTTP 200 / errcode 0，工作台 verified、paused=false、无 lastError。临时脱敏诊断已还原，未保存密码。发布必须独立验证实际安装目录中的认证程序，详见[本机部署契约](../../../docs/environments/local-dsh.md)和[验收记录](../../../docs/verification/2026-11-06-hiklink-login.md)；此结果不证明无密码续期。
