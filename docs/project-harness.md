---
status: current
updated: 2026-12-15
---
# 项目执行底座

2026-11-28：本仓 Codex 接入以当前源码和本文为准。DSH 保留原生执行；外部 CLI 仅接入 Codex，使用同一 app-server 驱动处理对话、任务和工作台素材生成。旧版本记录仅用于追溯。

## 本机 CLI、长会话与恢复（2026-12-15）

- 配置 `AMR_CODEX_BIN` 时沿用指定路径和已有修复规则。未指定时优先使用插件管理的 CLI，macOS 其次探测 ChatGPT 内置 CLI，探测失败继续查找 PATH 和常用位置。原生模型指令按二进制指纹缓存，冷启动失败后可重试。插件安装包仍固定为 0.171.0。
- 切换 CLI 只转交本轮真实输入和附件。用户显式引用其他会话时，将受限的引用内容标为不可信资料，与当前指令分开。原生线程保留自身历史。
- HTTP 429 的要求等待时间或本轮已累计等待超过 60 秒时结束相关回合的等待。HTTP 503 按下文的可选重试设置处理。普通请求或压缩请求遇到 HTTP 413 时可核对失败阶段，预览并编辑续聊摘要，打开新对话草稿后由用户发送。
- 每个执行器池最多保留两个可回收的空闲客户端，空闲 5 分钟后定期回收。仍在执行的回合、后台终端等活动会阻止空闲回收。下次使用时从原生线程恢复。

支持范围和复现步骤见[对照验证](verification/2026-12-15-game-workbench-alignment.md)。

## 零模板提示词隔离与 0.171.0 缺口补齐（2026-12-12）

移除插件旧内置静态模型提示词模板，改为由 `src/codex-model-catalog.ts` 在隔离空 `CODEX_HOME` 与空工作目录中对本机实际安装的 Codex CLI 一次性提取并按二进制指纹（路径、大小、修改时间）缓存原生 `base_instructions` 与并行工具能力，使发送给上游 Responses API 的系统指令与裸 CLI 启动逐字节一致，同时支持 `none` 至 `ultra` 全量思考等级与 DSH 上下文窗口映射。

`src/codex-harness.ts` 在启动参数层显式传入 `developer_instructions=""`、`project_doc_fallback_filenames=[]` 及上述原生模型目录，并在线程创建、恢复与分叉时固定原生 `baseInstructions`，拦截本机或外部工具写入 `config.toml` 的 `model_catalog_json`、`model_instructions_file`、`instructions`、`developer_instructions` 与非 `AGENTS.md` 回退规则文件；`src/codex-input.ts` 与 `src/dsh.ts` 进一步拦截无标记 `<system-reminder>` 块、模型切换通知、空继续脉冲、非用户 `source.form` 及 Codex 附图上的 DSH 缩略图 UI 提示语。

补齐四项协议与前端对接缺口：DSH 输入框 `/` 技能菜单插入的 `/skill-name` 在 `turn/start` 与 `turn/steer` 前按 `skills/list` 自动解析为原生 `{ type: "skill", name, path }` 输入项；未收到 `collaborationMode` 事件时通过 `thread/settings/update` 的顶层 `effort` 直接恢复默认思考等级；`src/codex-projection-key.ts` 与 `src/codex-mirror.ts` 将 `configWarning`（如未信任工作区导致项目 MCP 跳过）、`windows/worldWritableWarning` 与 `guardianWarning` 投影为可见告警；`src/codex-chat-state.ts` 与 `src/codex-header.ts` 实时同步 `item/commandExecution/terminalInteraction`（PTY 输入）与 `item/reasoning/summaryPartAdded`。

## 上游连接韧性与 0.171.0 协议对齐（2026-12-06）

回环转接层（`src/codex-relay.ts`、`src/codex-upstream-fetch.ts`）使用独立连接池转发 Responses 请求：对域名采用 IPv4 优先、50ms 错峰并发 IPv6 回退解析，规避网关双栈 `AAAA` 超时导致的 10 秒建连失败；连接超时透传 DSH 模型服务商的 `timeoutMs`（30 秒至 300 秒），连接建立后释放计时以保留长时流式推理；空闲连接在 25 秒提前本地回收，已缓冲请求遇到陈旧复用套接字重置自动重放一次，并对连接超时、域名解析失败与连接中断给出区分诊断。

内置安装包与协议表对齐官方 Codex CLI **0.171.0**：前端原生聊天与顶栏投影完整渲染 `sleep`、`dynamicToolCall`（含内嵌栅格图片）、`subAgentActivity`、`hookPrompt` 及 `mcpAppUi` 资源标识，屏蔽内部 `functionCallOutput` 回显；手动 Codex 对话除 `/review`、`/compact` 外，支持免首轮历史直接执行 `/mcp [reload]`、`/skills [reload]` 与 `/diff-remote`，且即时协议查询不覆盖检查点原生 `lastTurnId`。

## 会话归属与切换

原生线程新建、恢复和分支会等待项目标为必需的 MCP（如本仓 `.codex/config.toml` 中设为 `required = true` 的 `codegraph` 与 `codegraph-knowledge`，其中 `codegraph` 经 `scripts/codegraph/start-codegraph.mjs` 直接复用本机固定版本包免联网启动）。工作台为这三个请求保留 150 秒，覆盖项目的 120 秒服务启动预算；启动期间可取消，失败告警展开后提示 `/mcp reload` 即时重连。其余协议请求继续使用 30 秒超时。[传输 MCP 首轮验证](../codegraph/knowledge/history/20261120-windows-transfer-mcp.md)

新会话加入业务工作区后继承项目的 CLI 和模型。选择 Codex 时才安装会话适配，切回 DSH 即恢复原生方法。保存 CLI 选择会更新会话投影和统计来源，模型选择、运行状态、窗口重新可见及重连会刷新选择器。已上传普通文件的路径预览通过 `POST sessions/harness/files` 按当前业务会话读取。

## 原生会话接管与审查修复（2026-11-17）

[五项审查发现](analysis/2026-11-17-codex-simplicity-audit.md)已按[修复验证](verification/2026-11-17-codex-native-boundaries.md)收敛。`codex-conversation` 从 DSH 对话的 send/inbox 接收输入，直接调用 Codex app-server；只维护 DSH 的排队、状态、回合边界和持久显示记录。停止保留待发队列但不自动续跑，取消后的新输入才能重新唤醒；收尾期间追加输入不会丢失唤醒。DSH 生成的工作目录、权限等通知在输入入口丢弃，恢复队列和 steer 也只接受真实用户输入。Codex 回合不进入 DSH 的 pre-step、工具条件解析、提示装配、记忆绑定、请求重试、turn-stopping 或自动压缩。DSH 会话仍由原 driver 执行；模型目录与凭据解析、附件、工作目录及权限转交保留。

适配器在会话实例上委派 DSH driver 的回合执行，保留宿主的回合预留、停止、空闲状态与输入队列；不再单独维护旧回合游标。宿主 driver 或事件接口不兼容时拒绝 Codex 执行。插件卸载恢复原方法并释放自有 Codex 进程。DSH 升级后需重跑真实 SDK/CLI 契约测试。

普通续聊与显式切换均只转交本轮用户输入和附件。Work 的 Codex 任务直接提交任务正文。任务结束后，工作台保留原答复，使用单独的无工具模型调用提取结论、验收项和原文证据。原有结构化答复直接验收，证据缺失转人工复核。DSH 派发仍使用原来的独立报告消息；业务报告读取和验收条件不变。任务简报不再指定 DSH 专属工具名，原生 CLI 按自己的工具和权限完成任务。

## 原生输入边界（2026-11-17）

用户明确要求 DSH 只提供界面、模型配置及输入输出转交，Codex 自行加载项目提示词与能力。本轮清理 DSH 生成消息和 Windows 操作建议，普通续聊和切换 CLI 均按上文转交当前回合输入。具体源码及真实 CLI 验收见[原生输入验证](verification/2026-11-17-codex-native-input.md)。Home 多项目 MCP 按 [Home 接入契约](https://github.com/JokeyFrog/czj-home/blob/main/docs/mcp/project-integration.md)由共享定义和接入脚本生成原生客户端配置，DSH 不复制 MCP 配置或实现工具代理。

## Windows Shell 与运行统计（2026-11-17）

“设置 → Codex CLI 运行环境”显示 DSH 主机系统、CLI 来源、路径、版本和可用状态。Windows、macOS 的 x64 和 arm64 主机可一键安装或修复。插件校验官方 0.171.0 平台包的 SHA-512，在独立目录解包并运行版本检查，再原子切换插件数据目录中的活动版本指针。旧版目录继续可用。修复外部 CLI 时，插件保留原文件并在插件内启用专用副本。修改显式路径后会优先使用新路径。

“模型返回 503 时自动重试”默认关闭。开启后，仅重发尚未向 Codex 输出数据且返回 HTTP 503 的 Responses 或 compact 请求。DSH 持续运行期间，服务恢复后沿原线程和回合继续。已交给 Codex 的结果由原生回合持有，插件不重送用户输入和已完成的工具。高级设置中的初始间隔默认 15 秒，范围为 1 至 3600 秒。连续失败会指数退避并加入随机延迟，通常最多 5 分钟，初始间隔更大时沿用该上限。Retry-After 指定更晚时间时优先遵循。主对话及子代理显示已等时长、下次尝试或等待执行名额。卡片停止操作作用于对应等待，关闭总开关会停止当前等待重试的任务。

已确认支持 Idempotency-Key 的服务商可在高级设置填写其 DSH 服务商 ID。同一请求的重试共用一个请求标识，服务端的去重范围与保留期由该服务商决定。上传实际大小不超过 2 MiB 时存于内存，超过后加密暂存，密钥仅在当前进程内。请求结束后清理，插件启动时清理已退出进程遗留的暂存目录。

宿主接口包括 `GET codex-runtime/status`、`POST codex-runtime/detect`、`POST codex-runtime/install`（空对象）和 `POST codex-runtime/retry`（enabled、intervalSeconds、可选 idempotentProviders）。`POST codex-runtime/wait-status` 与 `POST codex-runtime/stop-wait` 接收单次等待 ID，沿用工作台宿主访问权限。PowerShell 的 configure 接口及旧重试配置继续有效。

“设置 → Codex CLI 运行环境”支持自动选择本机已安装的最新 PowerShell 7+（稳定版优先）、重新检测、从检测结果选择或填写 `pwsh.exe` 绝对路径。检测 PATH、Program Files 下的 PowerShell 版本目录和用户安装/WindowsApps 入口，使用无 profile、非交互、限时探测取得真实 PSHOME 路径；按实际数字版本排序、去重。不会下载安装 PowerShell。偏好在插件数据目录 `codex-runtime.json` 原子保存，手动路径验证失败保留旧设置；自动发现缓存 60 秒，启动前再次验证，自动候选消失时重新检测。

只为自有 Codex 子进程把所选目录置于 PATH 首位并启用 Python UTF-8，保留全局环境与 Codex 配置。未找到 PowerShell 7 或手动路径失效时明确报错。设置变化从下一回合生效：Shell 路径或版本变化时关闭空闲旧 executor，恢复同一原生线程；原进程内的临时终端结束。运行中的回合继续使用原配置。Windows 环境通过子进程 PATH 与 UTF-8 变量提供；2026-11-17 按用户要求移除每轮环境提示，提示词及工具使用指导由 Codex 原生加载。`plugin:amr-codex/runtime` 记录 CLI 入口/userAgent、插件版本、模型/思考等级、权限、所选 Shell 与 UTF-8 状态；实际命令以原生 commandExecution 回执为准，不记录提供方凭据。

原生 composer 的 activity、usage 与 context meter 继续由 DSH 组件呈现；插件通过 `sessionProjections` 注册 `amrCodexMetrics` 并替换 Codex 对话的投影读数。统计范围是该对话升级后采集的 Codex 请求，详情标题标识 Codex CLI；切回 DSH 使用原生统计。轮数按 DSH 回合去重，步骤按原生模型请求计数；同轮累计每次请求的未缓存输入、缓存读取和输出，reasoning 已包含于输出，不重复计费。恢复时忽略提交前的历史 tokenUsage；重复通知、重放和 fork 前缀不重复累计，迟到子线程回执归属原 run。宿主 assistant usage 同步使用整轮累计值。

Responses 请求和返回字节保持原样。旁路有限缓冲观察 SSE 完成用量与首个 delta，统计请求时间、首 token 延迟及解码速率；工具时间单独计量，缺少时间样本时不伪造 tok/s。上下文使用父线程最新 `last.totalTokens` 与 CLI 报告的 `modelContextWindow`，不套用 DSH 自身提示词的组成估算。用量/上下文持久化为 `plugin:amr-codex/metrics`，客户端不扫描分页聊天记录。旧日志缺少这些数据时无法追补真实速率。

接口为 `GET codex-runtime/status`、`POST codex-runtime/detect {}`、`POST codex-runtime/configure {mode:"auto"}` 或 `{mode:"manual",path}`，沿用 owner Peer、客户端标识和严格输入校验；macOS/Linux 返回平台状态，不能保存 Windows 路径设置。调用方为[设置页](../web/codex-runtime.tsx)，执行侧为[环境服务](../src/codex-runtime.ts)和[原生适配器](../src/codex-harness.ts)。[验证记录](verification/2026-11-17-codex-runtime-metrics.md)区分合成测试、真实 CLI/SDK 与 Windows 桌面验收。

## 合入后分层验收（2026-11-16）

最新完整性结论见[综合评审](verification/2026-11-16-codex-permission-audit.md)：!114 已合入，本轮又修正实际 Cordis Agent 作用域中的服务访问错误，sandbox/approval/userQuestions 通过同一上下文的公共 get 读取。MCP 授权回答必须匹配问题和本次提供的选项；问答返回后再检查取消。旧报告的全量通过不替代 Windows 受限登录、桌面加载和人工审批验收。

executor 运行中释放先请求取消，独立两秒截止计时保证进入 stop；进入 stop 阶段即关闭 RPC，再向进程发送 EOF，给原生 CLI/启动器 1 秒清理。仍存活时只终止本次自有进程，Windows 用其 PID 子树（3 秒命令限时），其他系统 TERM 后最多再等 1 秒 KILL。Windows 整进程树仍需实机证明。

`node --import tsx tests/codex-permission-matrix.mjs --all` 使用隔离 home、项目与回环模型/MCP 检查三种模式下的 Skill 正文/脚本、工具和项目内外读写；默认不带参数只验受限模式。实际成功需要原生命令回执和磁盘效果一致。DSH 专属 `.dsh/skills`、`.dsh/memory-center.json` 不自动转为 Codex 原生资源；Codex 使用自身发现路径及 MCP 配置。MCP 服务授权独立于文件沙箱，技能加载也不授予脚本执行权限。

2026-11-15 已按[修复验收](verification/2026-11-15-always-on-codex-boundaries.md)处理[前轮再审](verification/2026-11-14-codex-compatibility-recheck.md)的原始样例。[独立落地复查](verification/2026-11-15-codex-landing-audit.md)保留的 isOther 默认值、dependentRequired 任意表单两项 P2 已按[本轮收敛](verification/2026-11-15-codex-p2-closure.md)修正。2026-11-16 已从固定发布 191a4caf5965 正常重载本机 DSH，954 项及原生 CLI/SDK/组件交互通过；DSH 配置的 Grok 4.5 实际原生工具、skill、同线程续聊及独立原生压缩通过，见[桌面与真实 API 验收](verification/2026-11-16-codex-grok45-deployment.md)。长期运行和真实业务投递仍分别验收。

Work 本地业务项目可选择 `dsh` 或 `codex`。旧项目缺少 `harness` 时使用 DSH。添加项目和“项目设置 → 常规 → 执行模型”共用选择；底座、模型、思考等级一起保存，配置校验失败时保留原值。

Codex 覆盖待办执行、主控派发的调查/实现、获批的合入执行，以及项目下手动新建和继续的原生工作对话。新建普通项目对话采用项目默认底座；已有对话沿用自己的 CLI。输入区的 CLI 下拉框可单独选择 DSH / Codex CLI，持久保存后从下一次输入生效。关联项目或修改项目底座只影响之后新建的对话和派发执行；派发执行保存自己的底座快照。云端 Agent、主控整理/复核/推荐，以及标题等辅助推理保留现有链路。

## 对话 CLI 与模型选择（2026-11-16）

输入区从宿主读取选择与运行状态，运行中显示本回合实际使用的 CLI 并禁止切换；保存期间的新输入明确返回“CLI 正在保存，请稍后重试”，保存失败保留原选择。Codex 选项根据当前对话模型的 Responses 路由、SDK 接口及主机可执行文件可用性确定。自动派发对话只展示派发时的 CLI，不允许从该入口改动底座或权限。主控及未登记的本地业务项目对话不展示该控件。

项目模型和思考等级仅作为未配置新对话的初始值。宿主在 agent 创建时按工作目录定位项目，并在首次输入时补齐尚未初始化的选择；已有原生 model/selection 或 request/header 时保留该对话自己的模型与思考等级。用户在原生模型菜单选择其他 Responses 模型后，发送和续聊均使用该选择，不再逐次覆盖为项目默认模型。切换 CLI 保留该对话的模型；权限未变时切回 Codex 继续原生线程及后台终端，权限变更后的恢复边界见下方会话约定。原生上下文容量切换限制仍按下方模型路由约定处理。

2026-11-16 项目关联隔离修复：创建时在首条请求写入前捕获新对话的默认 CLI；没有独立选择记录的旧对话根据实际请求及 Codex 启动记录恢复原底座。首次项目原生执行前，将 CLI 原子保存为对话选择，并记录会话创建时间，失败回合、重启及相同 ID 的新会话均按所属会话处理。已有原生 DSH 对话继续使用自己的模型与工具，即使项目随后选择 Codex，非 Responses 模型也能继续；用户显式切换到 Codex 时仍校验 Responses 兼容性。运行中后续步骤保持已准入的 CLI。见[隔离修复与验证](verification/2026-11-16-native-model-isolation.md)。

客户端在公开 conversation.hero.agentPreset 入口保留原模式控件并紧随 CLI 选择；已有会话注册 conversation.session.header.actions，顺序 -9 紧随模式标签 -10。两处按是否空白会话互斥展示，使用原生 Menu 和浮层，不再占输入框工具行；草稿、附件和发送操作继续由宿主管理。原功能及本机首轮证据见[对话 CLI 与模型验收](verification/2026-11-16-conversation-cli.md)，新位置和原生菜单见[样式验收](verification/2026-11-16-conversation-cli-native-menu.md)。

## 执行归属

用户明确选择完整保留 Codex 原生能力：DSH 负责界面、会话入口和模型路由，官方 Codex CLI 的 `app-server` 负责完整 agent 循环、shell、终端会话、文件修改、skills、MCP、审批、上下文与压缩。插件不修改 CLI，不过滤其工具目录、工具调用或 Responses 载荷，不把调用转给 DSH 执行器，不关闭原生功能，也不另写一套工具循环。

生产进程继承正常的环境、`CODEX_HOME`、个人配置和项目配置；当前模型使用 DSH 的自定义 HTTP Responses 提供方与上下文容量。普通手动对话的执行权限以 **DSH 当前会话**为准，不继承可能更宽或更窄的全局 Codex 权限；[权限适配](../src/codex-policy.ts)在每次新回合提交前通过 `agent.ctx.get("sandboxPolicy")` 和 `agent.ctx.get("approval")` 取得当前作用域仍活动的权威服务，再由 `resolve({ session: agent.session })` 与 `overrideOf(agent.session) ?? config.policy ?? "ask"` 读取文件与审批策略。实际 Agent 作用域不能直接读取未 inject 的服务属性；缺失服务使用下述收紧规则。DSH 的 `ask` 映射 `on-request`，`never` 映射 `never`；菜单“完全权限”的默认组合为 `danger-full-access` / `never`，即 Codex YOLO 等价权限。任一必要服务缺失或沙箱解析无结果时，整体回退 `read-only` / `never`，未知枚举拒绝执行。

线程创建、恢复或分叉显式传递原生 `sandbox` / `approvalPolicy`，每个 `turn/start` 另显式传递 `sandboxPolicy` / `approvalPolicy`；仅在线程创建时设置不能覆盖后续切换。workspace-write 的根来自 DSH resolver，Windows 子进程不扩展到仅文件工具支持的额外写根。自动派发的显式快照策略优先，继续固定只读或工作区写入及 `never`，原生权限菜单不能放宽或打断该任务边界。原生 skills/MCP 的准入仍由 Codex 自己的配置与审批决定。DSH 工具守卫只约束 DSH 底座。

原先的 DSH/PTC 动态工具路径已退出 Codex 分支。旧实现的 `concluded` 与 PTC 附加图片问题因此不再经过该路径：审批取消由原生 CLI 结束回合，原生 MCP 等工具的图片结果直接进入 Codex 上下文。[历史审查](verification/2026-11-14-codex-native-chat-compatibility.md)保留当时事实；本轮结果见[原生嵌入验收](verification/2026-11-14-codex-native-embedding.md)。

## 模型路由

模型来自 DSH 真实目录，仅接受 `api: openai-responses` 且具有合法 HTTP(S) `baseURL` 的提供方。目录只返回 `harnesses` 能力标记，不向客户端返回端点、凭据引用和认证头。

后台用 `llm.listConfigurableProviders()` 定位当前配置，使用 `resolveCallConfig/resolveModelInfo` 解析模型和思考等级映射，`apiKeyEnv` 继续经 `ctx.credentials.resolve` 解析。每个 DSH 回合开始读取配置，运行中保持该回合的快照。思考等级关闭映射为原生 none；恢复默认时保留当前完整 collaborationMode，只恢复已保存的原生默认 effort。输出与压缩策略由原生 Codex 管理。

工作台从 DSH Responses 目录生成当前 app-server 专用的原生模型目录，包括模型名称、输入能力和上下文容量；Codex 使用该容量计算原生压缩。相同容量可继续使用存活进程。显式切换 CLI 后选择不同容量，或同一模型容量扩大时，可重新连接并恢复线程；连接释放后旧后台终端不再可控。其他无法安全热切换的容量变化先提示用户，保留原线程和正在运行的终端。

子进程连接带随机令牌的回环入口，宿主将请求转给 DSH 配置的第三方 API。DSH 解析出的密钥和自定义认证头不注入子进程、不写入 Codex 配置，也不交给网页。转接支持 `/responses`、`/responses/compact` 和 `/models`，透传原生请求、成功响应和协议头，拒绝重定向；错误响应保留状态码、原生 code/type/message 与 Retry-After、请求标识、限流头，已知认证值脱敏，错误正文最多读取 64 KiB。成功 SSE 中途断开时结束连接，由 Codex 处理连接失败，不向 SSE 追加 JSON。无需另配 OpenAI 账号。转接先鉴权再解析 URL，非法请求只结束该请求。认证后的 `thread-id`、`x-codex-turn-metadata` 选择不可变的回合路由，子线程沿 parent_thread_id/parent_turn_id 继承原回合；父对话切换后，旧子线程和延迟到达的旧回合请求仍使用原提供方。配置过原生线程后，身份不明的写请求拒绝转发。第三方网关须接受该 CLI 实际使用的 Responses 工具类型、命名空间、SSE、图像和压缩协议。

## 会话与交互

Codex 回合结束时，DSH 助手消息使用模型来源类型，保留实际供应商和模型。流式过程由 Codex 插件事件保存，宿主的助手消息记录空的原生流数组。旧版本留下的缺失字段可在独立副本中补齐，并经 DSH 持久化读取器和会话恢复校验。[旧对话恢复验证](verification/2026-11-18-controller-session-recovery.md#codex-项目旧对话)

[DSH 宿主](../src/dsh.ts)安装[桥接器](../src/dsh-codex-bridge.ts)及[对话 I/O 适配](../src/codex-conversation.ts)，在输入入口选择执行归属；不再拦截 `llm/stream`。标题等辅助推理与 DSH 会话保留原链路。SDK 缺少必要接口时明确拒绝 Codex 执行。

每个 DSH 会话独立关联原生 thread。权限未变时可复用存活的 app-server 和后台终端，空闲进程按上文规则回收。插件卸载、会话销毁或普通对话权限切换时释放对应 executor。DSH 权限菜单允许运行中切换；桥接器监听同一 Session 的 `session/event` 中 `sandbox/mode` 与 `approval/policy`，待同步权限事件发布完成后在微任务中处理，中止旧 run 并释放旧 executor，旧代 Session 的事件不影响新会话。下次通过原生 `thread/resume` 恢复持久历史，但不重新接入旧权限的后台终端。释放路径有独立的两秒 stop 截止计时，不因挂起的 `turn/steer` 或展示收尾回调无限保留旧 RPC 通道；已发生的操作不能撤回，未确认完成的提交保留 unknown/待核对。该截止计时不代表 Windows npm wrapper 的整个进程树已验收清理。已有 Codex 线程保留自身历史；升级前已进入旧线程的内容不能追溯清除，核验新边界应新建对话。

运行中 Steer 使用 `turn/steer` 和 `expectedTurnId`，取得准入回执后才通过 SDK 原子批次将对应输入写入可见记录并移出队列，后来插入的输入不受影响；DSH 最终完成等待本轮准入落盘。失败的追加输入留在 DSH 队列并提示核对，不自动重复发送。停止在提交前会阻止 `turn/start`；已提交但确认尚未返回时记住取消意图，在通知或 ACK 提供 turnId 后只发送一次 `turn/interrupt`。正常的 serverRequest/resolved 或父回合完成只撤销问题的等待，不转换成用户停止。子线程完成不结束父回合，父回合结束也不撤销原生子线程的独立交互。

原生 shell/文件审批、权限授予、用户问题及 MCP elicitation 经 DSH 原生 `userQuestions` 呈现，原样返回 Codex 决策；一次/会话/规则选择由 Codex 处理。普通 MCP `form` 保留单选/多选枚举、数组、数值与布尔类型，按原生 schema 校验后才返回 accept，错误输入可修正。网络审批展示目标 host/protocol 与额外权限。嵌套对象解析为 JSON；组合 schema 及允许任意 schema 的 `openai/form` 使用完整 JSON 输入，经相应 draft 的 Ajv 验证后返回，未支持的 schema 拒绝接受。未知结构化交互保留 JSON 响应入口。只读/写入任务使用的是原生 sandbox，DSH 不代替 Codex 决定是否执行工具。

原生交互的取消与故障分开返回：中断信号、`AbortError`、`ASK_ABORTED`/`ASK_CANCELLED` 保持 `-32800 / Client interaction cancelled`；其他异常使用 `-32603 / Client interaction failed`。`NO_PROVIDER`、`CALLER_NOT_LIVE`、`DELEGATED_CALLER` 仅附固定的客户端重连、活动会话或交父代理处理提示，不向 CLI 透传异常正文、堆栈、嵌套原因或任意错误码。普通取消决策仍原样返回，结构化确认空回答按标准 `AbortError` 处理。

原生用户问题通过编码 ID 保留 isSecret/isOther，客户端在原生 composer 槽位按该标识呈现；其他问题继续使用原组件。isOther 省略按原生默认 false 处理；有选项时仅显式 true 才允许自由回答，无选项问题保留文本入口。秘密回答使用 password 输入，仅存于组件内存，重挂载、关闭或提交后清空，不调用 DSH 持久草稿 store。禁止其他选项的题目不展示自由输入，宿主根据原问题再次验证选项。正常返回的秘密值仍交给原生 Codex 请求，其后处理由 Codex 管理。

线程映射保存于 `codex-threads/<会话 ID>.json`，包含会话创建时间、线程 ID、输入游标、已完成的原生回合 ID 和原生默认 effort，原子写入且权限 `0600`。DSH fork 仅继承可见前缀内已完成的 checkpoint，并以 `lastTurnId` 原生 fork，避免包含源线程后续内容；没有安全 checkpoint 时新建原生线程，从当前用户输入开始。

只有父线程 `turn/completed` 的 `completed` 状态构成正常结束。已提交回合后丢失进程或启动确认时保留 unknown/待核对，不盲目重新派发。业务验收仍由原有回执规则判断。

## 输入与聊天渲染

[输入适配](../src/codex-input.ts)转发当前回合新增的真实用户输入及附件，显式切换 CLI 也遵循相同边界。文字保持原文，多条排队输入按顺序衔接。根据消息来源排除 DSH 注入的项目规则、技能目录/展开正文、时间/运行提醒及其他生成内容，旧 assistant/tool 消息也不作为用户输入传入。项目 AGENTS、技能发现/加载、MCP 及 developer instructions 均由原生 Codex 决定，不再额外生成历史 JSON 包装或 Windows 操作提示。文件以 CLI 可读的宿主副本路径提交，上传完成后输入区展示该路径。图片按原顺序使用 Codex 原生图像输入和当前模型的尺寸规则，已卸载图片保留路径或原附件标识。没有针对整段历史的固定八图限制，纯文字续聊不重新加载旧图片。

[事件镜像](../src/codex-mirror.ts)只保存展示事件，使用 SDK `appendPluginRecord` 的 ignorable 扩展记录，不伪造 DSH 工具执行。`plugin:amr-codex/start` 标识步骤；`item` 按 runId/itemId 保存原生事件与增量；`thread/checkpoint` 保存线程边界；`subagent` 保留子线程事件。展示写入失败不停止 Codex，原生最终消息仍作为后备。

[客户端投影](../src/codex-chat-client.ts)经公开的 `uiConversation.events` 注册，将过程说明、推理、工具卡与最终答复交给 DSH 原生 ChatFlow、AssistantNodeView、Markdown 和工具组件渲染。不同原生 item 保持独立、固定锚点，收尾只合并同一最终答复，历史重放保持同序；原生用户 item 由 DSH 自有输入行呈现。未专门识别的原生类型显示可检查的结构化记录。计划增量和无 itemId 的计划更新保存为独立展示项，MCP 进度显示在原生工具卡旁。MCP 内嵌 PNG/JPEG/GIF/WebP 显示图片，编码正文不展开；SVG、远程 URL 和超过 16 MiB 编码的图片不生成预览，原始结果继续保留在事件中。客户端只消费记录，不参与执行。

原生 `error` 与 `turn/completed.error` 按错误字段结构化脱敏并保留可诊断原因；整个完成事件及其 turn ID/items 不因诊断长度限制而截断。同一回合的重试状态合并显示，完成后显示已恢复或最终失败。stderr 仅保留末尾 8 KiB，异常退出时脱敏显示。`collabAgentToolCall` 显示操作、任务与子代理状态/结果，子线程记录按线程归组，旧持久子线程记录可回放。`imageView` 从 CLI 已报告的主机路径异步读取栅格预览（12 MiB、1 亿像素以内），`imageGeneration.result` 和 MCP 图片直接预览；不增加客户端任意文件读取接口，不展示编码正文，媒体读取失败不改变 Codex 结果。

## 配置与验证

`POST projects/create` 和 `POST projects/assistant` 接受可选 `harness: "dsh" | "codex"`；省略时创建用 DSH、修改保留原值。`WorkProject.harness` 保存项目选择，`Run.harness` 保存派发快照，`harness-sessions/<会话 ID>.json` 保存底座及自动任务的原生权限策略。

`POST sessions/harness/models` 接受 `{sessionId}` 并返回当前底座及可选的服务商兼容过滤规则。`POST sessions/harness` 接受 `{sessionId, forHarness?}`，返回 `{selection: {harness, source, running, available, requiresModel?, modelChoices?, hasCodexThread?, reason?} | null}`；`forHarness` 可指定 `dsh`、`codex`、`current` 或 `selection`。来源 source 为 project、conversation 或 task。`POST sessions/harness/select` 接受 `{sessionId, harness: "dsh" | "codex", model?: {provider, model}}`，成功返回同一 selection 结构。两者复用现有 owner Peer、登录及客户端请求头校验；会话 ID 只允许 1–256 个字母、数字、下划线或连字符，额外字段拒绝。请求格式错误返回 HTTP 400；运行中、自动任务与兼容性冲突返回 HTTP 409 及 error 文案。普通对话在原子文件中标记 `source: "conversation"`；旧无标记文件继续视为派发快照，禁止该入口覆盖。

主机需安装 Codex CLI；安装识别统一经平台适配器，支持 PATH、常用位置及 Windows npm/pnpm cmd/ps1 入口，也可用绝对路径 `AMR_CODEX_BIN` 指定，见[更新与 Windows 验收](plugin-updates.md)。网页使用 DSH 后台主机的 CLI。此前 macOS 本机及隔离验证版本为 DSH **0.2.2-rc.2**、Codex CLI **0.147.0**；Windows 的 DSH **0.2.2-rc.3** / Codex CLI **0.169.0** 已完成下节所列的全权模式固定命令差分，受限模式仍有 1385，不沿用旧环境或其他模式的通过结论。实际 CLI、原生 DSH driver 与原生界面组件分别验证；真实桌面及 Grok 4.5 Responses 路由已按[部署证据](verification/2026-11-16-codex-grok45-deployment.md)通过，其他提供方和长期运行需独立验收。

## 原生菜单、终端与素材生成（2026-11-28）

对话菜单基于 DSH 当前模型目录筛选 Responses 模型，运行中或自动派发对话保持锁定。Codex 主线程计划与目标在原生任务区展示，子线程与后台终端接入宿主顶部菜单；停止终端时使用当前会话签发的行标识。手动 Codex 对话支持 `/review` 和 `/compact`，按原生回执保存结果。已关联的项目记忆 MCP 在每次请求时复核项目、工作区和平台身份。

`GET codex-runtime/cli` 和 `GET codex-runtime/settings` 分别返回 CLI 探测与宿主设置；`POST codex-runtime/terminals` 使用 `{sessionId, observedId?}` 读取后台终端，`POST codex-runtime/stop-terminal` 使用 `{sessionId, id}` 停止该会话内的终端。各接口复用宿主访问控制和客户端请求头。

小游戏工作台的 Codex 生图复用同一 DSH Responses 模型路由和 app-server，在单次素材临时目录执行，使用 `workspace-write` / `never`，只在成功回执后接收该目录的 `image.png`。项目模型和服务商必须支持实际生图请求。独立 Studio Engine CLI 不再自行运行旧的 `codex exec`；独立使用时可通过 OpenAI 图片 API 生图。实际生图能力需按所选服务商单独验证。

## Windows 权限映射与差分验收（2026-11-16）

用户明确原生对话菜单已选“完全权限”。[本轮复现与修复记录](verification/2026-11-16-codex-windows-interactions.md)据此纠正首阶段诊断：旧插件未读取 DSH 原生会话权限，且仅在线程初始化传递任务策略；固定 `read-only` / `never` 的原版 CLI 与插件均报 1385，只能证明受限沙箱路径在本机失败，不能推导用户选 full 后也应修改 Windows 登录权。该主修复方向已撤回，用户未确认执行过系统策略更改。

Windows 10 Enterprise 10.0.19044 / DSH 0.2.2-rc.3 / Codex CLI 0.169.0 的最终差分中，显式 `danger-full-access` / `never` 的原版 app-server 与插件两路，原生命令均 completed、exitCode=0、输出标记匹配且审批数为 0；只读对照仍在命令启动前返回 `CreateProcessWithLogonW failed: 1385`。全权通过来自真实 CLI 与回环合成模型，不代表提供方真实 API、人工 UI 审批、桌面已部署或其他原生能力已经验收。

在源码仓库运行 `node --import tsx tests/codex-sandbox-contract.mjs`，默认仍为 `read-only` / `never`；仅显式附加 `--full-access` 才对该次 fixture 的两个临时线程测试 `danger-full-access` / `never`。检查使用本机 Codex 配置与沙箱安装、回环合成模型，只运行输出标记的固定命令，不改全局配置，不自动由受限失败切为全权，不调用真实模型或授予审批。成功必须匹配父线程/回合/调用 ID 的原生命令完成事件、completed、exitCode=0、独立一行的输出标记及正常回合结束，不能只看回合 completed。两路分别限时 45 秒，每次独立目录记录 running/failed/passed；脱敏结果位置由命令输出。

[Codex 0.169.0 源码](https://github.com/openai/codex/blob/rust-v0.169.0/codex-rs/windows-sandbox-rs/src/elevated/runner_client.rs)与 [Microsoft API 文档](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-createprocesswithlogonw)仍可用于后续独立排查受限模式的账号登录权；当前未证实具体本地/域拒绝策略。本轮不授予系统登录权、不重建账号、不刷新 ACL，不把这些操作作为用户已授权全权模式的修复前提。

官方协议依据：[Codex App Server](https://learn.chatgpt.com/docs/app-server)。本项目不修改全局 Codex 或 DSH 配置。
