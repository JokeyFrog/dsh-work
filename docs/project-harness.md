---
status: current
updated: 2026-11-16
---
# 项目执行底座

2026-11-15 已按[修复验收](verification/2026-11-15-always-on-codex-boundaries.md)处理[前轮再审](verification/2026-11-14-codex-compatibility-recheck.md)的原始样例。[独立落地复查](verification/2026-11-15-codex-landing-audit.md)保留的 isOther 默认值、dependentRequired 任意表单两项 P2 已按[本轮收敛](verification/2026-11-15-codex-p2-closure.md)修正。2026-11-16 已从固定发布 191a4caf5965 正常重载本机 DSH，954 项及原生 CLI/SDK/组件交互通过；DSH 配置的 Grok 4.5 实际原生工具、skill、同线程续聊及独立原生压缩通过，见[桌面与真实 API 验收](verification/2026-11-16-codex-grok45-deployment.md)。长期运行和真实业务投递仍分别验收。

Work 本地业务项目可选择 `dsh` 或 `codex`。旧项目缺少 `harness` 时使用 DSH。添加项目和“项目设置 → 常规 → 执行模型”共用选择；底座、模型、思考等级一起保存，配置校验失败时保留原值。

Codex 覆盖待办执行、主控派发的调查/实现、获批的合入执行，以及项目下手动新建和继续的原生工作对话。普通项目对话默认采用项目底座；输入区的 CLI 下拉框可单独选择 DSH / Codex CLI，持久保存后从下一次输入生效。新建对话继续使用项目默认值，其他对话及项目设置不受影响；派发执行保存自己的底座快照。云端 Agent、主控整理/复核/推荐，以及标题等辅助推理保留现有链路。

## 对话 CLI 与模型选择（2026-11-16）

输入区从宿主读取选择与运行状态，运行中显示本回合实际使用的 CLI 并禁止切换；保存期间的新输入等待原子写入完成，保存失败保留原选择。Codex 选项根据当前对话模型的 Responses 路由、SDK 接口及主机可执行文件可用性确定。自动派发对话只展示派发时的 CLI，不允许从该入口改动底座或权限。主控及未登记的本地业务项目对话不展示该控件。

项目模型和思考等级仅作为未配置新对话的初始值。宿主在 agent 创建时按工作目录定位项目，并在首次输入时补齐尚未初始化的选择；已有原生 model/selection 或 request/header 时保留该对话自己的模型与思考等级。用户在原生模型菜单选择其他 Responses 模型后，发送和续聊均使用该选择，不再逐次覆盖为项目默认模型。切换 CLI 保留该对话的模型，切回 Codex 继续原生线程及后台终端。原生上下文容量切换限制仍按下方模型路由约定处理。

客户端在公开 conversation.hero.agentPreset 入口保留原模式控件并紧随 CLI 选择；已有会话注册 conversation.session.header.actions，顺序 -9 紧随模式标签 -10。两处按是否空白会话互斥展示，使用原生 Menu 和浮层，不再占输入框工具行；草稿、附件和发送操作继续由宿主管理。原功能及本机首轮证据见[对话 CLI 与模型验收](verification/2026-11-16-conversation-cli.md)，新位置和原生菜单见[样式验收](verification/2026-11-16-conversation-cli-native-menu.md)。

## 执行归属

用户明确选择完整保留 Codex 原生能力：DSH 负责界面、会话入口和模型路由，官方 Codex CLI 的 `app-server` 负责完整 agent 循环、shell、终端会话、文件修改、skills、MCP、审批、上下文与压缩。插件不修改 CLI，不过滤其工具目录、工具调用或 Responses 载荷，不把调用转给 DSH 执行器，不关闭原生功能，也不另写一套工具循环。

生产进程继承正常的环境、`CODEX_HOME`、个人配置和项目配置。仅覆盖当前项目的模型提供方与模型路由，以及 DSH 提供的上下文容量；使用自定义 HTTP Responses 提供方。手动项目对话继承 Codex 的权限配置。自动派发通过原生 `sandbox` 和 `approvalPolicy` 指定只读或工作区写入、禁止自动提权；原生 skills/MCP 的准入仍由 Codex 自己的配置与审批决定。DSH 工具守卫只约束 DSH 底座。

原先的 DSH/PTC 动态工具路径已退出 Codex 分支。旧实现的 `concluded` 与 PTC 附加图片问题因此不再经过该路径：审批取消由原生 CLI 结束回合，原生 MCP 等工具的图片结果直接进入 Codex 上下文。[历史审查](verification/2026-11-14-codex-native-chat-compatibility.md)保留当时事实；本轮结果见[原生嵌入验收](verification/2026-11-14-codex-native-embedding.md)。

## 模型路由

模型来自 DSH 真实目录，仅接受 `api: openai-responses` 且具有合法 HTTP(S) `baseURL` 的提供方。目录只返回 `harnesses` 能力标记，不向客户端返回端点、凭据引用和认证头。

后台用 `llm.listConfigurableProviders()` 定位当前配置，使用 `resolveCallConfig/resolveModelInfo` 解析模型和思考等级映射，`apiKeyEnv` 继续经 `ctx.credentials.resolve` 解析。每个 DSH 回合开始读取配置，运行中保持该回合的快照。思考等级关闭映射为原生 none；恢复默认时保留当前完整 collaborationMode，只恢复已保存的原生默认 effort。输出与压缩策略由原生 Codex 管理。

当前 CLI 0.147.0 不能热更新已加载线程的上下文容量。相同容量的模型、端点和思考等级可在续聊时更新；切换不同容量时，在提交回合前明确提示新建对话，保留原线程及后台终端。适配器不通过重启或重建线程绕过该限制。

子进程连接带随机令牌的回环入口，宿主将请求转给 DSH 配置的第三方 API。DSH 解析出的密钥和自定义认证头不注入子进程、不写入 Codex 配置，也不交给网页。转接支持 `/responses`、`/responses/compact` 和 `/models`，透传原生请求、成功响应和协议头，拒绝重定向并隐藏上游失败正文。无需另配 OpenAI 账号。转接先鉴权再解析 URL，非法请求只结束该请求。认证后的 `thread-id`、`x-codex-turn-metadata` 选择不可变的回合路由，子线程沿 parent_thread_id/parent_turn_id 继承原回合；父对话切换后，旧子线程和延迟到达的旧回合请求仍使用原提供方。配置过原生线程后，身份不明的写请求拒绝转发。第三方网关须接受该 CLI 实际使用的 Responses 工具类型、命名空间、SSE、图像和压缩协议。

## 会话与交互

[DSH 宿主](../src/dsh.ts)安装[桥接器](../src/dsh-codex-bridge.ts)，只接管带 SDK `isAgentLoopRequest` 标记且选择 Codex 的项目回合。未标记推理和带 `purpose` 的辅助调用直接走原链路。SDK 缺少必要接口时明确拒绝 Codex 执行。

每个 DSH 会话对应一个持久的原生 app-server 和 thread，正常回合结束不关闭进程，后台终端可跨轮次继续使用。插件卸载或会话销毁才关闭对应进程。进程恢复通过原生 `thread/resume` 继续 CLI 自己的持久历史，不逐轮重放整段 DSH 对话。DSH 切换至 Codex 的旧历史仅作为迁移输入；DSH 的 system/developer 提示不覆盖原生 Codex 提示。

运行中 Steer 使用 `turn/steer` 和 `expectedTurnId`，取得准入回执后才通过 SDK 原子批次将对应输入写入可见记录并移出队列，后来插入的输入不受影响；DSH 最终完成等待本轮准入落盘。失败的追加输入留在 DSH 队列并提示核对，不自动重复发送。停止在提交前会阻止 `turn/start`；已提交但确认尚未返回时记住取消意图，在通知或 ACK 提供 turnId 后只发送一次 `turn/interrupt`。正常的 serverRequest/resolved 或父回合完成只撤销问题的等待，不转换成用户停止。子线程完成不结束父回合，父回合结束也不撤销原生子线程的独立交互。

原生 shell/文件审批、权限授予、用户问题及 MCP elicitation 经 DSH 原生 `userQuestions` 呈现，原样返回 Codex 决策；一次/会话/规则选择由 Codex 处理。普通 MCP `form` 保留单选/多选枚举、数组、数值与布尔类型，按原生 schema 校验后才返回 accept，错误输入可修正。网络审批展示目标 host/protocol 与额外权限。嵌套对象解析为 JSON；组合 schema 及允许任意 schema 的 `openai/form` 使用完整 JSON 输入，经相应 draft 的 Ajv 验证后返回，未支持的 schema 拒绝接受。未知结构化交互保留 JSON 响应入口。只读/写入任务使用的是原生 sandbox，DSH 不代替 Codex 决定是否执行工具。

原生交互的取消与故障分开返回：中断信号、`AbortError`、`ASK_ABORTED`/`ASK_CANCELLED` 保持 `-32800 / Client interaction cancelled`；其他异常使用 `-32603 / Client interaction failed`。`NO_PROVIDER`、`CALLER_NOT_LIVE`、`DELEGATED_CALLER` 仅附固定的客户端重连、活动会话或交父代理处理提示，不向 CLI 透传异常正文、堆栈、嵌套原因或任意错误码。普通取消决策仍原样返回，结构化确认空回答按标准 `AbortError` 处理。

原生用户问题通过编码 ID 保留 isSecret/isOther，客户端在原生 composer 槽位按该标识呈现；其他问题继续使用原组件。isOther 省略按原生默认 false 处理；有选项时仅显式 true 才允许自由回答，无选项问题保留文本入口。秘密回答使用 password 输入，仅存于组件内存，重挂载、关闭或提交后清空，不调用 DSH 持久草稿 store。禁止其他选项的题目不展示自由输入，宿主根据原问题再次验证选项。正常返回的秘密值仍交给原生 Codex 请求，其后处理由 Codex 管理。

线程映射保存于 `codex-threads/<会话 ID>.json`，包含会话创建时间、线程 ID、输入游标、已完成的原生回合 ID 和原生默认 effort，原子写入且权限 `0600`。DSH fork 仅继承可见前缀内已完成的 checkpoint，并以 `lastTurnId` 原生 fork，避免包含源线程后续内容；没有安全 checkpoint 时新建原生线程并导入可见历史。

只有父线程 `turn/completed` 的 `completed` 状态构成正常结束。已提交回合后丢失进程或启动确认时保留 unknown/待核对，不盲目重新派发。业务验收仍由原有回执规则判断。

## 输入与聊天渲染

[输入适配](../src/codex-input.ts)只投影新增消息。文件用 SDK 文件句柄附上 CLI 可读的宿主副本路径；图片使用当前模型路由的尺寸/大小投影，按附件 ID 去重，offloaded 图片保留句柄。没有针对整段历史的固定八图限制，纯文字续聊不重新加载旧图片。

[事件镜像](../src/codex-mirror.ts)只保存展示事件，使用 SDK `appendPluginRecord` 的 ignorable 扩展记录，不伪造 DSH 工具执行。`plugin:amr-codex/start` 标识步骤；`item` 按 runId/itemId 保存原生事件与增量；`thread/checkpoint` 保存线程边界；`subagent` 保留子线程事件。展示写入失败不停止 Codex，原生最终消息仍作为后备。

[客户端投影](../src/codex-chat-client.ts)经公开的 `uiConversation.events` 注册，将过程说明、推理、工具卡与最终答复交给 DSH 原生 ChatFlow、AssistantNodeView、Markdown 和工具组件渲染。不同原生 item 保持独立、固定锚点，收尾只合并同一最终答复，历史重放保持同序；原生用户 item 由 DSH 自有输入行呈现。未专门识别的原生类型显示可检查的结构化记录。计划增量和无 itemId 的计划更新保存为独立展示项，MCP 进度显示在原生工具卡旁。MCP 内嵌 PNG/JPEG/GIF/WebP 显示图片，编码正文不展开；SVG、远程 URL 和超过 16 MiB 编码的图片不生成预览，原始结果继续保留在事件中。客户端只消费记录，不参与执行。

## 配置与验证

`POST projects/create` 和 `POST projects/assistant` 接受可选 `harness: "dsh" | "codex"`；省略时创建用 DSH、修改保留原值。`WorkProject.harness` 保存项目选择，`Run.harness` 保存派发快照，`harness-sessions/<会话 ID>.json` 保存底座及自动任务的原生权限策略。

`POST sessions/harness` 接受 `{sessionId}`，返回 `{selection: {harness, source, running, available, reason?} | null}`。来源 source 为 project、conversation 或 task；available 为允许选择的底座数组。`POST sessions/harness/select` 接受 `{sessionId, harness: "dsh" | "codex"}`，成功返回同一 selection 结构。两者复用现有 owner Peer、登录及客户端请求头校验；会话 ID 只允许 1–256 个字母、数字、下划线或连字符，额外字段拒绝。运行中、自动任务与兼容性错误通过现有 HTTP 400 和 error 文案返回。普通对话在原子文件中标记 `source: "conversation"`；旧无标记文件继续视为派发快照，禁止该入口覆盖。

主机需安装 Codex CLI；安装识别统一经平台适配器，支持 PATH、常用位置及 Windows npm/pnpm cmd/ps1 入口，也可用绝对路径 `AMR_CODEX_BIN` 指定，见[更新与 Windows 验收](plugin-updates.md)。网页使用 DSH 后台主机的 CLI。此前 macOS 本机及隔离验证版本为 DSH **0.2.2-rc.2**、Codex CLI **0.147.0**；Windows 的 DSH **0.2.2-rc.3** / Codex CLI **0.169.0** 及未解除的系统阻塞见下节，不沿用旧环境的通过结论。实际 CLI、原生 DSH driver 与原生界面组件分别验证；真实桌面及 Grok 4.5 Responses 路由已按[部署证据](verification/2026-11-16-codex-grok45-deployment.md)通过，其他提供方和长期运行需独立验收。

## Windows 沙箱登录故障（2026-11-16）

Windows 10 Enterprise 10.0.19044 / DSH 0.2.2-rc.3 / Codex CLI 0.169.0 的[本轮复现与修复记录](verification/2026-11-16-codex-windows-interactions.md)确认：同一个固定只读命令，在原版 app-server 和插件中都返回 `CreateProcessWithLogonW failed: 1385`，用户命令尚未开始；不把原生回合 `completed` 当作工具执行成功。该结果不证明 0.169.0 的其他原生能力已验收，也不因模型配置调整而视为恢复。

可在源码仓库运行 `node --import tsx tests/codex-sandbox-contract.mjs`，使用本机 Codex 配置与沙箱安装、回环合成模型，对照原版 CLI 和插件。两路均固定 `read-only` / `never`，只运行输出标记的命令，不申请或授予额外权限，不调用真实模型、不记录配置或原生提示词。仅匹配父线程/回合/调用 ID 的原生命令完成事件为 completed、退出码为 0、输出独立一行为标记、回合正常结束且没有审批请求才通过；1385 返回非零及固定排查提示。两路分别限时 45 秒，每次运行使用独立目录并记录 running/failed/passed，避免把旧结果当成本轮验收；脱敏结果位置由命令输出。该检查不构成完整原生能力或插件进程树收尾验收。

[Codex 0.169.0 源码](https://github.com/openai/codex/blob/rust-v0.169.0/codex-rs/windows-sandbox-rs/src/elevated/runner_client.rs)与 [Microsoft API 文档](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-createprocesswithlogonw)将此入口指向目标账号的本地交互登录权。需管理员核对沙箱账号及其组的有效 `SeInteractiveLogonRight` / `SeDenyInteractiveLogonRight`、Security 4625 与最终生效的 GPO；Deny 优先于 Allow。本轮无权读取这些系统证据，尚未确认具体拒绝策略。插件不授予系统登录权、不重建账号、不刷新 ACL 或换 shell 重试，也不通过关闭沙箱或自动切换执行器绕过。系统处置后重跑上述差分验收。

官方协议依据：[Codex App Server](https://learn.chatgpt.com/docs/app-server)。本项目不修改全局 Codex 或 DSH 配置。
