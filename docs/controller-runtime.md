---
status: current
updated: 2026-11-15
---
# 主控常驻运行

本轮吸收 [Building always-on agents](https://claude.com/resources/articles/building-always-on-agents) 的持久输入、独立计时、记忆、延后授权和 outbox 分工。工作台已有的来源取证、生命周期、记忆和审批继续各自负责业务语义；本轮补齐输入准入与运行唤醒的边界。

| 职责 | 工作台中的实现与恢复依据 |
| --- | --- |
| 输入准入 | `ControllerInbox` 在模型排队前保存现有 `messages`，沿用 `triaged` / `completedInputs` 判定处理结果 |
| 到期唤醒 | `PeriodicTask` 只触发检查；生命周期 `nextCheckAt`、消息重试、outbox `nextAttemptAt` 保存在原状态中 |
| 记忆与外部事实 | 现有 memory、来源 ID 和归档；使用时仍按证据规则读取并校验 |
| 延后决策 | 现有待办、澄清、合入确认与原生 Codex 审批；不因轮询增加授权 |
| 通知投递 | `ControllerOutbox` 独立于模型整理和消息同步，使用持久通知及稳定投递键 |

## 输入与恢复

直接输入先检查账号、主控项目、暂停和通道 generation，再经工作台状态写队列保存。原生输入沿用 native 来源 ID；HikBot 以项目、appId、generation 和消息 ID 生成稳定来源 ID。相同来源在进程内共用一份进行中的结果，正文冲突拒绝接收。已完成来源不重复处理；等待模型的来源不同时交给后台 worker。

输入与引用中的登录内容先经现有脱敏，再进入磁盘。进程退出后，尚未完成的来源由原消息 worker 重新取得证据并提交；模型回合、业务输出和外部写入仍按各自已有回执规则处理，不声称跨进程 exactly-once。HikBot 旧 generation 的来源不在换绑后继续进入新通道。原生会话启动重放跳过已经被当前输入队列或模型活动占用的来源。

## 通知投递

通知继续保存于 `channelNotices`，只新增可选 attempts、nextAttemptAt、error，旧状态无需破坏性迁移。每秒独立检查，每次最多尝试 20 条；不满足通道或会话就绪条件的通知保留待发。发送前先保存尝试次数和下一次时间，再复查账号、暂停、项目绑定、generation、会话及合入目标版本。

同一通知分片按顺序发送。失败后按 1 秒起的指数退避，最大 15 分钟；同一分片等待期间允许处理其他通知。实际离线转在线会使当前 generation 的待发项立即就绪。两种传输沿用稳定键：HikBot 使用通知 ID 的摘要，原生记录使用通知 ID，接收端负责去重。

已确认排队保存 queuedAt；投递结果不明保存 unknown，同组未发送片段取消，等待核对，不自动续发。过期、换绑或已失效的合入确认取消。通知保留期为七天，终态旧正文清空；重试等待或空队列不每秒重复写盘。

## 周期任务

同步、事项检查和通知投递分别持有一个 `PeriodicTask`。重复 start 不叠加计时器；一个 pass 完成后才安排下一次；stop 清除计时器并阻止在途回调重新启动。Workbench 卸载为终态，重载创建新的实例，沿用现有 abort 和 Store.dispose 防止旧实例继续提交。

同步仍按健康 10 秒、错误 30 秒检查，事项检查为 10 秒；它们不承载持久业务任务，实际到期与可执行性始终重新读取状态。验收与边界见[本轮记录](verification/2026-11-15-always-on-codex-boundaries.md)。
