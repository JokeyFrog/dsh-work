---
status: historical
updated: 2026-11-04
---
# HikLink 到本地与云端 Agent 的协作设计

用户要求协作图和设计 HTML。基于 develop / caf57ca 核对 CodeGraph、主控与推进契约、会话 ADR 及云端客户端；任务列表无开放 Issue。

交付[设计 HTML](../../../docs/architecture/agent-collaboration.html)与[SVG](../../../docs/architecture/agent-collaboration.svg)，展示消息入口、插件、主控、插件派发门和两类工程，补充来源、授权、回执与验收闭环。选择自包含 HTML / CSS / JavaScript，无外部依赖，支持离线打开；源文档链接需保留仓库相对目录。

未改变业务实现。云端内部结构及联合编排仅作为提案；真实执行与普通外部反馈不借设计演示获得授权。完成桌面、窄屏与交互检查，详见[验证记录](../../../docs/verification/2026-11-04-agent-collaboration-design.md)。提交标识以本记录所在 Git 提交为准。
