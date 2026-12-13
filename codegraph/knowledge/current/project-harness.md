---
status: current
updated: 2026-12-12
---
# 项目执行底座

2026-11-28，外网仓库将 Codex 对话和小游戏生图统一到 DSH Responses 路由与 Codex app-server。会话驱动、显式切换时的可见历史、模型目录与容量、后台活动和记忆 MCP 以[执行契约](../../../docs/project-harness.md)为准；独立素材引擎不再启动旧 CLI 入口。验证和范围见[迁移记录](../history/20261128-github-codex-migration.md)。

Codex 回合写入 DSH 的最终回复包含模型来源与宿主流数组。原生 CLI 的过程、线程及工具结果由插件事件留存。真实旧会话和项目选模已复核。[恢复记录](../../../docs/verification/2026-11-18-controller-session-recovery.md#codex-项目旧对话)


2026-11-18 已安装 0.3.7 在本机真实启动 Codex CLI，以只读权限调用原生命令并完成 Grok 4.5 回合。该轮手动选择了模型。[真实验证](../../../docs/verification/2026-11-18-codex-memory-live.md)

2026-11-18 工作台 0.3.7 已发布并更新至本机 DSH，实际运行、备份和验证范围见[发布与本机验收](../../../docs/verification/2026-11-18-workbench-037-release.md)。

2026-11-18 修正分支按实际工作区成员初始化会话，仅选用 Codex 时接入原生 CLI。保存 CLI 选择即更新统计来源。Work 在工作结束后提取验收证据，文件路径在发送前展示，图像使用原生输入。本轮修复了下方 0.3.6 审查发现的三个问题。[修正验证](../../../docs/verification/2026-11-18-harness-memory-isolation.md)

2026-11-18，0.3.6 的两条在用模型路由通过真实短文本校验。已确认三项待修复行为：普通 DSH 被损坏记忆配置阻断、移除配置后旧工具仍出现在模型请求中，以及同模型切回 DSH 后界面统计未切回。Work 结构化报告和附件说明仍会追加到 Codex 输入。[Codex 与 DSH 隔离审查](../../../docs/analysis/2026-11-18-codex-dsh-isolation.md)

2026-11-17，[原生 DSH 与延迟审查](../../../docs/analysis/2026-11-17-dsh-harness-latency-audit.md)基于 `66911cd` / 0.3.6：实际 SDK 的 90 回合原生/宿主/记忆差分请求一致，本地路径为亚毫秒；普通 DSH 仍会被损坏的项目记忆配置阻断，尚未修复。生产旧会话存在两次各 300 秒模型流空闲超时和传输重试；不能将其归因于 0.3.6 或断定模型本体降速。1153 项、构建、真实 CLI/SDK 合成联调通过；重载后真实性能与 Windows 未验收。

2026-11-17，[0.3.6 发布与本机验收](../../../docs/verification/2026-11-17-workbench-036-release.md)：源码 `3f832fb1e3ef735ebd44fdc188f1f5d92e232fc1` 已发布并加载，本机版本显示 0.3.6，安装文件和原会话保留；真实 Codex 对话按用户要求自行验证，Windows 实机另验。

2026-11-17，[纯 Codex 驱动边界修复](../../../docs/verification/2026-11-17-codex-native-boundaries.md)接续五项审查：输入入口接管，DSH 准备/压缩对 Codex 为零；Work 明确验收输入、原生错误转交、子代理与媒体展示补齐。当前契约见[执行底座](../../../docs/project-harness.md)。1153 项、真实 CLI/完整 DSH Host、原生运行时及组件浏览器验证通过；保留一处已校验的 SDK 回合游标兼容点，未发布或安装。下方“尚未修正”属于先前审查时点。

2026-11-17，基于 develop `3135f9c8cd3a` / 0.3.5 的[简洁性与完整性审查](../../../docs/analysis/2026-11-17-codex-simplicity-audit.md)发现尚未修正的宿主前置隔离、Work 结果协议、错误诊断和子代理/媒体展示缺口。1149 项及真实 CLI/SDK 合成契约通过不代表已成为纯展示外壳；实际 SDK 中 Codex 回合仍经过宿主自动压缩检查。本机安装链接只读核对为 0.3.4，运行进程和 Windows 桌面生效未核对。本轮只交付审查记录。

2026-11-17，[原生输入边界](../../../docs/project-harness.md#原生输入边界2026-11-17)改为仅转发真实用户输入与附件；DSH 技能目录、规则/时间快照和 Windows 操作建议退出原生输入，首次切换不导入旧 DSH 历史。Codex 自行加载 AGENTS、技能及 MCP。源码与真实 CLI 合成验证见[验收](../../../docs/verification/2026-11-17-codex-native-input.md)；旧线程历史保留，发布及 Windows 桌面生效另验。

2026-11-17，[0.3.4 Release](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.4) 已包含下方 Windows Codex 环境与统计源码，固定提交 `eb29712e94fb02b4ab32c76fde53f887ee3c4fe7`；隔离环境中真实更新发现、远端下载及包安装已验证。本机和 Windows 桌面未安装本版，见[发布回执](../../../docs/verification/2026-11-17-workbench-034-release.md)。

2026-11-17 新增[Windows 环境与运行统计](../../../docs/project-harness.md#windows-shell-与运行统计2026-11-17)：设置可自动发现已安装最新 PowerShell 7+ 或手动选路径，下一轮变更恢复原线程；子进程 UTF-8 保留；每轮环境指导已由上方原生输入边界更新移除。整轮累计 token 与 SSE 解码计时通过持久投影供原生统计栏读取，重复/恢复/分支不重计，旧日志缺失速率不补造。CLI 0.169.0、DSH SDK 0.2.2-rc.2 与原生组件浏览器通过本机合成验证；Windows 桌面与实际发布状态另验，见[完整证据](../../../docs/verification/2026-11-17-codex-runtime-metrics.md)。

2026-11-16 合入后[综合复审](../../../docs/verification/2026-11-16-codex-permission-audit.md)确认 !114 已合入，但真实 SDK 又复现直接访问 sandboxPolicy 的 Cordis 作用域错误。本轮使用精确 Agent context 公共 get 读取 sandbox/approval/userQuestions，缺失服务整体收紧；MCP 回答校验问题和可选范围，取消后迟到回答拒绝。释放改为 EOF 优先及自有进程有界终止，Windows 使用本次 PID 子树。两版 CLI 0.147.0/0.169.0 的 macOS 分层矩阵、实际 DSH driver 已通过；Windows 1385、最新桌面/人工审批与整进程树另验。DSH 专属安装不等于 Codex 原生资源发现。本记录接续下方历史，不以旧全量通过认定完整权限验收。

2026-11-16 全量续修保留下述 Codex 权限与交互修复，并与最新 develop 的通道命令、原生会话隔离共同集成；Windows 外部 CLI、路径、Store 原子替换和测试同步按[开发工具当前事实](development-tooling.md)核对，最新门禁和合入状态见[续修验证](../../../docs/verification/2026-11-16-windows-full-suite.md)。下面 1013 项 / 37 败与“只推送未合入”是前轮权限任务的历史结果，不作为续修结果。

2026-11-16 项目关联隔离修复：项目底座只作为新对话的初始值；已有对话按独立选择或执行历史保留 CLI，原生 DSH 非 Responses 模型可继续。首次原生执行前保存对话底座与创建时间，运行中步骤、失败恢复及重启续聊保持选择，相同 ID 的新会话不继承旧快照；显式切换和自动派发规则保留。源码与安装 SDK 验证见[本轮记录](../../../docs/verification/2026-11-16-native-model-isolation.md)，本轮未更新运行中的 DSH 插件。

2026-11-16 Windows Codex 权限修复以[执行契约](../../../docs/project-harness.md#执行归属)和[两阶段验证记录](../../../docs/verification/2026-11-16-codex-windows-interactions.md)为准。用户明确原生菜单已选完全权限；普通对话改为读取精确 Agent Session 的 DSH sandbox/approval 权威服务，显式传入线程和每个原生回合，full + never 为 `danger-full-access` / `never`（YOLO 等价）。任一必要服务缺失整体回退只读 / never，未知枚举拒绝；自动任务显式受限快照优先。权限事件在微任务中取消普通对话旧 run、释放旧 executor；下一轮 resume 保留历史，不接旧权限终端，独立 stop 截止计时不等待挂起的 steering/展示收尾。

Windows 10 Enterprise 10.0.19044 / DSH 0.2.2-rc.3 / Codex 0.169.0 的最终全权差分，原版 CLI / 插件均命令 completed、exitCode=0、审批 0；默认只读对照仍报 1385。只读复现不能代表用户 full 场景，撤回此前以修改 Windows 登录权为主修复方向的建议；用户未确认改过系统策略，不推断已改。聚焦最终 44/44、构建通过；全量 1013 项 976 过 / 37 败，逐名对照仍有新增 Store 并发失败、因果未证，不能声称零新回归。本轮仅提交推送分支，不合入、安装或重载；真实模型 API、人工 UI 审批与桌面端到端未验，第二阶段 CodeGraph bootstrap / explore 已通过，最终 canonical LF audit / export 已通过，严格引用检查无阻断，提交快照从暂存内容的 LF 副本导出。

同轮审批异常按[交互契约](../../../docs/project-harness.md#会话与交互)区分取消（-32800）与交互故障（-32603），仅固定 SDK 分类提示可进入 CLI，异常正文不外传；三个 CLI 测试装置改用跨平台 `.mjs` 入口。第一阶段 29/29、998 项中 961 过 / 37 败及固定只读差分保留为历史，不替代最终权限验收。Windows npm wrapper 整个进程树的收尾 P2 仍待验证，不由新增 stop 截止计时宣称彻底解决。

2026-11-16 CLI 控件按用户截图调整为紧随“标准模式”的原生 Menu，去掉 CLI 前缀并加终端图标；新/已有会话入口互斥，保留原执行和模型行为。977 项、安装插件契约及十七项原生控件浏览器检查通过；!96 合并提交 09d35bb6cabe 已从干净、锁定发布目录实际重载，原生新/已有对话菜单、双向切换、运行锁定、49 制品及原数据/2453 日志前缀/九份配置保留通过，见[样式及本机验收](../../../docs/verification/2026-11-16-conversation-cli-native-menu.md)。原模型默认保持，未发测试消息，旧发布和完整停机备份保留。

2026-11-16 对话输入区新增 DSH / Codex CLI 持久选择，只影响当前对话；运行中和自动任务禁用，模型兼容性按该对话实际选择确定。项目模型仅初始化尚无原生选择或请求的新对话，手选模型在发送/续聊时保留。963 项、实际 SDK/CLI 合成模型请求及十一项浏览器检查通过；本机已按授权从固定发布 04c9f986b12d 重载，真实下拉、新对话选模、46 项制品及原数据/2452 日志前缀保留通过，见[源码验收](../../../docs/verification/2026-11-16-conversation-cli.md)和[本机验收](../../../docs/verification/2026-11-16-conversation-cli-deployment.md)。

2026-11-16 本机已从固定发布 191a4caf5965 正常重载，唯一插件启用并运行，43 制品一致；954 项、六 SDK、原生 CLI/driver 及三个组件浏览器入口通过。DSH 的 grok/grok-4.5 Responses 路由实际完成两轮、三次原生命令，文件读写、自动 skill、同线程续聊和独立原生压缩均通过。原模型、业务数据、会话及配置保留，原默认模型和同步状态恢复。真实业务投递、长期中断和跨平台未验收，见[桌面与真实 API 证据](../../../docs/verification/2026-11-16-codex-grok45-deployment.md)。

2026-11-15 已在[两项 P2 收敛](../../../docs/verification/2026-11-15-codex-p2-closure.md)修正[独立落地复查](../../../docs/verification/2026-11-15-codex-landing-audit.md)的剩余边界：isOther 省略按 false，前后端都仅在显式 true 时开放有选项题目的自由回答；openai/form 统一填写完整 JSON 并按原 schema 校验，普通 MCP 字段表单保留。当轮 943 项、原生 CLI/SDK、原生组件的封闭题及表单报错/修正/提交通过；固定发布已再次回归。

2026-11-15，[前轮再审](../../../docs/verification/2026-11-14-codex-compatibility-recheck.md)的 4 项 P1、6 项 P2 已按[边界修复验收](../../../docs/verification/2026-11-15-always-on-codex-boundaries.md)逐项处理。正常交互清理保留最终消息；提交前取消无模型/工具调用，待 ACK 取消补发一次 interrupt；原生子线程按父回合保留提供方快照；切回 DSH 使用项目新模型。秘密问题采用内存密码输入，关闭选项在前后端验证；审批显示网络范围，嵌套和组合表单由完整 schema 校验。原生计划/MCP 进度及栅格图片均通过实际组件浏览器复核。该轮隔离证据与上方后续部署实测分别记录。

Work 本地业务项目保存可选 `harness`，默认 DSH。Codex CLI 同时覆盖项目原生新建/继续对话和派发任务，模型来自 DSH Responses 路由，凭据由宿主解析。项目默认 CLI 和模型只初始化新对话，已有对话保持自己的执行底座，可在模式右侧的下拉菜单单独切换。派发冻结底座，未知执行结果保留待核对。

用户明确完整保留 Codex 原生能力。官方 app-server 拥有工具循环、shell/终端、文件修改、skills/MCP、审批和压缩，DSH 负责 UI、会话入口、模型路由及当前会话的权限选择。生产继承原有 Codex home/config/env，但普通对话不继承 Codex 默认权限，而是显式映射 DSH 的两个原生权限旋钮；自动任务的受限快照优先。不移除内置工具、不改写 Responses 载荷、不使用 DSH/PTC 执行 Codex 工具；DSH 工具守卫本身不属于 Codex 执行边界。

每个 DSH 会话在权限未变时保持原生进程、线程及后台终端，正常结束不关闭；权限切换释放旧 executor，进程恢复用 thread/resume 保留持久历史而非旧权限终端。线程映射独立原子持久化。运行中 Steer 进入 turn/steer，停止进入 turn/interrupt；子线程事件与父回合隔离。思考等级默认值使用原生完整 collaborationMode 无损还原；CLI 不能热改已加载的线程容量；显式切换和同模型容量扩大时可按当前契约重连，其他无法安全热切换的情况保留原线程和终端并提示。DSH fork 使用可见前缀中的已完成 native checkpoint，排除源线程未来内容。

只投影新增文件/图片，附件仅保留名称/路径信息和路由尺寸/大小规则，去重并跳过 offloaded 图片解码。原生 item 通过 ignorable 插件记录交给 DSH 公开 registry 和原生聊天组件，固定锚点保留过程/最终顺序，收尾和重放不重复答复。展示失败不终止 CLI。

[历史兼容审查](../../../docs/verification/2026-11-14-codex-native-chat-compatibility.md)的六类问题以[原生嵌入验收](../../../docs/verification/2026-11-14-codex-native-embedding.md)记录处理。真实 CLI 0.147.0 的工具目录与直接启动逐项一致，原生工具、skills/MCP 图片及审批、终端跨轮次、resume/fork 通过合成验证；DSH SDK 0.2.2-rc.2 实际 driver 和原生组件浏览器验证通过。桌面真实模型覆盖以上方部署证据为准。

来源：[完整契约](../../../docs/project-harness.md)、[桥接器](../../../src/dsh-codex-bridge.ts)、[CLI 适配器](../../../src/codex-harness.ts)、[权限适配](../../../src/codex-policy.ts)、[事件镜像](../../../src/codex-mirror.ts)、[客户端投影](../../../src/codex-chat-client.ts)、[模型边界](../../../src/dsh-codex-model.ts)、[回环转接](../../../src/codex-relay.ts)。

2026-11-19，Codex 对话支持按设置等待第三方 HTTP 503，在同一模型请求恢复。开关默认关闭。设置页展示实际 CLI 入口并支持 Windows、macOS 的本机安装。运行与停止语义见[执行契约](../../../docs/project-harness.md)，验证见[开发记录](../history/20261119-codex-503-and-install.md)。

2026-11-19，模型等待支持退避、单请求停止和显式服务商去重。主控可临时释放执行名额，插件专用 CLI 完成版本检查后再切换。见[执行契约](../../../docs/project-harness.md)和[验证记录](../history/20261119-model-wait-recovery.md)。

2026-11-19，含模型等待恢复的工作台 0.3.11 已在本机加载；真实第三方故障场景沿用[合成 CLI 回归](../history/20261119-model-wait-recovery.md)，本机部署范围见[发布验收](../../../docs/verification/2026-11-19-workbench-0311-release.md)。

2026-12-06，回环代理升级为 IPv4 优先错峰解析与可配连接超时连接池，消除 `sslip.io` 双栈 `AAAA` 超时引发的周期性 HTTP 502 重试；内置 CLI 安装源与前端投影对齐 Codex **0.171.0**（新增 `sleep`、`dynamicToolCall`、`subAgentActivity`、`hookPrompt`、`mcpAppUi` 投影及 `/mcp`、`/skills`、`/diff-remote` 斜杠命令）。详见[执行契约](../../../docs/project-harness.md)与[开发记录](../history/20261206-codex-relay-dns-and-0171-alignment.md)。

2026-12-06，项目 `codegraph` MCP 改为经 `scripts/codegraph/start-codegraph.mjs` 本地直启并补充 `required = true`，消除 `npx` 每次启动向镜像源发起包元数据校验超时引发的 120 秒启动失败与首步工具漏挂问题。详见[执行契约](../../../docs/project-harness.md)、[CodeGraph 说明](../../../codegraph/README.md)与[开发记录](../history/20261206-codegraph-mcp-local-launcher.md)。

2026-12-12，彻底移除插件旧内置静态模型提示词模板，改为从本机已安装 Codex CLI 隔离提取并按二进制指纹缓存原生 `base_instructions`，同时在进程配置、线程准入与消息入口三层拦截外部 `config.toml` 侵入提示词及 DSH `<system-reminder>` / 缩略图 UI 提示语；补齐 DSH `/skill` 原生加载、顶层 `effort` 默认恢复、`configWarning` / `windows/worldWritableWarning` 告警投影及 PTY `terminalInteraction` 同步。详见[执行契约](../../../docs/project-harness.md)与[开发记录](../history/20261212-codex-prompt-isolation-and-gaps.md)。
