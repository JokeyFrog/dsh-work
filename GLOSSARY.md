# Algorithm Component Test Platform

工作台把工作消息整理为可追踪的事项，并将确定的工作交给对应执行目标。

## Language

**主控 Agent（Controller）**：面向当前用户的工作协调者，持续发现待处理工作、结合历史完善事项并选择已授权的派发路径。
_Avoid_：把主控称为执行 worker。

**待办（Todo）**：一项可独立追踪的工作诉求，包含来源、处理建议和当前进展；多条补充消息可以属于同一待办。

**执行 worker**：实际承接待办的本地 DSH 项目或云 Agent。
_Avoid_：Superagent worker（本项目不使用上游执行器）。

**派发规则（DispatchRule）**：用户明确配置的自动执行条件及执行目标，决定哪些待办可以无需逐项确认地交给 worker。

**工作记忆**：用户明确表达的工作习惯及已发生工作的可追溯记录，供后续判断参考。
