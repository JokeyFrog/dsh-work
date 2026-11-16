---
status: historical
updated: 2026-11-16
---
# Windows Codex 会话权限映射、交互错误分类与沙箱核验

## 起因与诊断纠偏

用户报告 DSH 插件内 Codex CLI 的 Responses 校验、CreateProcessWithLogonW 1385 与 approval request failed，要求修复；随后已自行重配模型，并明确原生对话权限菜单已选“完全权限”。按[执行契约](../../../docs/project-harness.md)保留官方 CLI 的执行、审批与线程归属，DSH 当前会话则是执行权限的权威来源。

第一阶段固定只读 / never 的原版 CLI 与插件差分均返回 1385，证明该受限路径在本机失败，但未覆盖用户全权场景。此前将 Windows 登录权核查作为主修复方向的建议已撤回：用户选择 full 应映射 Codex YOLO 等价权限，不能要求用户为此修改系统登录权。用户未确认执行过策略更改，不推断已经改过。原始账号/组存在及日志 ACL refresh 成功的记录继续保留；无权读取的 Security 4625、RSOP/GPO 不构成具体拒绝策略证明。

## 实现与提交

基于实际远端 develop `102bad792a4323c479fe9f20fab84addc249c631`，任务分支 `codex/fix-windows-codex-interactions-20261116`；实现、测试与本记录随同一任务提交，不覆盖期间其他人推进的远端变更。

- [权限适配](../../../src/codex-policy.ts)从精确 Agent Session 的 DSH sandbox/approval 服务读取策略。普通对话的 full / never 映射 `danger-full-access` / `never`；任一必要服务缺失整体回退只读 / never，未知值拒绝。自动任务已有显式受限快照优先。
- [CLI 适配器](../../../src/codex-harness.ts)在线程 start/resume/fork 传原生 sandbox/approvalPolicy，每个 turn/start 再显式传 sandboxPolicy/approvalPolicy，不沿用个人 Codex 权限默认值。
- [桥接器](../../../src/dsh-codex-bridge.ts)监听同一 Session 的 sandbox/mode、approval/policy 事件，在微任务中取消普通对话旧 run、释放旧 executor，隔离旧代 Session 通知。下一轮 resume 保留历史，不接旧权限终端。释放有独立两秒 stop 截止计时，挂起的 steering 或 finished 展示回调不阻止旧 RPC 通道关闭；unknown 不自动重派。
- 原生交互区分 -32800 取消和 -32603 故障，仅返回固定安全诊断，不传播任意异常正文、堆栈、cause 或未知 code。结构化确认空回答采用标准 AbortError。
- 三项旧 CLI fixture 使用 `.mjs`，纠正 Windows 无法启动无扩展名 shebang 的装置缺陷；新增真实 stdio 分类、会话权限及协议回归。[差分检查](../../../tests/codex-sandbox-contract.mjs)默认只读 / never，仅显式 `--full-access` 测试本次两个临时线程的 full / never，不修改全局配置。

## 分阶段证据

[完整验证](../../../docs/verification/2026-11-16-codex-windows-interactions.md)保留以下不同阶段，不以全量失败总数相等证明无回归：

1. 第一阶段：Windows 10 Enterprise 10.0.19044 / DSH 0.2.2-rc.3 / Codex CLI 0.169.0，聚焦 29/29、构建通过；未改基线 949/988 通过，第一阶段最终 961/998 通过、37 败；固定只读两路均 1385。此阶段的 CodeGraph 检查通过仅是当时事实。
2. 第二阶段：初次委派权限协议回归 6 项中 2 过 / 4 败，证据来自委派标准输出，本地无单独日志。再审发现部分服务缺失组合成 YOLO、挂起回调阻止 stop 两项，实际回归先红，落盘为 [.runtime/codex-permissions-review-red.log](../../../.runtime/codex-permissions-review-red.log)，修正后最终七文件 **44/44**、构建通过。
3. 最终全量 **1013 项，976 过 / 37 败**。逐名比较相对未改基线新增两个 Store 并发失败名，相对第一阶段新增 overlapping writers；隔离复测时未改基线与当前各 6 项、4 过 / 2 败，失败相同，overlapping writers 两边单跑都过。Store 实现与测试相对基线无差异，但波动因果仍未证明，不宣称零新回归，全量门禁仍红。
4. 最终真实 CLI 全权差分，原版与插件均命令 completed、exitCode=0、commandExecuted=true、审批 0，报告为 [.runtime/codex-sandbox-check/847880b6-bedd-4022-a10f-430c08ad165b/result.json](../../../.runtime/codex-sandbox-check/847880b6-bedd-4022-a10f-430c08ad165b/result.json)。默认只读对照仍 1385；全权通过不代表受限系统策略已修复。
5. 第二阶段 CodeGraph bootstrap / explore 已通过；最终 canonical LF audit --strict-all / export **通过**，严格引用检查无阻断；提交快照从全部暂存内容的 LF 副本导出，保留本轮独立日志，不沿用第一阶段结果。

## 交付边界

上述实机执行是实际 CLI 与回环合成模型，不是用户提供方真实 API、人工 UI 审批或当前桌面部署验收；此前真实审批失败的具体 SDK code 仍未确认。没有修改系统登录权、ACL、账号、模型或全局 Codex 配置。

Windows npm wrapper 立即 kill 的整进程树收尾仍为 **P2 待验证风险**，未取得孤儿进程复现。新增 stop 截止计时只解决卡住收尾时的旧 executor/RPC 关闭，不宣称整个进程树已彻底解决。全量检查仍红，本轮只提交推送任务分支，不创建合入请求或合入 develop；截至记录未发布、安装或重载当前桌面。
