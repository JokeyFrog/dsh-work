---
status: historical
updated: 2026-11-16
---
# Windows Codex 交互错误分类与沙箱核验

## 起因与决定

用户报告 DSH 插件内 Codex CLI 的 Responses 校验、CreateProcessWithLogonW 1385 与 approval request failed，并要求修复；随后已自行重配模型。按[执行契约](../../../docs/project-harness.md)保留原生 Codex 的工具、审批、沙箱与线程归属，不通过切换执行器或关闭沙箱掩盖故障。

## 实现与提交

基于实际远端 develop `102bad792a4323c479fe9f20fab84addc249c631`，任务分支 `codex/fix-windows-codex-interactions-20261116`；实现、测试与本记录随同一任务提交。

- `CodexHarness` 区分 -32800 取消和 -32603 交互故障，仅返回固定安全诊断，不传播任意异常文本、堆栈、cause 或未知 code。
- 结构化确认空回答采用标准 AbortError；三项旧原生 CLI 测试 fixture 使用 `.mjs`，纠正 Windows 无法启动无扩展名 shebang 的装置缺陷。
- 新增十项真实 stdio 回归及独立原版 CLI/插件沙箱差分检查；差分只读、禁止审批、使用回环合成模型，严格绑定原生命令完成状态、退出码和输出标记。

## 证据与边界

[完整验证](../../../docs/verification/2026-11-16-codex-windows-interactions.md)记录 red→green、真实版本与原始日志名。Windows 10 Enterprise 10.0.19044 / DSH 0.2.2-rc.3 / Codex CLI 0.169.0：聚焦 29/29、构建通过；未改基线全量 949/988 通过，最终全量 961/998 通过，仍有 37 项失败及平台波动，不降低无关断言。

原版 CLI 与插件均在命令创建前返回 1385；应由管理员核对 SeInteractiveLogonRight / SeDenyInteractiveLogonRight、Security 4625 与 winning GPO。当前令牌无权读取这些系统证据，具体拒绝策略未证实，不改 ACL、账号、系统策略或全局 Codex 配置。错误分类修复不等于 Windows 原生执行恢复，也未确定此前真实审批故障具体 SDK code。

审查另登记生产 Windows npm wrapper 立即 kill 的进程树收尾 **P2 待验证风险**，未取得孤儿进程复现，不扩大本轮生命周期修改。源码提交推送后因全量检查失败保留任务分支，不创建合入请求或合入 develop；未发布、安装或重载当前桌面。管理员处置后重跑[差分验收](../../../tests/codex-sandbox-contract.mjs)。
