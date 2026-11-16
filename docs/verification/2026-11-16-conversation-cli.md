---
status: evidence
updated: 2026-11-16
---
# 对话 CLI 选择与模型保持

本轮对应用户两项要求：核对 question-answer 的实际 CLI，在对话界面展示并下拉切换；修复新建对话手选其他 Responses 模型后，发送时自动回到 MiniMax 的问题。基线为 origin/develop 的 5069fd8948d2cf70c25a02caa1a5e4c98611dafe，任务分支 codex/conversation-cli-selector-20261116。运行与接口以[执行底座契约](../project-harness.md)为准。

## 当前桌面只读检查

2026-11-16 10:47（Asia/Shanghai），现有 question-answer 的 Work 项目配置为 Codex。实际会话 session-2b62a408-d789-417e-825e-09a5bf0925bc 保存原生 Codex 线程映射，日志已有 plugin:amr-codex/start、thread 和 item 事件；模型选择为 yibu-codex / MiniMax-M3.1-Flash / high。DSH 后端 PID 5834 的子进程通过本机 `/Users/czj/.local/bin/codex` 启动 app-server，原生 PID 40063 的工作目录为 question-answer；CLI 版本为 0.147.0。

该回合当时仍在运行，未出现 turn/end。本轮只读核对未改动其模型、原线程或运行进程。脱敏元数据保存在 `.runtime/verification/conversation-cli/current-session.json`，不包含业务正文及凭据。

## 实现及故障定位

输入区公开 conversation.input.left 插槽新增生产 CLI 选择控件。宿主按当前对话持久选择、派发快照、项目默认值依次决定执行归属，正在运行时展示已进入回合的引擎。保存与新输入准入串行，失败保留原选择；自动任务和原生权限策略不允许此入口覆盖。兼容性按当前对话所选模型判断，原 CLI/线程保留。

模型回退的最小复现为：项目默认 Minimax，先写入其他 Responses 模型及 low 思考等级，再触发真实 bridge 的 agent/inbox/inserted。修复前断言失败，实际值被改回 Minimax/high；该复现没有外部网络或恢复步骤，直接定位到每次插入输入时的 project assistant model.select。修复只初始化没有原生 model/selection 或 request/header 的新对话，在 agent/created 和首次输入补齐默认值，保留后续原生模型选择及历史请求。修复前日志为 `.runtime/conversation-model-before.log`。

## 验证

| 检查 | 实际结果 |
| --- | --- |
| pnpm test | 963 项通过，包含 CLI 持久化、重启、隔离、运行锁、派发锁、失败并发、原生模型保持与初始化回归 |
| pnpm run build、test:copy、git diff --check | 通过，构建包含类型检查 |
| 安装 DSH SDK 0.2.2-rc.2 + CLI 0.147.0 | 实际 driver 与原生 CLI 的合成 Responses 联调通过；手选 fixture-alternate / low 后两轮请求保留新模型；CLI 双向切换及回到原生线程、派发冻结、取消、追加输入、附件和原生工具通过 |
| 1920×1080 CLI 浏览器回归 | 生产控件在已安装 DSH 主题中显示，合成 API 覆盖双向选择、草稿保留、刷新、键盘、运行禁用、保存失败、对话隔离、自动任务禁用、模型兼容与主控排除，共十一项检查 |
| 安装 SDK 其他回归 | 插件发现与唯一启用、安装/卸载保留、主控模型与压缩、通道恢复/追加/刷新通过 |
| 既有界面回归 | 原生聊天 verbose/standard 各五个显示阶段、项目底座配置/切回/创建三项均通过，浏览器无页面错误 |
| CodeGraph | 代码图重建、文档严格审计及导出通过，0 本地引用缺口；两项既有未取回历史来源与本次契约无关 |

原始测试和构建日志在 `.runtime/`；CLI 控件截图、结构化结果及原生聊天回归在 `.runtime/verification/work-surface/`。浏览器通过仓库既有 test:browser 和 test:ui 入口执行，没有连接真实联系人或向当前业务对话发送测试消息。

## 生效边界

以上源码验收时本机仍加载固定发布 191a4caf5965，原业务会话继续运行。随后用户明确授权立即重载并允许中断原回合，本机已从固定提交 04c9f986b12d 生效，真实 CLI 下拉、手选模型保持及数据保留见[本机验收](2026-11-16-conversation-cli-deployment.md)。合成网关联调与真实界面操作分别取证。
