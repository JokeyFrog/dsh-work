---
status: evidence
updated: 2026-11-09
---
# 钥匙串修复合入 develop 与统一发布验收

用户要求将本机已有的钥匙串登录修复合入 develop，并让后续部署统一使用 develop。本轮从 `02819e7` 起移植 `c4bf488`，生成 `fc63cb271d894d0720f9be059b11bbb60dd6bd45` 并推送到远端 develop。唯一合并冲突为生成的文档图，已从实际文档重新导出。

## 实现与回归

macOS 后台读取系统令牌默认使用非交互模式，过期检查不会调用会显示钥匙串窗口的进程。用户主动 login 在官方认证成功后显式允许读取匹配账号的钥匙串。Windows 原系统同步路径保留。

认证源码和测试与原修复逐字一致。主控、待办界面及其构建输入与上一版 develop 一致。本轮修改 vendor/hiklink-cli/src/auth.mjs、cli.mjs、tests/auth.test.mjs、vendor/PROVENANCE.md，以及认证能力、来源映射、部署契约与验证记录。

| 实际检查 | 结果 |
| --- | --- |
| `pnpm test` | 428 项通过，0 失败、0 跳过。包含本地过期 JWT、HTTP 401、不透明令牌、服务端提前失效、拒绝钥匙串、缺失凭据、主动登录、MOA 隔离和 Windows 同步。 |
| `pnpm run build` | 类型检查及宿主、客户端、Work 页面构建通过。 |
| 安装 Electron 执行 tests/dsh-controller-contract.mjs、tests/dsh-channel-contract.mjs、tests/dsh-plugin-contract.mjs | 三项隔离 SDK 检查通过。 |
| 实际安装目录的认证模块 | Node 与 DSH Electron 各 10 项通过。 |
| Electron 启动 3 个新的实际 CLI 入口进程，隔离过期配置与本地 HTTP 服务 | 3 次按预期返回认证失效，凭据进程启动数为 0。 |
| 当前账号会话列表只读请求 | 退出码 0、业务 errcode 0、凭据进程启动数为 0。 |
| CodeGraph bootstrap、knowledge audit --strict-all、knowledge export、`git diff --check` | 通过，本地文档引用缺口为 0。 |

实际登录及 Windows 同步行为由隔离回归覆盖。本轮没有代填真实密码或触发真实钥匙串授权。真实只读成功反映当前已有凭据有效。

## 完整 develop 发布

发布目录 .runtime/releases/fc63cb271d89 的 HEAD 为上述 develop 提交，Git 工作树干净，独立源码覆盖项为 0。完整构建产物从已测试的同提交工作副本逐文件校验后复制，官方认证程序随同补齐。25 份发布文件均有摘要绑定；与前一安装目录逐文件比较，实际运行文件字节相同，原两份独立修复现在已是 develop 的跟踪源码。

正常退出旧进程 14649/14675，备份 hikwork、sessions 和 desktop profile 后，原子切换安装链接并执行 `pnpm run install:dsh`。新进程 59060/59084 启动，后端监听 127.0.0.1:57304。实际安装链接和全部发布文件摘要吻合，原生 Work 消息页正常加载。

原 6 个项目、156 项待办、31 条执行记录和 4764 条消息的全部 ID 保留，1488 份原会话文件按原始长度核对摘要一致。profile 仅插件路径变化，账号身份与部署前的暂停设置一致。停机前工作台已经是未暂停状态，本轮沿用该设置。

部署契约现规定发布源码统一取 origin/develop 的选定完整提交。组件清单、备份、构建与认证日志、acceptance.json 和 retention.json 位于 Git 忽略的 .runtime/environment-operations/keychain-develop-20261109。此前的发布目录继续保留用于回滚。
