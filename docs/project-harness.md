---
status: current
updated: 2026-11-14
---
# 项目执行底座

Work 的本地业务项目可选择 `dsh` 或 `codex`。旧项目缺少 `harness` 字段时使用 DSH。添加项目和“项目设置 → 常规 → 执行模型”共用这一选择；底座、模型、思考等级一起保存。配置校验失败时保留原选择。

当前 Codex 适配尚有原生聊天兼容缺口：过程消息与收尾顺序、运行中纠偏、结束回合信号、文件附件、PTC 图片及历史图片预算。普通 Markdown 答复和工具卡已在安装包原生组件中隔离渲染验证；完整能力边界以[兼容审查](verification/2026-11-14-codex-native-chat-compatibility.md)为准。

选择 Codex CLI 后，待办执行、主控派发的调查/实现、获批的合入执行，以及项目下手动新建和继续的原生工作对话均通过 Codex agent 循环执行。普通对话在下一次输入时采用项目配置；已经派发的执行保存自己的底座快照，后续改设置不改变其执行与回执归属。云端 Agent 按现有云端链路执行，主控的整理、复核、推荐及原生标题/摘要仍使用原有模型调用。

## 模型来源

模型选项来自 DSH 真实模型目录。Codex CLI 只提供 DSH 配置中 `api: openai-responses` 且具有合法 HTTP(S) `baseURL` 的路由；其他协议模型不可在 Codex 底座下保存。模型目录只增加 `harnesses: ["dsh", "codex"]` 或 `["dsh"]` 能力标记，不返回 API 地址、凭据引用或请求头。

后台通过 DSH `llm.listConfigurableProviders()` 的设置地址读取当前生效配置，通过 `llm.resolveCallConfig/resolveModelInfo` 校验模型并解析默认值。`apiKeyEnv` 继续交由 `ctx.credentials.resolve` 解析，保留配置请求头、实际模型 ID、输出额度和思考等级映射。每轮开始读取一次配置；运行中的回合保留自己的快照。

Codex 子进程连接一个带随机令牌的回环 Responses 转接入口；转接入口才向已配置的第三方 API 发起请求。真实 DSH 密钥和自定义认证请求头只存在宿主内存中，不传给浏览器或子进程，不写入 Codex 配置。转接入口拒绝重定向，不回传上游错误正文。用户无需另行配置 OpenAI 账号。

## 原生对话与权限

[宿主边界](../src/dsh.ts)安装[桥接器](../src/dsh-codex-bridge.ts)，在 DSH 的 `llm/stream` 扩展点识别 `isAgentLoopRequest` 标记，只接管项目选择 Codex 的原生 agent 回合。未标记的插件推理和带用途的标题、压缩调用不升级为可用工具的任务。SDK 缺少这一标记时明确拒绝 Codex 执行。

原生输入、会话目录、历史、停止按钮、流式显示和完成事件使用 DSH 的入口与组件。继续对话和宿主恢复使用 DSH 已持久化的历史，不依赖独立 Codex 会话 ID。当前桥接可转交普通文本和直接图片，但未完整投影原生文件附件及 offloaded 图片；全历史固定 8 图限制也尚未对齐宿主路由预算。过程说明、最终答复和运行中追加指令的生命周期映射见兼容审查。

[Codex app-server 适配器](../src/codex-harness.ts)通过 stdio 初始化线程和回合，映射 agent 消息增量与最终结果。每轮使用独立子进程与临时 Codex 数据目录，阻止加载个人 Codex 配置和项目中的不可信执行配置。回合结束、取消或插件卸载会关闭进程和转接入口，进程退出后清理本轮 Codex 数据目录；原生 DSH 历史和回执继续保留。

模型只能看到 DSH 当前作用域和执行器提供的工具，包括其原生或 PTC 表达；Codex 内置工具声明被移除，响应中未经授权的工具调用在到达执行器前被拒绝。动态工具调用仍进入 DSH 的作用域、条件准入、权限守卫、审批和调用/结果日志；同一回合按序执行，取消先撤销工具信号并等待已启动调用收尾。自动文本任务、只读调查及代码交付工作副本继续沿用原有工具限制，不因底座选择获得额外权限。

宿主工具批次的 `concluded` 和 `additionalContexts` 尚未完整映射：计划审批取消所表达的结束回合信号可能未阻止后续调用，PTC 附加上下文中的图片也尚未作为图像交给 Codex。上述限制与工具权限守卫是不同边界。

只有 `turn/completed` 且状态为 `completed` 才形成正常结束。进程在提交回合后退出、启动回执丢失或超时均保留“待核对”，不会因 native 外层出现错误结束而自动改为可重复派发的失败。结果是否满足业务验收仍由现有回执与主控规则判断。

## 配置与运行

`POST projects/create` 和 `POST projects/assistant` 增加可选的 `harness: "dsh" | "codex"`；省略时创建使用 DSH、修改保留项目原值。`WorkProject.harness` 持久化在原状态文件，`Run.harness` 记录派发快照。`harness-sessions/<原生会话 ID>.json` 只记录执行会话的底座，权限为 `0600`，以便插件恢复后继续正确路由。

DSH 运行主机需安装 Codex CLI。按主机 PATH、常见本地安装位置寻找可执行文件，也可在 DSH 启动环境设置绝对路径 `AMR_CODEX_BIN`。网页端使用后台 DSH 主机的 CLI。缺失程序或协议不兼容会显示执行错误，不切换为其他底座。

当前隔离契约核对版本为 DSH SDK **0.2.2-rc.2**、Codex CLI **0.147.0**。验证采用本机 CLI、安装包 SDK 和合成回环 Responses 服务，详见[本轮验收](verification/2026-11-14-project-codex-harness.md)。第三方网关还需支持 Codex 使用的 Responses SSE、函数调用和历史输入；协议名称本身不证明每个网关都兼容。

官方接口依据：[Codex App Server](https://learn.chatgpt.com/docs/app-server)、[自定义模型提供方](https://learn.chatgpt.com/docs/config-file/config-advanced)、[网关兼容要求](https://learn.chatgpt.com/docs/enterprise/gateway-compatibility)。本项目不修改全局 Codex 或 DSH 模型配置。
