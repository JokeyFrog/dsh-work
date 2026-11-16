---
status: evidence
updated: 2026-11-16
---
# Windows Codex 会话权限映射与交互异常修复

## 范围与环境

用户要求定位并修复 DSH 插件使用 Codex CLI 时的模型校验、Windows 沙箱 1385 与 `approval request failed`；随后已自行重新配置模型，并明确 **原生对话菜单已选“完全权限”**。本轮不修改模型、凭据或全局 Codex 配置。基线为实际 fetch 的 `origin/develop` **102bad792a4323c479fe9f20fab84addc249c631**，任务分支 `codex/fix-windows-codex-interactions-20261116`。实现与记录随同一任务提交；截至本记录未合入、未安装或重载当前桌面 profile。

| 项目 | 实际版本 |
| --- | --- |
| Windows | 10 Enterprise 10.0.19044，x64 |
| DSH | 0.2.2-rc.3，Desktop ASAR 安装 |
| Codex CLI / npm 包 | 0.169.0 |
| Node.js（构建与测试） | v22.22.0 |
| 插件 | 0.3.1 |

模型路由继续按[执行契约](../project-harness.md#模型路由)校验 Responses 协议、HTTP(S) 地址与凭据边界；不通过时仍拒绝执行。本轮使用回环合成模型排除真实模型因素，没有替换用户模型，也没有验收更新后提供方的真实 API。

## 复现与根因

### 1. 诊断纠偏：用户全权模式不应落入只读沙箱

第一阶段固定 `read-only` / `never` 的复现确实表明本机受限沙箱登录失败，但没有覆盖用户已选“完全权限”的场景。用户澄清后发现更直接的插件缺口：旧桥接器未读取 DSH 当前会话的原生权限，普通手动对话继承 Codex 自己的权限配置；策略也只在线程创建时传递，没有在每个新回合更新。因此不能从只读差分的 1385 推导用户全权场景应修改 Windows 登录权。**此前把登录策略处置作为本次主修复方向的建议撤回。用户未确认执行过系统策略更改，本记录不推断已改。**

本机安装版 DSH 0.2.2-rc.3 的权限权威来源为 `@deepseek-ai/dsh-sandbox-policy` 与 `@deepseek-ai/dsh-user-approval` 两个服务，`@deepseek-ai/dsh-permission-presets` 的默认 full bundle 是 `danger-full-access` / `never`。不根据菜单文案、全局配置或进程默认值反推会话权限。实现见[权限适配](../../src/codex-policy.ts)与[会话桥接](../../src/dsh-codex-bridge.ts)：

- 普通对话在新回合提交前，从 `agent.ctx.sandboxPolicy.resolve({ session: agent.session })` 读取有效文件策略，从 `agent.ctx.approval.overrideOf(agent.session) ?? agent.ctx.approval.config.policy ?? "ask"` 读取有效审批设置。`ask` 映射 `on-request`，`never` 映射 `never`；完全权限对应 Codex YOLO 等价的 `danger-full-access` / `never`。
- 任一必要服务缺失或沙箱解析无结果时，整体回退 `read-only` / `never`；未知策略拒绝执行。不能把尚存的 full sandbox 与缺失的 approval service 拼成 YOLO。
- 线程 start/resume/fork 显式传 `sandbox` / `approvalPolicy`，每个 `turn/start` 显式传协议要求的 `sandboxPolicy` / `approvalPolicy`，避免续聊沿用旧策略。workspace-write 根来自 DSH resolver；Windows 子进程不扩展到仅文件工具支持的额外写根。
- 自动任务已有的显式 `selection.policy` 优先，保留固定只读或工作区写入及 `never` 的受限边界，不由原生权限菜单放宽。
- DSH 允许运行中切换权限。监听精确 Session 的 `session/event`，仅处理 `sandbox/mode` 与 `approval/policy`，在微任务中取消普通对话旧 run 并释放旧 executor；旧代 Session 事件不影响新会话。下一轮 `thread/resume` 保留历史，但不接回旧权限终端。
- executor 释放有独立于 finished callback 的两秒 stop 截止计时。即使展示收尾等待卡住的 `turn/steer` RPC，也会关闭旧 RPC 通道；已提交但未确认完成的执行保留 unknown/待核对，不能自动重派。

权限协议首次委派回归为 6 项、2 过 / 4 败，来自 `node --import tsx --test tests/codex-permissions.test.ts` 的委派测试标准输出，本地无单独日志。独立只读复核又发现“部分服务缺失合成 YOLO”和“挂起 steering 阻止 stop”两项；新增回归实际先红，原始记录 [.runtime/codex-permissions-review-red.log](../../.runtime/codex-permissions-review-red.log) 为 2 项均失败，修正后进入下方最终 44/44 通过结果。

### 2. 第一阶段固定只读差分：保留历史证据，不替代 full 验收

首个最小复现 `node --import tsx .runtime/codex-windows-probe.mjs` 经真实插件、原生 app-server 与合成 Responses 响应，仅要求运行 `Write-Output DSH_CODEX_SANDBOX_PROBE`，固定 `read-only` / `never`。实际工具结果为：

```text
exec_command failed: CreateProcess { message: "Rejected(\"Failed to create unified exec process: CreateProcessWithLogonW failed: 1385\")" }
```

随后新增可长期复跑的[差分验收](../../tests/codex-sandbox-contract.mjs)：原版 app-server 绕过插件执行循环，另一条走 `CodexHarness.start`，两者使用相同本机沙箱安装/配置与固定命令，模型响应由回环 HTTP fixture 提供，不授予任何审批。默认保持 `read-only` / `never`；仅显式增加 `--full-access` 才对该次 fixture 的两个临时线程指定 `danger-full-access` / `never`，不改全局配置，不因只读失败自动转为全权。

第一阶段运行 `node --import tsx tests/codex-sandbox-contract.mjs`，退出 **1**，证据 [.runtime/codex-sandbox-differential-final.log](../../.runtime/codex-sandbox-differential-final.log)；独立报告 [.runtime/codex-sandbox-check/4c83f0ef-9ebd-4fe1-b860-f9b3eccf5927/result.json](../../.runtime/codex-sandbox-check/4c83f0ef-9ebd-4fe1-b860-f9b3eccf5927/result.json)：

| 路径 | 回合 | 命令完成状态 | 退出码 | 额外审批 | 实际执行 | 分类 |
| --- | --- | --- | --- | --- | --- | --- |
| 原版 CLI | completed | failed | -1 | 0 | false | windows_logon_type_denied_1385 |
| 插件 | done | failed | -1 | 0 | false | windows_logon_type_denied_1385 |

不能把回合 completed 当成命令成功。成功判定需匹配父线程、回合与 call ID 的原生 commandExecution 事件、completed、exitCode=0 和输出标记的独立一行；命令或异常中的标记回显不计通过。两路各限时 45 秒，每次独立目录预写 running 并落 failed/passed，避免读取陈旧 PASS。原版 CLI 清理先发送 EOF 并等待 close，超时才对仍存活的自有 PID 做有界终止，不扫描或结束其他 Codex 实例。

对应版本的[官方 runner_client.rs](https://github.com/openai/codex/blob/rust-v0.169.0/codex-rs/windows-sandbox-rs/src/elevated/runner_client.rs) 使用沙箱账号和本机域 `.` 调用 `CreateProcessWithLogonW`，失败原样返回系统错误码，1385 不在凭据刷新重试集合中。[Microsoft 文档](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-createprocesswithlogonw)要求目标账号具有 Log On Locally 权限。该证据仍适用于后续独立排查受限模式的 SeInteractiveLogonRight / SeDenyInteractiveLogonRight，不是全权模式的修复前提。

此前只读系统核查证实 CodexSandboxOffline / CodexSandboxOnline 均存在、启用并属于 CodexSandboxUsers；沙箱日志报告 ACL refresh `errors=[]`，不证明登录成功。当前用户为未提升令牌，Security 4625、计算机 RSOP 与 `gpresult /scope computer /r` 读取均被拒绝。**未证实具体本地/域 GPO，也未从本机事件印证 LogonType=2。** 脱敏核查保存在 [.runtime/codex-windows-diagnostics/sandbox-readonly-summary.md](../../.runtime/codex-windows-diagnostics/sandbox-readonly-summary.md)。本轮未授予登录权、未改 ACL/账号或系统策略。

### 3. 插件审批异常误分类：已修复

原生交互经 `CodexHarness` → `codexInteraction` → DSH `userQuestions.ask`。原适配器无条件将任意异常转换为 `-32800 / Client interaction cancelled`，丢失真实交互故障类别。

新增[真实 stdio 回归](../../tests/codex-interaction-errors.test.ts)，从公开 start/request 边界注入实际 ask 服务故障，CLI fixture 回显真正收到的 JSON-RPC 回复。首次单条测试 **red**：期望 -32603，实际 -32800，约 0.83 秒；结构化空回答兼容与固定 SDK 分类也分别经历 red → green。

- 实际 signal 中止、标准 AbortError、ASK_ABORTED / ASK_CANCELLED 继续返回取消。
- 其他异常返回 `-32603 / Client interaction failed`，不再伪装成人工取消。
- NO_PROVIDER / CALLER_NOT_LIVE / DELEGATED_CALLER 只附固定、可操作恢复提示；不转发异常正文、堆栈、cause 或任意 code。
- 结构化确认空回答改为标准 DOMException AbortError，不依赖文案匹配；原生 `decision: cancel` 决策照常返回。

SDK 分类已由本机 DSH 0.2.2-rc.3 的 `@deepseek-ai/dsh-user-questions` 安装源码核对；ASK_ABORTED、CALLER_NOT_LIVE、DELEGATED_CALLER、NO_PROVIDER 均有实际定义，ASK_CANCELLED 保留桥接器既有兼容行为。固定诊断不代表已证实用户此前审批失败是上述哪一种；本轮未在用户真实会话触发新的人工审批。

### 4. 三项 Windows CLI 测试装置：已修复

原测试把 Node fixture 保存为无扩展名可执行文件，依赖 POSIX shebang；Windows spawn 并未启动对应模拟 CLI，造成 ENOENT、failed/unknown 与协议超时断言差异。将三处入口改为 `.mjs`，复用现有 codexLaunch 的 Node 脚本路径，不改生产可执行文件发现逻辑。修正后原生线程、跨回合子线程审批、取消与丢失 ACK 用例均通过，不能将旧装置失败归咎于 CLI 0.169.0。

## 验证

原始日志均在忽略的 `.runtime/`；文件名含 final 的第一阶段记录仍是当时结果，不冒充第二阶段最终验收。

### 第一阶段：历史结果

| 检查 | 结果 | 原始记录 |
| --- | --- | --- |
| 修复前 Codex 三文件基线 | 19 项，16 过 / 3 败 | codex-windows-baseline.log |
| 第一阶段 Codex 四文件聚焦 | **29/29 通过**，含新增 10 项交互分类/取消/敏感异常回归 | codex-windows-focused-final.log |
| 第一阶段 `npm.cmd run build` | **通过**，含 `tsc --noEmit` 检查 | codex-windows-build-final.log |
| 未改基线 102bad7：`npm.cmd test` | 988 项，949 过 / 39 败 | codex-windows-unmodified-baseline.log |
| 第一阶段 `npm.cmd test` | 998 项，961 过 / **37 败** | codex-windows-full-test-final.log |
| 第一阶段真实 CLI 只读差分 | 两路均 1385，命令均未执行，退出 1 | codex-sandbox-differential-final.log |
| 第一阶段 CodeGraph 1.6.0 bootstrap / explore、知识 audit --strict-all / export | 当时通过；提交快照从 Git 暂存内容的 LF 副本导出，避免 Windows 行尾造成全量摘要噪声；不覆盖第二阶段新增改动 | codex-windows-codegraph-final.log、codex-windows-explore.log、codex-windows-canonical-audit.log |
| 第一阶段 `npm.cmd run test:windows` | **失败**：识别到 codex-cli 0.169.0 后返回 Codex CLI 已退出，未进入后续文件读写/续聊验收，不记为平台通过 | codex-windows-platform-contract.log |

第一阶段集成中一次 992 项为 956 过 / 36 败，随后 998 项为 961 过 / 37 败；保留平台与 Store 并发波动，不将不同时间计数直接相减当作逐例稳定对照。PowerShell 的 npm.ps1 因签名策略被拒绝，实际使用官方 npm.cmd 入口，不改执行策略。

### 第二阶段：会话权限修复的最终结果

| 检查 | 最终结果 | 原始记录 |
| --- | --- | --- |
| 独立复核问题的 red 证据 | 2 项均失败：部分服务缺失未整体收紧、挂起回调阻止旧 executor 关闭 | codex-permissions-review-red.log |
| Codex 七文件聚焦回归 | **44/44 通过**，覆盖权限映射、线程/回合协议、任务优先、切换中止、旧 Session 隔离及独立 stop 截止计时 | codex-permissions-focused-final.log |
| `npm.cmd run build` | **通过**，含 tsc --noEmit | codex-permissions-build-final.log |
| `npm.cmd test` | **1013 项，976 过 / 37 败**，未通过全量门禁 | codex-permissions-full-test-final.log |
| 真实 CLI 全权差分：`node --import tsx tests/codex-sandbox-contract.mjs --full-access` | **原版 / 插件均命令 completed、exitCode=0、commandExecuted=true、审批 0；整体 passed** | codex-yolo-contract-final.log |
| 映射修复后的默认只读对照 | 原版 / 插件仍均为 1385、命令未执行、审批 0；保留原始文件名 | codex-readonly-contract-after-mapping.log |
| 第二阶段 CodeGraph bootstrap / explore | **通过**，针对本轮源码重新建立并探索索引 | codex-permissions-codegraph-final.log、codex-permissions-explore.log |
| 第二阶段 canonical LF audit --strict-all / export | **通过**，严格引用检查无阻断；从最终暂存内容的 LF 副本导出提交快照 | codex-permissions-canonical-audit-final.log、codex-permissions-canonical-export-final.log |

全权最终报告为 [.runtime/codex-sandbox-check/847880b6-bedd-4022-a10f-430c08ad165b/result.json](../../.runtime/codex-sandbox-check/847880b6-bedd-4022-a10f-430c08ad165b/result.json)，requestedPolicy 明确为 `danger-full-access` / `never`。只读报告为 [.runtime/codex-sandbox-check/7ca55eaa-e01f-4111-a162-1681ad85748d/result.json](../../.runtime/codex-sandbox-check/7ca55eaa-e01f-4111-a162-1681ad85748d/result.json)，requestedPolicy 明确为 `read-only` / `never`。这是实际原生 CLI + 回环合成模型验收，不是人工点击菜单后的桌面端到端验收。

最终全量失败仍涉及 POSIX 文件模式、临时 Git 工作区 EBUSY、远端取证/合并历史与 Store 并发文件竞争，但不能概括为“全部已知”或“零新增回归”。[逐名对照](../../.runtime/codex-permissions-failure-comparison.json)记录：相对未改 102bad7 基线，最终新增失败名为 `overlapping Store loads do not steal each other's pending state file` 与 `overlapping writers publish their own complete snapshot`；基线独有的四项为已修复的三项 Codex fixture 以及本次未失败的 `failed local validation never pushes or creates a PR`。相对第一阶段最终 37 败，仅 overlapping writers 一项为新增失败名，同时存在对应消失的失败；Store 并发波动与本轮改动的因果尚未证明，不能仅以总失败数相同宣称无回归。

随后隔离复测 Store：未改 102bad7 基线与当前均为 6 项、4 过 / 2 败，失败名同为 `overlapping Store loads do not steal each other's pending state file` 和 `one Store keeps save order and private file permissions`；`overlapping writers publish their own complete snapshot` 两边单跑均通过，记录为 [.runtime/codex-store-isolated-baseline.log](../../.runtime/codex-store-isolated-baseline.log) 与 [.runtime/codex-store-isolated-current.log](../../.runtime/codex-store-isolated-current.log)。[Store 实现](../../src/store.ts)与[Store 测试](../../tests/store.test.ts)相对 102bad7 无差异；该复测提供同机波动证据，但不证明全量不存在新增回归。不修改无关业务代码、不降低断言，全量门禁仍红。

## 交付与边界

源码差异审查与独立只读审查已完成上述修正。生产 Windows npm wrapper 路径在 EOF 后立即 kill 的进程树收尾风险继续登记为独立 **P2 待验证**；尚无本轮孤儿进程复现。本轮新增独立 stop 截止计时解决挂起 steering 阻塞旧 RPC 关闭，不代表整个 Windows wrapper 子进程树已彻底验收。

只交付源码、回归与文档，不发布 Release、不安装 profile、不重载桌面、不改系统登录策略，不向用户业务会话发测试消息。全权固定原生命令执行已通过；只读 1385、提供方真实模型 API、真实客户端人工审批、桌面菜单到工具的端到端部署及完整原生能力仍分别保留边界。全量检查仍失败，本轮只提交推送任务分支，不创建合入请求或合入 develop，也不覆盖期间其他人推进的远端改动。
