---
status: evidence
updated: 2026-11-16
---
# Windows Codex 沙箱与审批异常修复

## 范围与环境

用户要求定位并修复 DSH 插件使用 Codex CLI 时的模型校验、Windows 沙箱 1385 与 `approval request failed`。用户随后已重新配置模型参数；本轮不修改模型、凭据或全局 Codex 配置。基线为实际 fetch 的 `origin/develop` **102bad792a4323c479fe9f20fab84addc249c631**，任务分支 `codex/fix-windows-codex-interactions-20261116`。实现与记录随同一任务提交，未部署到当前桌面 profile。

| 项目 | 实际版本 |
| --- | --- |
| Windows | 10 Enterprise 10.0.19044，x64 |
| DSH | 0.2.2-rc.3，Desktop ASAR 安装 |
| Codex CLI / npm 包 | 0.169.0 |
| Node.js（构建与测试） | v22.22.0 |
| 插件 | 0.3.1 |

模型路由继续按[执行契约](../project-harness.md#模型路由)校验 Responses 协议、HTTP(S) 地址与凭据边界；不通过时仍拒绝执行。本轮使用回环合成模型排除真实模型因素，没有替换用户模型，也没有验收更新后提供方的真实 API。

## 复现与根因

### 1. 沙箱 1385：原版 CLI 与插件相同，系统问题未修复

首个最小复现 `node --import tsx .runtime/codex-windows-probe.mjs` 经真实插件、原生 app-server 与合成 Responses 响应，仅要求运行 `Write-Output DSH_CODEX_SANDBOX_PROBE`，固定 `read-only` / `never`。实际工具结果为：

```text
exec_command failed: CreateProcess { message: "Rejected(\"Failed to create unified exec process: CreateProcessWithLogonW failed: 1385\")" }
```

随后新增可长期复跑的[差分验收](../../tests/codex-sandbox-contract.mjs)：原版 app-server 绕过插件执行循环；另一条走 `CodexHarness.start`。两者使用相同本机沙箱安装/配置与固定只读命令，模型响应由回环 HTTP fixture 提供，不授予任何审批。

最终运行：`node --import tsx tests/codex-sandbox-contract.mjs`，退出 **1**，证据 `.runtime/codex-sandbox-differential-final.log`；本轮独立报告 `.runtime/codex-sandbox-check/4c83f0ef-9ebd-4fe1-b860-f9b3eccf5927/result.json`：

| 路径 | 回合 | 命令完成状态 | 退出码 | 额外审批 | 实际执行 | 分类 |
| --- | --- | --- | --- | --- | --- | --- |
| 原版 CLI | completed | failed | -1 | 0 | false | windows_logon_type_denied_1385 |
| 插件 | done | failed | -1 | 0 | false | windows_logon_type_denied_1385 |

不能把回合 completed 当成命令成功。成功判定需匹配父线程、回合与 call ID 的原生 commandExecution 事件、completed、exitCode=0 和输出标记的独立一行；命令或异常中的标记回显不计通过。两路各限时 45 秒，每次独立目录预写 running 并落 failed/passed，避免读取陈旧 PASS。原版 CLI 清理先发送 EOF 并等待 close，超时才对仍存活的自有 PID 做有界终止，不扫描或结束其他 Codex 实例。

对应版本的[官方 runner_client.rs](https://github.com/openai/codex/blob/rust-v0.169.0/codex-rs/windows-sandbox-rs/src/elevated/runner_client.rs) 使用沙箱账号和本机域 `.` 调用 `CreateProcessWithLogonW`，失败原样返回系统错误码，1385 不在凭据刷新重试集合中。[Microsoft 文档](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-createprocesswithlogonw)明确要求目标账号具有 Log On Locally 权限。因此应核对 **SeInteractiveLogonRight / SeDenyInteractiveLogonRight**，不是批处理或服务登录权。command runner 尚未创建，用户命令未执行。

只读系统核查证实 CodexSandboxOffline / CodexSandboxOnline 均存在、启用并属于 CodexSandboxUsers；沙箱日志报告 ACL refresh `errors=[]`，不证明登录成功。当前用户为未提升令牌，Security 4625、计算机 RSOP 与 `gpresult /scope computer /r` 读取均被拒绝。**本轮未证实具体本地/域 GPO，也未从本机事件印证 LogonType=2。** 脱敏核查原始记录 `.runtime/codex-windows-diagnostics/sandbox-readonly-summary.md`。

后续需 IT 管理员只读核对复现时间窗口 Security 4625 的账号、LogonType、Status/SubStatus，再核查允许/拒绝本地交互登录权及 winning GPO。Deny 优先于 Allow，须连同组成员关系判断。经管理员批准处置后重跑差分验收；插件不自动授予登录权、不改 ACL/账号、不换 shell 盲重试、不关闭沙箱、不切换 DSH 执行器绕过。

### 2. 插件审批异常误分类：已修复

原生交互经 `CodexHarness` → `codexInteraction` → DSH `userQuestions.ask`。原适配器无条件将任意异常转换为 `-32800 / Client interaction cancelled`，丢失真实交互故障类别。

新增[真实 stdio 回归](../../tests/codex-interaction-errors.test.ts)，从公开 start/request 边界注入实际 ask 服务故障，CLI fixture 回显真正收到的 JSON-RPC 回复。首次单条测试 **red**：期望 -32603，实际 -32800，约 0.83 秒；结构化空回答兼容与固定 SDK 分类也分别经历 red → green。

修复：

- 实际 signal 中止、标准 AbortError、ASK_ABORTED / ASK_CANCELLED 继续返回取消。
- 其他异常返回 `-32603 / Client interaction failed`，不再伪装成人工取消。
- NO_PROVIDER / CALLER_NOT_LIVE / DELEGATED_CALLER 只附固定、可操作恢复提示；不转发异常正文、堆栈、cause 或任意 code。
- 结构化确认空回答改为标准 DOMException AbortError，不依赖文案匹配；原生 `decision: cancel` 决策照常返回。

SDK 分类由本机 DSH 0.2.2-rc.3 的 `@deepseek-ai/dsh-user-questions/src/index.ts` 核对：ASK_ABORTED、CALLER_NOT_LIVE、DELEGATED_CALLER、NO_PROVIDER 均有实际定义；ASK_CANCELLED 保留桥接器既有兼容行为。固定诊断不代表已证实用户此前审批失败是上述哪一种；本轮未在用户真实会话触发新的人工审批。

### 3. 三项 Windows CLI 测试装置：已修复

原测试把 Node fixture 保存为无扩展名可执行文件，依赖 POSIX shebang；Windows spawn 并未启动对应模拟 CLI，造成 ENOENT、failed/unknown 与协议超时断言差异。将三处入口改为 `.mjs`，复用现有 codexLaunch 的 Node 脚本路径，不改生产可执行文件发现逻辑。修正后原生线程、跨回合子线程审批、取消与丢失 ACK 用例均通过，不能将旧装置失败归咎于 CLI 0.169.0。

## 验证

原始日志均在忽略的 `.runtime/`；测试结果保持实际文件名和逐字版本号。

| 检查 | 结果 | 原始记录 |
| --- | --- | --- |
| 修复前 Codex 三文件基线 | 19 项，16 过 / 3 败 | codex-windows-baseline.log |
| 最终 Codex 四文件聚焦回归 | **29/29 通过**，含新增 10 项交互分类/取消/敏感异常回归 | codex-windows-focused-final.log |
| `npm.cmd run build`（含 tsc --noEmit） | **通过** | codex-windows-build-final.log |
| 未改基线 102bad7：`npm.cmd test` | 988 项，949 过 / 39 败 | codex-windows-unmodified-baseline.log |
| 最终：`npm.cmd test` | 998 项，961 过 / **37 败** | codex-windows-full-test-final.log |
| 最终真实 CLI 差分 | 两路均 1385，命令均未执行，退出 1 | codex-sandbox-differential-final.log |
| CodeGraph 1.6.0 bootstrap / explore、知识 audit --strict-all / export | 通过，实际代码索引已建立，严格引用检查无阻断；提交快照从 Git 暂存内容的 LF 副本导出，避免 Windows 行尾造成全量摘要噪声 | codex-windows-codegraph-final.log、codex-windows-explore.log、codex-windows-canonical-audit.log |
| `npm.cmd run test:windows`（既有平台自检入口） | **失败**：识别到 codex-cli 0.169.0 后返回 Codex CLI 已退出，未进入后续文件读写/续聊验收，不记为平台通过 | codex-windows-platform-contract.log |

最终全量失败仍涉及 POSIX 文件模式断言、临时 Git 工作区的 EBUSY、Git 远端取证/合并历史与 Store 并发文件竞争。三个 Codex 装置失败已消除；Store 与临时目录用例在同机运行间有波动：集成中一次 992 项为 956 过 / 36 败，最终 998 项为 961 过 / 37 败，不将两个不同时刻计数相减当成严格逐例稳定对照。原样保留这些失败，不修改无关业务代码或降低断言。PowerShell 的 npm.ps1 因签名策略被拒绝，实际使用官方 npm.cmd 入口，不改执行策略。

源码差异审查与独立只读审查已完成。独立审查发现的诊断假阳性、陈旧报告、共享超时和原版 CLI 清理问题已在本轮收紧。另发现生产 `CodexHarness.stop` 在 Windows npm wrapper 路径使用 EOF 后立即 kill 的进程树收尾风险，登记为独立 **P2 待验证**：尚无本轮孤儿进程复现，不解释 1385，也不是审批修复引入；本轮不扩展修改持久线程/unknown 生命周期，不宣称该项已修复。

## 交付与边界

只交付源码、回归与文档，不发布 Release、不安装 profile、不重载桌面、不改系统登录策略，不向用户业务会话发测试消息。模型更新后的真实 API、真实客户端审批与 Windows 原生工具正常执行仍未通过；当前 1385 明确保留为系统阻塞。全量检查仍失败，任务分支提交推送后不创建合入请求或合入 develop。
