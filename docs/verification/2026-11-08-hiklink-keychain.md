---
status: evidence
updated: 2026-11-08
---
# HikLink 登录过期后的 macOS 钥匙串弹窗

结论：代码与本地验证 PASS；整体 PARTIAL PASS，当前桌面安装副本待用户明确授权后应用。适用于 amr-test-work 0.2.0、内置 hiklink-cli 1.2.0。没有打开的关联 GitLab Issue，按用户直接修复请求执行。

## 复现与原因

`node --test tests/auth.test.mjs` 在修复前 10 项中 6 项失败。测试运行真实 CLI main、配置读取、令牌判定和请求重试路径，只替换系统进程与 HTTP 边界；临时账号元数据和配置均在 Git 忽略的 `.runtime/` 内，不访问真实钥匙串、密码或服务。

已过期 JWT 连续 3 轮检查启动 6 次 `/usr/bin/security`：resolveActiveToken 在本地发现过期时读取一次，runCommand 收到服务端认证失效后再读一次。不透明令牌收到 HTTP 401、尚未本地过期的 JWT 被服务端拒绝时，3 轮也会读取 3 次。拒绝钥匙串授权后仍会继续读取。`stdio: ignore` 只关闭命令标准输入，原路径没有限制系统授权 UI。工作台认证恢复约每分钟发起下一轮，因此可持续弹窗。

按优先级核对了后台交互式读取、同轮双重读取及保存密码续期三个原因。前两项由读取次数证实；macOS 的 readSystemCredentialPassword 返回空，不会进入保存密码的原生认证分支，第三项不是本次原因。未改动工作台恢复调度。

## 修改

- [auth.mjs](../../vendor/hiklink-cli/src/auth.mjs)：系统令牌读取默认 `interactive: false`；macOS 直接返回空，后台不启动钥匙串进程。
- [cli.mjs](../../vendor/hiklink-cli/src/cli.mjs)：仅用户主动 login 在官方认证成功后显式允许钥匙串读取；拒绝后仍返回原有认证提示，不把许可保留给后续后台检查。
- [回归测试](../../tests/auth.test.mjs)：覆盖本地过期、HTTP 401、服务端提前失效、拒绝授权、缺失凭据、主动登录后的配置更新与恢复、MOA 隔离和 Windows 系统令牌同步。各测试检查实际系统进程启动次数。
- [来源说明](../../vendor/PROVENANCE.md)、[当前能力](../../codegraph/knowledge/current/hiklink-auth.md)、[源映射](../../codegraph/knowledge/sources/project-source-map.md)与[开发记录](../../codegraph/knowledge/history/20261108-hiklink-keychain.md)：记录兼容修改及验证边界。

结果是 macOS 过期后后台静候用户重新登录或插件配置正常更新，不再自动导入系统钥匙串令牌。手动登录、Windows 原有同步及 MOA 独立凭据语义保留。代码索引未覆盖 vendor `.mjs`，按技能缺口规则定向读取源码；仓库指引中的 integration-standard 和 local-checks 文档缺失，本次依当前认证契约和已有测试入口验证。

## 本地验证

- `node --test tests/auth.test.mjs`：修复前 4 PASS / 6 FAIL，修复后 10 PASS；重复检查的 macOS 凭据读取进程数从 6 或 3 降为 0。
- `node --test tests/auth.test.mjs vendor/hiklink-cli/src/client.test.mjs vendor/hiklink-cli/src/docCal.test.mjs`：17 PASS。
- `node --import tsx --test tests/hiklink-send.test.ts tests/core.test.ts tests/documents.test.ts`：43 PASS；覆盖冷却、恢复、暂停优先、消息与文档身份。
- `npm test`：416 PASS / 0 FAIL，原始输出 `.runtime/verification/auth-keychain-20261108/full-test.log`。
- `npm run typecheck`：PASS。
- `node --check vendor/hiklink-cli/src/auth.mjs`、`node --check vendor/hiklink-cli/src/cli.mjs`、`git diff --check`：PASS。
- `node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`node scripts/codegraph/bootstrap.mjs`：PASS；本地引用缺口为 0，外部引用不代表已访问验证。

未改页面，因此不执行浏览器或视觉回归；这两个 CLI 源脚本每次由新子进程直接加载，不需要重新构建宿主或客户端。未进行真实 OA 登录、macOS 授权 UI 操作、Windows 原生验证或对外发信。

## 安装准备

只读核对 desktop 安装链接仍指向 `.runtime/releases/491dbb6`，其中两个脚本与当前分支修复前版本逐字一致。隔离复制该安装源码作为 baseline 和 candidate：前者 6 项失败复现，后者 10 项通过。证据和带摘要的两文件计划在 `.runtime/environment-operations/hiklink-keychain-20261108/`。

待授权动作仅为先备份再替换该安装目录的 `vendor/hiklink-cli/src/cli.mjs` 和 `auth.mjs`；不切换安装链接、不重启 DSH、不改变宿主、客户端、指令、官方认证二进制、profile、凭据或业务数据。应用前需重新核对安装链接及两文件原摘要；回退只恢复这两个脚本。尚未执行安装写入，不能声称当前桌面已经停止弹窗。
