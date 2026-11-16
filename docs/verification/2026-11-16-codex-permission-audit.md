---
status: evidence
updated: 2026-11-16
---
# Codex CLI 合入版权限完整性复审

## 结论与版本

**不能把此前 Windows 全量通过解释为权限异常已经全部解决。** 会话权限映射和 Windows 文件竞争修复有真实证据，本次实际 DSH SDK 又发现服务访问缺口；受限模式 1385、Windows 最新桌面加载与人工审批仍需实机验收。用户随后明确先完成综合评审与当前环境可做的优化，本轮不发布或重载桌面。

基线为重新 fetch 的 `origin/develop` **cbf7f73c5b0437e92fe2b7509b51e6f9c9bd9ed3**。[!114](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/114) 已实查为 merged，source `03aad932731fc056b0a9f6d6005b873dba4dba47`、merge `0145a603ef063724678e336cbad1a9436f96af89`。前轮“未合入”是历史阶段。

本轮环境为 **macOS arm64 / Node 24.15.0 / DSH SDK 0.2.2-rc.2**，分别使用实际 **Codex CLI 0.147.0、0.169.0**。后者安装在忽略的独立运行目录，不替换用户 CLI。已安装 DSH app.asar 摘要仍为 `1535941c163698d68a0cf45dd06e1ce1a18a308108d9b84076074f35a6e9c39d`，与提取 SDK 来源一致。Windows 10 / DSH 0.2.2-rc.3 的结论仅引用[前轮原始验收](2026-11-16-windows-full-suite.md)，本轮未重新访问 Windows 机器。

## 分层判断

| 层级 | 已修复与本次证据 | 判断与边界 |
| --- | --- | --- |
| CLI 底座 | 官方 app-server 保留工具循环、Responses、上下文与会话；两版 CLI 原生契约均通过，含终端跨回合和 resume/fork。 | 主链保持原生能力；不证明任意第三方提供方协议或长期运行。 |
| 会话权限 | !114 显式映射 thread/每个 turn，自动任务快照优先；本次修正真实 Cordis 服务访问。 | “全权落入只读”已修，本轮另补服务作用域异常。缺少服务仍整体 read-only/never，未知策略拒绝。 |
| 工具调用 | 实际 SDK driver 的读取、全权写入、审批取消、Steer/ACK、附件通过。 | Codex 工具不进入 DSH 执行器，DSH 工具守卫不约束 Codex；必须分别核对回合、命令退出码与实际文件效果。 |
| MCP | 两版 CLI 实际工具、图片、类型表单与会话授权通过；补齐问答服务访问、问题 ID/本次允许范围及迟到取消检查。 | 服务凭据、服务端授权与工具审批独立于 shell 文件沙箱；只读任务不等于所有远端 MCP 只读。DSH 注册不等于 Codex 原生注册。 |
| Skill | CLI 实际加载 `.agents/skills` 正文并执行脚本；两版 CLI 三种模式均通过。 | 技能加载不授予执行权限。记忆中心的 `.dsh/skills`、`.dsh/memory-center.json` 属于 DSH 入口，不能凭 DSH“安装成功”推断 Codex 生效。见[安装实现](../../src/memory-install.ts)、[DSH 注册](../../src/memory-tools.ts)。 |
| 文件与系统 | 前轮修复 Windows 路径、Store EPERM/EACCES/EBUSY 原子重试及临时目录清理；本次矩阵核对真实磁盘效果。 | macOS 只读可读不可写；workspace-write 可写项目、拒绝项目外；全权两处均可写。Windows 1385 仍待解决，0600 创建意图不等于 NTFS ACL。 |
| 进程退出 | 原 EOF 后立即 kill 无法完成清理的真实子进程回归先红后绿；修为 EOF 优先及有界终止。 | 本机正常和挂起进程收尾通过；Windows PID 子树分支已有测试，实机结果仍待取得。 |

官方也区分文件/网络沙箱与审批策略：[Windows sandbox](https://learn.chatgpt.com/docs/windows/windows-sandbox)。MCP 可有独立的服务/工具审批配置：[MCP 配置](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)。当前官方说明不替代对应旧版本实测。

## 新发现与优化

1. **宿主服务访问 P1**：基线 SDK driver 首个 Codex 回合报 `cannot get property "sandboxPolicy" without inject`。新增真实 Cordis 兄弟插件/消费作用域回归重复复现。普通对象测试未覆盖服务代理约束。现用精确 `agent.ctx.get(name)` 公共 API 读取仍活动的 sandbox、approval、userQuestions，不跨会话取值。缺失/卸载回退与实际调用通过；缺问答服务返回固定 NO_PROVIDER。
2. **审批范围及取消 P2**：MCP 曾读取回答数组第一个元素，并可把未提供的“始终允许”转成持久授权。三条先红回归现按问题编号、单个选择及原请求选项校验。第四条回归确保取消后到达的“允许”不被返回；所有问答 await 后再次检查 signal。交叉审查又发现额外权限及 MCP url/普通确认存在同类取首回答问题，新增五项先红回归，统一用精确问题 ID、唯一回答和单个有效选项取值；多选或重复回答不授予权限。
3. **启动器退出 P2**：真实 Node 子进程在 EOF 后延迟完成自有清理，原实现提前 kill，回执未生成。现先 EOF 等 1 秒；仍存活时 Windows 用本次 PID 的 `taskkill /T /F`（3 秒限时），其他系统 TERM 后最多再等 1 秒 KILL。运行中 release 先取消，独立两秒截止计时保证进入 stop；stop 阶段即时关闭 RPC，正常回合仍保留 executor。Windows 整进程树实机结论不提前关闭。
4. **验收补强**：SDK driver 原 fixture 没注册会话权限服务，现注册真实 SessionProjectionRegistry、SandboxPolicyService、ApprovalService，用真实 session 事件切换 full/never 和 read-only/ask。新分层矩阵核对 thread/turn/call ID、completed、exitCode=0、输出独立行与磁盘效果，不把模型末句或命令回显当成功。每次独立 running/passed/failed 报告，清理失败写 failed。

## 验证

原始日志位于忽略的 `.runtime/permission-audit/`，合成模型/MCP 不访问业务服务。

| 检查 | 结果 | 原始日志 |
| --- | --- | --- |
| 新退出/MCP 回归 | 初始 4 项失败；追加迟到审批后审批 4 项失败，修后通过 | regressions-red.log、approval-red.log |
| SDK 原路径 | 首轮 property 失败；修后原 fixture 因缺服务落入 never，补真实服务后通过 | dsh-driver-baseline.log、dsh-driver-policy.log |
| 实际 Cordis 作用域 | 先红后绿，含缺服务和卸载 | services-red.log、services-green.log |
| 权限/退出/MCP 聚焦 | 14/14，含真实挂起进程有界退出 | targeted-final.log |
| 两版 CLI 原生完整契约 | 均通过：目录、终端、文件、Skill、MCP/图片/表单/会话授权、resume/fork | native-baseline.log、native-0169.log |
| 两版 CLI + 实际 DSH driver | 均通过，各 18 次合成请求，含 full 文件写入和后续审批取消 | dsh-driver-green.log、dsh-driver-0169.log |
| 两版 CLI 分层矩阵 | 各 3/3；每种模式均验证 Skill、脚本、MCP、读写边界 | matrix-0147.log、matrix-0169.log |
| 首轮全量/构建 | 1085/1085，0 skipped/cancelled；构建含类型检查通过；之后新增两项需最终复验 | full-tests.log、build.log |
| 交叉审查前全量/构建 | 1087/1087，0 failed/cancelled/skipped；构建含类型检查通过 | full-tests-final.log、build-final.log |
| 同类授权缺口回归 | 新五项先红；修后与相邻交互/边界合计 **27/27** | all-approval-red.log、all-approval-green.log |
| 审查修正后最终门禁 | **1092/1092，0 failed/cancelled/skipped；构建含类型检查通过** | full-tests-reviewed.log、build-reviewed.log |
| 最终原生及宿主复验 | CLI 0.147 原生工具/Skill/MCP/会话授权契约、CLI 0.169 + DSH driver、真实 Cordis 服务及 DSH 通道契约均通过 | native-reviewed.log、dsh-driver-reviewed.log、services-final.log、dsh-channel-final.log |
| 代码/文档知识检查 | bootstrap、strict-all audit、export 通过，open local gaps 与 blocking 均为 0；既有 2 项 unavailable 原文未作为本轮结论依据 | codegraph-final.log、knowledge-audit.log、knowledge-export.log |

## Standards

独立规范审查：硬性违规 0 项，结构性改进建议 0 项。修改集中于调用边界；模拟、实际 SDK/CLI、Windows 待验结果分别记录。

## Spec

独立规格审查发现 1 项 P2 与 1 项 P3：额外权限仍读取其他问题回答、运行中释放时序表述过强。P2 已补五项先红后绿回归并统一所有单选授权；P3 已改为取消后最多两秒进入 stop，stop 再关闭 RPC。其余新改未发现阻断问题。

## Windows 复跑与未验项目

最终提交检出后，使用原 Windows 用户与原生 CLI：

```powershell
npm.cmd ci
npm.cmd test
npm.cmd run build
npm.cmd run test:windows -- --full-access
node --import tsx tests/codex-permission-matrix.mjs --all
node --import tsx tests/codex-sandbox-contract.mjs
node --import tsx tests/codex-sandbox-contract.mjs --full-access
```

矩阵默认只验 read-only/workspace-write；`--full-access` 仅全权；`--all` 明确验三种模式。项目外探针在本次专属用户目录，避开 sandbox 原本允许的系统临时目录；有界清理、独立 CODEX_HOME 与回环模型/MCP，不改个人配置、用户组或登录权，不因 1385 自动放宽权限。

分别保留当前桌面实际加载提交/版本、菜单到工具的权限、人工允许/拒绝/关闭及 MCP 问答、Skill 脚本、权限切换/退出后的进程树、真实业务 MCP 凭据与资源授权。1385 保留失败并用 Windows/域策略证据定位，不能用全权通过覆盖。!114 Windows 1078/1078 和全权三轮通过，与本轮 macOS 证据各自记录，不合并计数。

## 交付版本

实现提交 `cb875ab` 已推送任务分支 `codex/codex-windows-permission-audit-20261116`。随后集成远端 `5f0c577d5d7128b01e8e5dd69890cce628b1b6e1` 的推荐覆盖部署文档，仅源映射与派生快照冲突，保留双方内容并重建。生产代码和测试未变化，1092 项及原生验证结果仍对应本次交付代码。交付入口为 [MR !117](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/117)，目标 develop；合入按 MR 与远端包含关系核对，不代表已经部署。
