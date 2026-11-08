---
status: evidence
updated: 2026-11-08
---
# HikLink 登录过期后的 macOS 钥匙串弹窗

结论：PASS。代码修复、本地回归及经用户明确授权的当前桌面安装已完成。适用于 amr-test-work 0.2.0、内置 hiklink-cli 1.2.0，修复提交 `c4bf488f385faa32118bc1cb51ff372d8af8da91`。没有打开的关联 GitLab Issue，按用户直接修复请求执行。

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

准备的动作仅为先备份再替换该安装目录的 `vendor/hiklink-cli/src/cli.mjs` 和 `auth.mjs`；不切换安装链接、不重启 DSH。回退只恢复这两个脚本，不恢复或覆盖业务数据。

## 当前桌面应用与验收

用户在本对话明确选择“应用到当前桌面（推荐）”。应用前再次核对安装链接、两文件旧摘要、备份和候选摘要全部符合计划；真实工作台 account.status=expired、paused=true、有认证恢复计划、无运行中的 worker。按 cli.mjs 再 auth.mjs 的顺序原子替换，安装链接与 DSH 进程保持不变。

两文件安装后 SHA256：

| 文件 | SHA256 |
|---|---|
| `vendor/hiklink-cli/src/cli.mjs` | `17b7161d3ee61d678e203b61629cad7400b33299fcb32c89fba624863889bfbb` |
| `vendor/hiklink-cli/src/auth.mjs` | `1de983a96804fc48428c9d0ef92215d2e60c874b1e3b1e1af08258815755ac58` |

宿主 lib、客户端 dist、agent、src、assets、官方认证二进制、包与 bundle 配置、desktop profile、HikLink/MOA/平台凭据以及应用 Info.plist 的前后摘要全部一致。未重建或替换其他组件，未重启、改写账号状态、凭据或业务数据。

执行 `node .runtime/environment-operations/hiklink-keychain-20261108/verify-installed.mjs`，于北京时间 2026-11-08 19:49:15 完成：

- 从**实际安装目录**导入认证模块，Node 与 DSH 自带 Electron 分别运行完整 10 项认证回归，均 10 PASS / 0 FAIL。
- 以 DSH 自带 Electron 启动 3 个新的实际 CLI 入口进程，使用隔离过期配置和本地 HTTP 服务；3 次均正常返回认证失效，凭据进程启动数为 0。
- 对当前账号仅调用只读会话列表，HTTP 业务结果 errcode 40030、退出 1，凭据进程启动数为 0。验证入口在进程边界阻止意外认证程序启动，避免验收自身产生弹窗；未将原始响应写入证据。
- 随后对真实后台约 55 秒进行 12 次只读采样，观察到 authRecovery 的下一次检查时间推进一轮，所有采样均未出现 `/usr/bin/security`；DSH 主进程及后端 PID 与应用前一致。

证据为上述忽略目录下的 `plan.json`、`acceptance.json`、`background-observation.json`、`installed-node-test.log`、`installed-electron-test.log` 和 `retained-before.json` / `retained-after.json`。备份仍保留，无需回退。修复阻止后台钥匙串弹窗，不续期旧令牌；用户需在工作台主动正常登录以恢复消息同步，真实重新登录后的恢复未在本轮执行。
