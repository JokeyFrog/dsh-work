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
- `src/auth.mjs`：密码改为标准输入，移除传给原生程序的密码环境变量；macOS 仅在用户主动登录时按匹配 OA 用户的元数据查找 `HikLink-cli` 钥匙串条目，保留系统授权流程，最长等待 120 秒。默认非交互读取直接返回空，后台过期检查和认证失败重试不启动 `/usr/bin/security`，避免持续弹出密码窗口；Windows 系统凭据读取不变。见[回归记录](../docs/verification/2026-11-08-hiklink-keychain.md)。
- `src/auth.mjs`：移除上游 Windows 读取凭据时写死的个人账号回退，转义 PowerShell 字符串。Windows 未在本次验证。
- `src/auth.mjs`：不把不透明令牌误判为已过期，避免每次请求反复读取钥匙串；最终有效性仍由服务端验证。
- `src/cli.mjs`：macOS 原生认证成功但未读到钥匙串令牌时给出明确失败，不回退到未经确认的 OA 明文密码直连请求。

上游 README 中的协议推断和未验证说明仍保留，不能当成已验证的生产服务承诺。
