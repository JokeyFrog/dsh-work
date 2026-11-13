# 上游来源与兼容修改

上游：公司内部 [tools-and-skills / hiklink-cli](https://iris.hikvision.com.cn/xiehuanhuan/tools-and-skills/-/tree/main/hiklink-cli)，下载时间 2026-11-02，目录版本 1.2.0，页面提交 `3829fb0f`。

下载档案：本机 `~/Downloads/tools-and-skills-main-hiklink-cli.tar.gz`。当前 `vendor/hiklink-cli` 为该目录副本。仅在公司授权范围使用和分发；本项目没有上传此公司程序到公共仓库或外部服务。

二进制保持原样，SHA-256：

| 文件 | SHA-256 |
|---|---|
| `HikLink-cli-darwin-x64` | `d785502aaca8ae353f4860112dc46ce625c53d8eaf095db55e7c3714951f000c` |
| `HikLink-cli.exe` | `3c399631678f79cee70b8efbbcd7055d1ec462b94ae41a9b5612a3f86e5c9e11` |

Git 忽略二进制，但本机打包会包含它们。从源码恢复时，从同一公司目录下载官方归档，将对应文件放入 `vendor/hiklink-cli/bin/vendor/`，核对上表摘要；Mac 文件需要执行权限。不同版本需重新验证接口和认证行为。

源文件兼容补丁：

- `src/cli.mjs`：新增 `im send --image`，用 `image-size@2.0.4` 从图片字节读取宽高，沿用上传链路并发送原生 `image` 消息；消息字段已与当前账号既有图片的只读响应核对。本地模拟上传/发送已验证，真实发信尚未执行。`package.json` 声明同版本依赖，平台根依赖负责随插件安装。
- `src/auth.mjs`：密码经标准输入传给官方程序，不放入参数或子进程环境。macOS 按匹配 OA 用户的元数据读取 `HikLink-cli / Global-<uid><accountId>` 令牌与 `pwd-Global-<uid><accountId>` 密码。由本项目 `native/HiklinkKeychain.swift` 构建的 `lib/hiklink-keychain` 显式禁止后台交互；主动登录才允许请求系统授权。缺少组件、凭据或授权均返回空，不回退到会弹窗的 `/usr/bin/security`。独立 CLI 保留该兼容路径；DSH 宿主使用专属密码条目和直接认证，不调用此读取路径。Windows 独立 CLI 原有系统凭据路径保留。见[本轮验证](../docs/verification/2026-11-13-hiklink-auth-recovery.md)。
- `src/auth.mjs`：移除上游 Windows 读取凭据时写死的个人账号回退，转义 PowerShell 字符串。Windows 未在本次验证。
- `src/auth.mjs`：不把不透明令牌误判为已过期，避免每次请求反复读取钥匙串；最终有效性仍由服务端验证。
- `src/cli.mjs`：macOS 原生认证成功但未读到钥匙串令牌时给出明确失败，不回退到未经确认的 OA 明文密码直连请求。

上游 README 中的协议推断和未验证说明仍保留，不能当成已验证的生产服务承诺。

2026-11-13：`src/cli.mjs` 的服务端认证失效重试同时处理“系统令牌与被拒令牌相同”的情况，允许使用已有 OA 密码重新认证；单次业务命令至多执行一次自动登录。原始二进制及上述摘要未变。

2026-11-13 后续：主动 OA 登录补齐 macOS 已有密码条目的更新，使用同一 `hiklink-keychain` 组件执行原位写入与后续读取，避免不同写入进程改变 Keychain partition 后拒绝已授权读取。仅更新 `pwd-Global-<uid><accountId>` 已有项，不新增密码条目；密码经标准输入传入，不更改系统 ACL 或全局设置。验证见[密码更新记录](../docs/verification/2026-11-13-hiklink-keychain-password-update.md)。

2026-11-13：DSH 宿主认证在 `src/oa-auth.ts` 使用官方 CLI 1.2.0 的公开 RSA 密钥与加密表单协议，密码由宿主的独立系统凭据条目管理；`src/cli.mjs` 的 host 模式禁止调用官方凭据恢复。二进制未修改，协议来源与实际验证边界见[独立认证验证](../docs/verification/2026-11-13-dsh-owned-oa-autologin.md)。

2026-11-13 最终修订：用户明确选择仅使用 DSH 原生凭据服务。此前有关官方系统条目、Windows PowerShell、macOS 辅助程序的补丁均已退役；`src/auth.mjs` 只保留 JWT 到期判断，CLI 失效直接交由宿主处理，命令行 login 提示使用 DSH 表单。原始公司二进制摘要仅作为协议来源和旧发布追溯，当前发布不再复制或调用这些文件。新实现与迁移见[原生凭据及界面验收](../docs/verification/2026-11-13-dsh-native-credentials-settings.md)。
