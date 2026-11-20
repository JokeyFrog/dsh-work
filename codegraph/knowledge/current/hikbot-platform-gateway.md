---
status: historical
updated: 2026-11-19
---
# HikBot 集中网关

> 已退役。下文记录旧版本实现；当前 Work 消息页仅占位，OA/HikLink/HikBot 不再接入。

本地普通项目首次连接 HikBot 时，开场语与 `/help` 使用同一份 Markdown 命令清单，列出待办、进度及项目对话的操作。每次关联只介绍一次。见[网关契约](../../../docs/hikbot-platform-gateway.md#归属恢复与去重)与[开场语验证](../history/20261119-hikbot-welcome-commands.md)。

2026-11-16，本地普通项目增加 `/bind [对话编号]` 和 `/switch [对话编号]`，仅关联及切换当前项目未归档的原生对话；`/bind off` 恢复项目助理处理。普通文字继续选定原生对话，保留模型、工具、CLI 与历史，待办命令仍由工作台处理；主控及云端保持各自对话归属。回执在投递前固定原对话与稳定请求，重投恢复原答复，切换和换绑停止旧结果。契约见[普通项目对话关联](../../../docs/hikbot-platform-gateway.md#普通项目对话关联与切换2026-11-16)，实际检查与未部署边界见[本轮验证](../../../docs/verification/2026-11-16-hikbot-conversation-commands.md)。

当前契约为[平台网关与主控对话同步](../../../docs/hikbot-platform-gateway.md)。插件不再直连 MOA Bot Gateway、不保留 Bot Secret；平台统一绑定归属、跨进程 socket 独占、持久去重中继。设置接受可重复查看和吊销的 DSH 专用凭证，无需 SSO。

主控以 DSH 0.2.1-rc.5 原生会话序号同步直接助理回复；DSH 用户输入留在本地，不同步至 HikBot，内部提示也不回传，每次新关联只同步关联后的交互、断线增量续传，HikLink 输入不重复回流。每次新关联在线后介绍一次，重连/重启不重复。执行权限未变化。图片仅提示查看 DSH 附件。普通 HikLink 监听排除 Bot 通道和机器人输出，避免回环。[本地记录](../../../docs/verification/2026-11-03-hikbot-platform-gateway.md)与[原环境接入验收](../../../docs/verification/2026-11-03-hikbot-gateway-activation.md)分别记录模拟覆盖与真实配置、消息和恢复证据。

原生进展记录持久化依赖宿主 sessions 服务，插件现已显式声明注入。2026-11-04 修复缺失声明引起的通知阻塞；真实 Cordis 复现/重载契约与当前插件重启验收通过，6 条隔离调查进展恢复且各稳定 rpcId 仅一条，未向真实联系人发信。见[验证](../../../docs/verification/2026-11-04-notice-injection.md)及[开发记录](../history/20261104-notice-injection.md)。

2026-11-04 输出采用简洁 Markdown，默认结论优先、必要进展/下一步/待确认问题，用户请求详情时保留长内容。出站按段落拆分至 3000 字符以内并保持代码围栏、Unicode；升级取消本地尚未发送的旧 DSH 输入及续段。原生历史、任务整理、游标、换绑和重试语义保留。已答复的纯聊天无业务变化时不重复通知；真实 Gemini/DSH 验收只有一条 136 字符答复，输入不入队，214 项本地测试通过。HikLink 客户端视觉效果未实测。见[输入隔离与输出验证](../../../docs/verification/2026-11-04-controller-output.md)。


2026-11-09 起，消息整理和生命周期的工作记录保留在工作台。主控通道按实际新增待办或本人介入点主动提醒；澄清与处置先用一句话说明具体事项及现状，再列对接用户、简短背景，最后给出明确的待决策事项；未知用户显示“待确认”。例行进展静默。验证范围为本地处理、发送队列与窄屏 Markdown 样例。见[当前契约](../../../docs/hikbot-platform-gateway.md#主控回复与进展)、[验收](../../../docs/verification/2026-11-09-hikbot-attention.md)。

本机 DSH 2026-11-09 已部署 develop 提交 `fa3f42b0fa47`，HikBot 通道在线，工作台与原记录保留。真实业务消息的提醒语义和 HikLink 客户端显示尚未单独验收。见[部署验收](../../../docs/verification/2026-11-09-hikbot-attention-deployment.md)。

HikBot 原生答复与待办整理按同一入站时间读取该绑定已提交的近期通知和本人输入。审查提醒可还原原事项、分支、MR 版本和已知冲突。工作台记录、待发或未知通知保持各自可见范围。详见[通道契约](../../../docs/hikbot-platform-gateway.md#回复刚收到的通知)与[指令跟踪及回放](../../../docs/verification/2026-11-09-hikbot-reply-context.md)。

本机 DSH 已加载插件 develop 的 `656a6602781b`，HikBot 原绑定恢复在线，真实待办已显示两个 MR 的冲突。原指令回放在原生对话与待办整理中均还原了两个分支。[本机部署验收](../../../docs/verification/2026-11-09-hikbot-reply-context.md#合入-develop-与本机生效)

2026-11-09 通知措辞更新覆盖消息整理、周期复核、澄清回退及执行回执。本地结构校验、451 项测试和安装 SDK 隔离契约通过；真实模型措辞与 HikBot 实发尚未验收。见[通知措辞与默认页验收](../../../docs/verification/2026-11-09-notice-todo-default.md)。

自 2026-11-10 的实现起，HikBot 本人关注提醒使用 Markdown 标题、分段、编号方案和逐项决策问题。消息整理和复核分别提供业务需求和推荐步骤，执行回执与合并审查使用同一格式。旧复核仍可在工作台查看。见[当前契约](../../../docs/hikbot-platform-gateway.md#主控回复与进展)和[本地验收](../../../docs/verification/2026-11-10-hikbot-attention-layout.md)。

本人在主控通道回复“确认合入”时，工作台校验身份、绑定代次、已发送的审查提醒及原卡当前版本。明确授权与入站回执一起保存，通道重投复用同一结果。多项可通过完整 MR 链接指定。见[通道确认契约](../../../docs/hikbot-platform-gateway.md#在-hikbot-确认合入)和[本地验收](../../../docs/verification/2026-11-10-hikbot-merge-receipt.md)。

2026-11-10 21:30，本机 DSH 已加载 !6 合入版本 bc1aef35eeff。真实插件页显示一个组件运行，原 HikBot 绑定在线。原指令通过本机安装版入口的隔离回放完成版本匹配和重复投递检查，真实新入站仍待下一次实际确认。见[本机重载记录](../../../docs/verification/2026-11-10-hikbot-merge-receipt.md#合入与本机重载)。

2026-11-11 起，新同步的直接回复只发送正文，开头重复的“主控”身份标题在分段前清理。见[本地验收](../../../docs/verification/2026-11-11-hikbot-reply-body.md)。
