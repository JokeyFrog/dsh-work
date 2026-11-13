---
status: evidence
updated: 2026-11-13
---
# HikLink 过期与 macOS OA 密码恢复验证

结论：已复现当前安装版认证失效，确认 macOS 密码恢复缺失与钥匙串访问控制两个独立原因。修复的合成回归、Node/Electron 回归与构建通过；当前用户尚未向新读取组件授予访问权限，真实密码重登未验收，未部署或重启 DSH。

## 来源与实机证据

- 任务分支 `codex/hiklink-auth-recovery-20261113`，起点为实际远端 `origin/develop` 的 `faead7d1404ed390897c3845463eb03416e5f603`；本机 desktop profile 也链接到该提交的独立发布目录。
- 对实际安装包的 `vendor/hiklink-cli/bin/hiklink.mjs` 的 `im chat-list` 只读调用退出 1，返回 `errcode:40030 / errmsg:invalid_token`。插件状态为 expired、paused，并保留每分钟恢复检查。JWT 的 exp 为北京时间 2026-11-13 12:35:33；未从单个 exp 推断固定令牌寿命或频繁失效的全部服务端原因。
- 只读取钥匙串元数据，确认当前 OA 用户的 `HikLink-cli / Global-<uid><accountId>` 令牌和 `pwd-Global-<uid><accountId>` 密码条目均存在。密码的解密 ACL 只信任原来的官方签名认证程序，未信任新增读取组件。
- 无交互 Security.framework 探针分别读取这两个精确条目，均返回 `-25293`，不输出凭据。未改变钥匙串条目、访问控制或系统设置，未尝试替用户批准系统提示。

## 故障与修复

原 macOS `readSystemCredentialToken` 对后台读取直接返回空，`readSystemCredentialPassword` 仅实现 Windows；因此即使 macOS 中存在 OA 密码，每分钟恢复检查也无法使用它。另一个缺口是服务端提前拒绝令牌时，系统中的同一个令牌被当成候选，未继续密码重登。

新增原生读取组件，并由正常构建产生 `lib/hiklink-keychain`。按官方用户元数据定位同账号的精确条目；后台显式禁止 Keychain 与 LAContext 交互，读取限时 5 秒，不回退到 `/usr/bin/security`。主动登录才允许系统提示，分别建立令牌和密码访问权限；首次授权前后台继续等待，不能宣称已自动恢复。

取得密码后只通过标准输入交给原始官方认证程序。原密码不另存到插件配置，不写入命令参数、子进程环境或验证报告。每个业务命令至多自动登录一次；服务端提前拒绝与系统相同的令牌时也进入此分支。MOA 身份隔离及 Windows 适配保留。

## 验证

| 验证 | 实际结果 |
|---|---|
| 新增回归修复前运行 | 本地过期与服务端提前失效两项均失败，退出码为 1 |
| `node --test tests/auth.test.mjs` | 22/22 PASS；涵盖已有 OA 密码重登、同令牌服务端拒绝、权限拒绝、缺组件、同账号隔离、失败登录次数、密码传输、MOA 与 Windows |
| 已安装 DSH Electron 运行同一认证测试 | 22/22 PASS；隔离模拟，不连接真实账号 |
| `npm test` | 892/892 PASS |
| `npm run build` | PASS；含类型检查、前后端及两个 macOS 原生组件；保留传统 Keychain 的兼容 API 废弃提示 |
| 打包制品 | `npm pack --dry-run --json` 确认可执行的 `lib/hiklink-keychain` 已包含在分发清单 |
| 文档与索引 | CodeGraph bootstrap、严格引用审计及文档图导出通过；未将其他主题的已登记缺失原文用作本轮证据 |
| 官方认证程序 | 从当前安装源按 `vendor/PROVENANCE.md` 的 SHA-256 核对并补入本任务忽略目录；实际 `execVendor(['login','--help'])` PASS |

原始测试日志与脱敏诊断位于本任务 `.runtime/`。没有界面布局修改，不以模拟浏览器替代实机钥匙串授权与真实认证。

## 剩余验收

更新本机插件后，由用户通过正常登录允许新组件读取两项钥匙串凭据。随后验证真实密码重登、只读接口返回 errcode 0，以及工作台从 expired/paused 恢复。当前尚未执行这一步，也没有完成 Windows 实机、MOA 续期或服务端令牌寿命策略核验。
