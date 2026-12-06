---
status: current
updated: 2026-11-20
---
# 项目源映射

2026-11-28，Codex 原生接入和小游戏生图迁移以[执行契约](../../../docs/project-harness.md)及[迁移记录](../history/20261128-github-codex-migration.md)为准。

> 当前仓库、Issue 和 Release 位于 GitHub；OA、HikLink CLI 与消息功能已退役（见[清理记录](../history/20261121-retire-oa-hiklink-gitlab.md)）。旧 GitLab 发布及认证验收均属于各自版本的历史记录。

2026-11-24，游戏中心八阶段生命周期视图、自动收录与微信小游戏实时/定时同步以[游戏中心规范](../../../docs/game-center.md)和[开发记录](../history/20261124-game-center.md)为准。

小游戏案例、主控建议确认与双端引擎的当前边界见[小游戏工作台](../../../docs/game-studio.md)和[开发记录](../history/20261121-wechat-game-workbench.md)。旧消息通道仍退役，不影响手工收录素材。

2026-11-20，工作台 0.3.12 发布、本机加载、数据保留及草稿变化以[发布验收](../../../docs/verification/2026-11-20-workbench-0312-release.md)和[开发记录](../history/20261120-workbench-0312-release.md)为准。

主控旧分段的 V4 格式错误与进展事件修正见[消息轮次契约](../../../docs/controller-message-turn.md#主控进展与原生会话恢复)、[恢复验收](../../../docs/verification/2026-11-18-controller-session-recovery.md)及[开发记录](../history/20261118-controller-session-recovery.md)。

2026-11-18 本机真实 Codex、主控记忆权限与首轮补丁以本次验证记录为准。[真实验证](../../../docs/verification/2026-11-18-codex-memory-live.md)

2026-11-18 工作台 0.3.7 已发布并更新至本机 DSH，实际运行、备份和验证范围见[发布与本机验收](../../../docs/verification/2026-11-18-workbench-037-release.md)。

2026-11-18 主控查询、项目显式安装、Codex 会话按需接入、前端切换及 Work 验收以本轮修正证据为准。[修正验证](../../../docs/verification/2026-11-18-harness-memory-isolation.md)

2026-11-18，真实模型、当前桌面回放、两种执行底座隔离与已复现问题按本次报告取证。[Codex 与 DSH 隔离审查](../../../docs/analysis/2026-11-18-codex-dsh-isolation.md)

2026-11-17 原生 DSH 保持性及延迟以[审查报告](../../../docs/analysis/2026-11-17-dsh-harness-latency-audit.md)和[历史记录](../history/20261117-dsh-harness-latency-audit.md)为本轮证据：基于 `66911cd` / 0.3.6，正常隔离差分请求一致；记忆配置错误仍可阻断原生 DSH。历史慢会话确认模型流 300 秒超时与传输重试，不能外推为 0.3.6 线上时延或模型本体回归；本轮仅审查记录。

2026-11-17，[0.3.6 发布与本机验收](../../../docs/verification/2026-11-17-workbench-036-release.md)：源码 `3f832fb1e3ef735ebd44fdc188f1f5d92e232fc1` 已发布并加载，本机版本显示 0.3.6，安装文件和原会话保留；真实 Codex 对话按用户要求自行验证，Windows 实机另验。

2026-11-17，[纯 Codex 驱动边界修复](../../../docs/verification/2026-11-17-codex-native-boundaries.md)接续五项审查：输入入口接管，DSH 准备/压缩对 Codex 为零；Work 明确验收输入、原生错误转交、子代理与媒体展示补齐。当前契约见[执行底座](../../../docs/project-harness.md)。1153 项、真实 CLI/完整 DSH Host、原生运行时及组件浏览器验证通过；保留一处已校验的 SDK 回合游标兼容点，未发布或安装。下方“尚未修正”属于先前审查时点。

2026-11-17 Codex 简洁性与接入完整性以[审查报告](../../../docs/analysis/2026-11-17-codex-simplicity-audit.md)及[当前摘要](../current/project-harness.md)为最新检查证据：基于 develop `3135f9c8cd3a` / 0.3.5，主体原生链路通过，宿主前置隔离、Work 报告协议和事件展示仍有未修正问题。实际 SDK 钩子检查不等于长会话压缩实测；本机安装链接为 0.3.4，运行进程/Windows 未验。本轮只有审查文档，没有实现或部署。

2026-11-17 工作台 [0.3.5 已发布](../../../docs/plugin-updates.md#当前稳定分发2026-11-17)，源码 `6ff3c1d7998d40956134c93c4380edfb74f24e7b`。版本包含 Codex 原生输入边界修正，远端文件回读及隔离 profile 更新见[发布记录](../../../docs/verification/2026-11-17-workbench-035-release.md)；Home MCP 配置单独交付，Windows 桌面仍需实机验收。

2026-11-17 Codex 输入透传以[执行契约](../../../docs/project-harness.md#原生输入边界2026-11-17)、[当前摘要](../current/project-harness.md)及[验证记录](../../../docs/verification/2026-11-17-codex-native-input.md)为准：DSH 只转交真实用户输入与附件，移除其生成提示及旧历史包装，Codex 原生负责项目规则/技能/MCP。当前为本地源码和真实 CLI/SDK 合成模型验收，Windows 桌面未安装。

2026-11-17 工作台 [0.3.4 已发布](../../../docs/plugin-updates.md#034-历史稳定分发2026-11-17)，固定源码 `eb29712e94fb02b4ab32c76fde53f887ee3c4fe7`。远端文件回读及隔离 profile 实际发现/下载/安装见[发布记录](../../../docs/verification/2026-11-17-workbench-034-release.md)，Windows 桌面仍需实机验收。

2026-11-17 Windows Codex 环境设置与原生统计以[执行底座](../../../docs/project-harness.md#windows-shell-与运行统计2026-11-17)、[当前摘要](../current/project-harness.md)及[分层验收](../../../docs/verification/2026-11-17-codex-runtime-metrics.md)为准：已安装 PowerShell 自动发现/手动选择、下一轮恢复线程、整轮累计 token 与原生统计组件。当前本机 CLI/SDK 和浏览器合成验证不替代 Windows 桌面或发布验收。

2026-11-17 下载后点击附件名打开文件以[文件契约](../../../docs/browser-files-and-cast.md#文件接口与保存)、[当前摘要](../current/work-surface.md#下载后点击文件名打开2026-11-17)、[验收](../../../docs/verification/2026-11-17-message-open-downloaded-file.md)和[开发记录](../history/20261117-message-open-downloaded-file.md)核对：使用本客户端真实保存回执，经原生默认应用打开文件；2bcf6a5dea85 已准备为本机下一次启动入口，用户自行重启，真实加载及打开未验收，具体边界见[本机环境](../../../docs/environments/local-dsh.md#发布来源)。

2026-11-17 消息 PDF 后缀和紧凑文件操作以[文件接口契约](../../../docs/browser-files-and-cast.md#文件接口与保存)、[当前摘要](../current/work-surface.md#消息附件下载及图标2026-11-17)、[验收](../../../docs/verification/2026-11-17-message-file-download.md)与[开发记录](../history/20261117-message-file-download.md)核对：通用 MIME 曾使已安装 DSH 将完整 PDF 保存为 bin，修正类型并按真实客户端保存回执提供图标文件夹操作。最终 3a3311dd8ace 已实际重载，真实 PDF 后缀/字节/摘要与访达定位均通过，原业务记录和 6074 个会话前缀保留，详见[本机环境](../../../docs/environments/local-dsh.md#发布来源)。

2026-11-17 侧栏账号行的图标退出、字号和等高布局以[界面规范](../../../docs/ui-style.md#项目悬浮卡与退出按钮2026-11-17)、[当前摘要](../current/work-surface.md#侧栏项目概览与退出按钮2026-11-17)、[账号行验收](../../../docs/verification/2026-11-17-sidebar-account-row.md)和[开发记录](../history/20261117-sidebar-account-row.md)为准；用户随后明确要求代为重启，图标版 f4dc6e5feb5d 已正常启动并观察到真实账号行优化生效，原数据与会话保留核对通过。

2026-11-17 项目悬浮卡主题及退出按钮以[样式契约](../../../docs/ui-style.md#项目悬浮卡与退出按钮2026-11-17)、[当前摘要](../current/work-surface.md#侧栏项目概览与退出按钮2026-11-17)、[验收记录](../../../docs/verification/2026-11-17-sidebar-appearance.md)和[开发记录](../history/20261117-sidebar-appearance.md)核对：修正 HoverCard 实际背景变量并统一替身，退出改用有边框的原生按钮。1136 项、构建、明暗主题及退出交互回归通过；全站样式入口仍遇到已登记的设置页字号差异，本轮未发布或重载。

2026-11-17 工作台 **0.3.3** 已从 GitLab Release 更新并重载本机 DSH，源码 `323c09850065e0f4303e43b9f88b75918015049f`；真实设置及持久状态均确认主动答复关闭。发布 SHA、唯一插件实例、数据保留及一条复核撤回建议的边界见[本机验收](../../../docs/verification/2026-11-17-controller-release-033.md)和[环境契约](../../../docs/environments/local-dsh.md#发布来源)。

2026-11-17 主控主动答复开关以[发送策略](../../../docs/controller.md#主动答复开关2026-11-17)、[发布默认](../../../docs/plugin-updates.md#主动答复默认设置2026-11-17)、[源码验收](../../../docs/verification/2026-11-17-controller-auto-reply-switch.md)及[开发记录](../history/20261117-controller-auto-reply-switch.md)核对：默认关闭，所有面向来源会话的自动答复转为推荐，发送前与在途配置立即检查，重新开启保留原人工建议。1136 项、构建、两项安装 SDK、三组页面及实际解包入口通过；实际发布和加载见上条。

2026-11-17 主动澄清的纯正文和本人风格规则以[本人口吻契约](../../../docs/controller-progression.md#本人口吻与画像补充2026-11-17)、[实际偏好与代码验收](../../../docs/verification/2026-11-17-controller-clarification-voice.md)及[开发记录](../history/20261117-controller-clarification-voice.md)核对：运行中的明确偏好已补充并持久化读回，前缀和表达上下文代码通过 1126 项、构建及两项 SDK；本机已随 0.3.3 重载，真实对外沟通语义未专门复验。

2026-11-17 主控澄清优化以[最小必要澄清契约](../../../docs/controller-progression.md#最小必要澄清2026-11-17)、[本轮验收](../../../docs/verification/2026-11-17-controller-clarification-quality.md)、[当前摘要](../current/controller-progression.md)和[开发记录](../history/20261117-controller-clarification-quality.md)核对：截图作为补充、按当前阻塞点提问、来源和目的说明、跨群/私聊联系人等待以及报告独立质量核验已落实到源码。1120 项、构建及两项隔离 SDK 契约通过；当时未重载或发信，现已随 0.3.3 加载。

2026-11-16 后续发布必须固定限速 8000 kbit/s（1,000,000 字节/秒）。脚本、项目入口、专属发布技能和契约已统一；原生流覆盖 ZIP/清单及中断恢复，不积攒背压追赶额度。当前规则与证据见[发布契约](../../../docs/plugin-updates.md#开发环境发布)、[验证](../../../docs/verification/2026-11-16-release-upload-rate-limit.md)和[开发记录](../history/20261116-release-upload-rate-limit.md)，此前 0.3.2 真实限速成功证据仍按下方发布回执追溯。

2026-11-16 项目创建与升级窗口优化以[界面契约](../../../docs/ui-style.md#新增项目弹窗2026-11-16)、[事件设计](../../../docs/design.md#新增项目弹窗2026-11-16)、[当前能力](../current/work-surface.md#项目创建与更新窗口2026-11-16)和[本轮验收](../../../docs/verification/2026-11-16-project-upgrade-ui.md)为准：创建弹窗保留当前主面板，无更新显示紧凑版本号，升级进度及确认按钮统一主题与边框。该次验收未重载，现已随 0.3.3 加载；全站样式检查的基线失败按验收保留。

2026-11-16 19:22 工作台稳定版 0.3.2 已发布，包源码 `4867c5b5e5b6f7987ea3c8153285fae2da8e8f92`。1092 项、构建、文案、完整包与隔离安装通过；首次网络中断后按 8000 kbit/s 限速恢复原包上传，ZIP/清单完整回读、Release/标签/清单源码及真实更新发现一致。当前状态以[最终发布回执](../../../docs/verification/2026-11-16-workbench-032-release.md#限速恢复与最终发布)和[开发记录](../history/20261116-workbench-032-release.md)为准；不据发布包目标声明推导 Windows 实机通过。

2026-11-16 Codex 合入后权限完整性以[综合复审及验证](../../../docs/verification/2026-11-16-codex-permission-audit.md)、[执行契约](../../../docs/project-harness.md#合入后分层验收2026-11-16)、[当前摘要](../current/project-harness.md)和[开发记录](../history/20261116-codex-permission-audit.md)为准。实际 SDK 修正 Cordis 服务访问；补齐审批范围、迟到取消、EOF 优先退出及分层原生验收。!114 已合入，历史“未合入”与 37 败不作为当前结论；macOS 两版 CLI 通过不替代 Windows 受限登录、桌面生效和进程树验收。

2026-11-16 推荐覆盖最终运行源为 develop 的 cbf7f73c5b04，见[本机环境](../../../docs/environments/local-dsh.md)、[最终验收](../../../docs/verification/2026-11-16-controller-reply-coverage.md#最终本机加载与数据保留)与[当前摘要](../current/work-surface.md#推荐覆盖语义审计2026-11-16)：1080 项、六 SDK、51 制品与唯一运行、数据保留通过；规范状态八条有效人工推荐，六条旧草稿恢复，一条普通派生建议完整留档，关闭请求保留。A03 修正阶段与整条新鲜生成分别取证；不声称所有遗漏稳定恢复。

2026-11-16 Windows 全量失败续修以[开发工具当前事实](../current/development-tooling.md)、[开发记录](../history/20261116-windows-full-suite.md)和[续修验证](../../../docs/verification/2026-11-16-windows-full-suite.md)为准：保留原 Codex 权限修复和最新 develop，外部 CLI 明确解析入口且不经 shell，路径按宿主边界，Windows Store 只对同一原子替换有限重试，私有模式测试不伪称 NTFS ACL，受影响并发测试等待真实完成。最终全量与原生验收、MR 状态按续修记录核对；下面权限任务 1013 项 / 37 败是前轮历史，不代表续修结果。

2026-11-16 推荐覆盖优化以[当前契约](../../../docs/controller.md#未决请求调查回告与文字核验2026-11-16)、[验收](../../../docs/verification/2026-11-16-controller-reply-coverage.md)、[当前摘要](../current/work-surface.md#推荐覆盖语义审计2026-11-16)和[历史](../history/20261116-controller-reply-coverage.md)为准：逐事项覆盖替代整会话澄清阻断，图文请求合并、私聊十五天背景和人工文字范围核验生效于源码；原审计 A02 已关闭的漏读已更正。真实隔离模型覆盖 A01/A04 及关闭保护，A03 的技术结论仍缺调查证据，捕获候选的条件建议可按核验反馈修正后再核验。模型回放、本地回归与真实安装分别记录，不把其他事项的草稿算成原漏项通过。

2026-11-16 项目关联后的原生对话隔离以[执行契约](../../../docs/project-harness.md)、[当前摘要](../current/project-harness.md)及[本轮验证](../../../docs/verification/2026-11-16-native-model-isolation.md)为准：项目默认 CLI 只初始化新对话，已有对话保留执行归属和模型，首次执行保存会话快照；运行中步骤、恢复、手动切换和任务冻结有回归覆盖。本轮为源码与隔离安装 SDK 验证，未重载运行中的插件。

2026-11-16 项目通道对话关联与切换以[通道契约](../../../docs/hikbot-platform-gateway.md#普通项目对话关联与切换2026-11-16)、[当前摘要](../current/hikbot-platform-gateway.md)及[本轮验证](../../../docs/verification/2026-11-16-hikbot-conversation-commands.md)为准：普通项目增加 `/bind`、`/switch`，仅选择当前项目原生对话；保留待办命令和主控、云端归属。本轮仅本地与隔离 SDK 验证，未重载真实插件或发送通道测试消息。

2026-11-16 Windows Codex 会话权限与审批故障以[执行契约](../../../docs/project-harness.md#执行归属)、[当前摘要](../current/project-harness.md)和[两阶段差分与回归证据](../../../docs/verification/2026-11-16-codex-windows-interactions.md)为准：用户已选完全权限，旧版未读取 DSH 原生权限是本轮修复重点；普通对话从权威会话服务显式映射线程及每回合策略，full / never 为 YOLO 等价权限，缺失服务整体只读 / never、未知值拒绝，自动任务显式受限策略优先。运行中权限变更取消旧 run 并释放旧 executor，独立 stop 截止计时不等挂起 steering；resume 保留历史而非旧权限终端。本机 DSH 0.2.2-rc.3 / Codex 0.169.0 的原版 CLI 与插件全权固定命令两路均 completed、exitCode=0、审批 0；默认只读仍 1385，不能据此要求用户修改 Windows 登录权，旧主修复建议撤回，未确认或推断用户改过策略。最终 44/44、构建通过，全量 1013 项中 976 过 / 37 败且存在新增 Store 并发失败名、因果未证；本轮只提交推送分支，未合入或安装，真实模型 API、人工 UI 审批、桌面部署与 wrapper 整进程树 P2 仍未验。第二阶段 CodeGraph bootstrap / explore 已通过，最终 canonical LF audit / export 已通过，严格引用检查无阻断，提交快照从暂存内容的 LF 副本导出；首阶段 29/29 与 998/961/37 仅保留历史。普通交互异常不再伪装成取消，固定诊断不泄露原始异常，三个 Windows CLI 测试装置入口修复继续保留。

2026-11-16 主控三路并发以[配置契约](../../../docs/controller.md#后台并发配置2026-11-16)、[当前摘要](../current/work-surface.md#主控后台并发2026-11-16)及[验证与发布记录](../../../docs/verification/2026-11-16-controller-concurrency-release.md)为准：消息整理、事项复核、推荐回复默认均为 1，范围 1–2，旧配置与待生效值同时迁移；0.3.1 已由 MR !104 合入并从 9f34aa9e 发布稳定 Release，ZIP/清单逐字节回读和标签源提交一致；本机仍为 0.3.0，未重载。

2026-11-16 CLI 原生菜单、模式旁位置与终端图标以[样式契约](../../../docs/ui-style.md)、[执行接口](../../../docs/project-harness.md)和[样式及本机验收](../../../docs/verification/2026-11-16-conversation-cli-native-menu.md)为准：保留模式组件，原生 Menu/Toast，新会话及已有会话互斥，去掉输入行控件和 CLI 前缀。977 项、安装插件契约及十七项浏览器检查通过；!96 的固定发布 09d35bb6cabe 已正常加载，实际原生入口、双向切换、运行锁、49 制品及原数据/2453 会话前缀/九份配置保留通过，旧发布与完整备份保留，未发测试消息。当前安装按[本机环境](../../../docs/environments/local-dsh.md)核对。

2026-11-16 Windows 安装识别与 GitLab 更新发布以[安装与发布契约](../../../docs/plugin-updates.md)、[当前摘要](../current/plugin-updates.md)及[本轮验证](../../../docs/verification/2026-11-16-windows-plugin-updates.md)为准。0.3.0 支持 npm/pnpm Codex 入口和 Windows junction，用户名旁新版本按钮安装经提交/摘要校验的完整发布包，重启生效；977 项、真实 CLI/driver、六 SDK、受控浏览器及候选完整包的临时安装通过。用户确认忽略固定公司 GitLab 项目的证书校验后，真实版本检查和原始文件下载通过；Windows 实机由用户后续验证，本轮未发布 GitLab 工作台 Release 或切换实际安装。

2026-11-16 对话 CLI 下拉及模型保持以[执行契约](../../../docs/project-harness.md)、[样式契约](../../../docs/ui-style.md)和[源码验收](../../../docs/verification/2026-11-16-conversation-cli.md)为准；用户随后授权立即重载，本机固定发布 04c9f986b12d 的实际下拉、新对话选模、46 制品及原数据/配置保留通过，见[本机验收](../../../docs/verification/2026-11-16-conversation-cli-deployment.md)。未向现有业务对话发测试消息。

2026-11-16 [桌面重载与 Grok 4.5 真实 API 验收](../../../docs/verification/2026-11-16-codex-grok45-deployment.md)为当前安装依据：固定发布 191a4caf5965 已正常加载、唯一插件启用运行、43 制品一致。954 项、六 SDK、原生 CLI/driver、三个组件浏览器入口通过；DSH grok/grok-4.5 Responses 路由实际两轮、三次原生命令，文件读写/skill/同线程续聊及独立原生压缩通过。原数据、2398 个日志前缀、九份配置及默认模型/同步状态保留。完整备份、旧发布和验收会话保留；真实业务投递、长期中断及跨平台未验收。

2026-11-15 Codex [两项 P2 收敛](../../../docs/verification/2026-11-15-codex-p2-closure.md)为当前实现依据：省略 isOther 和任意 schema 表单修正，原复现及相邻用法通过，943 项和真实 CLI/SDK/原生组件验证通过；普通 MCP 类型表单及完整原生 harness 保留。此前落地复查的两项剩余问题在该轮范围内关闭；后续桌面和真实 Grok 证据见上方。

2026-11-15 主控常驻运行五项补强以[运行契约](../../../docs/controller-runtime.md)、[当前上下文](../current/controller-context.md)及[补强验收](../../../docs/verification/2026-11-15-controller-runtime-hardening.md)为准：输入与回执原子保存、恢复共用交互路径并重验代次、答复阶段和稳定原生请求、无 Bot 本地记录及有界并发投递。通过合成故障注入和安装 SDK 会话日志恢复验证；后续桌面重载见上方，业务实发和长期运行仍单独验收。

2026-11-15 Codex 合入版 `f9d5d4e` 的[独立落地复查](../../../docs/verification/2026-11-15-codex-landing-audit.md)为历史检查边界：941 项、原生 CLI/SDK、压缩及界面回归通过；当时两项 P2 和不含 Codex 的旧安装链接分别由上方收敛与部署证据接续，保留原报告事实。

2026-11-15 常驻运行改进与 Codex 兼容修复以[运行契约](../../../docs/controller-runtime.md)、[执行底座](../../../docs/project-harness.md)及[该轮验收](../../../docs/verification/2026-11-15-always-on-codex-boundaries.md)为实现依据：主控输入先持久化、通知独立投递与退避、周期任务可停止；[前轮再审](../../../docs/verification/2026-11-14-codex-compatibility-recheck.md)所列 4 项 P1、6 项 P2 已逐项回测。该轮隔离结果与上方后续实际部署分别取证。

2026-11-14 项目 DSH / Codex CLI 底座以[当前契约](../../../docs/project-harness.md)、[摘要](../current/project-harness.md)和[原生嵌入验收](../../../docs/verification/2026-11-14-codex-native-embedding.md)为准：用户确认完整保留 Codex 原生能力，CLI 拥有执行/审批/压缩，DSH 只负责 UI、会话与 Responses 模型路由。原 DSH/PTC 混合执行路径退出 Codex 分支，正常回合保持原生进程和线程。原生工具目录、终端续用、skills/MCP 图片与审批、resume/fork，以及实际 DSH driver 和原生聊天组件通过隔离合成验证；后续实际桌面/Grok 路由见上方部署证据。

同日[历史原生聊天审查](../../../docs/verification/2026-11-14-codex-native-chat-compatibility.md)记录旧实现六类缺口，最终处理见本轮验收；历史报告不改写为当前能力。

2026-11-14 的记忆 MCP 核验与主动事实澄清以[记忆中心契约](../../../docs/memory-center.md)、[来源澄清契约](../../../docs/controller-progression.md#hiklink-来源澄清)及[本轮验证](../../../docs/verification/2026-11-14-controller-knowledge-clarification.md)为准。当前安装版查询桥实际读取知识指南、目录、搜索、正文和技能搜索通过；候选代码补齐后台查询、无项目事实问询及专用澄清草稿保留。新代码尚未重载或验收真实业务发信。

2026-11-14 工作台响应优化以[上下文契约](../../../docs/controller-context.md#消息证据筛选与工作台响应2026-11-14)、[当前摘要](../current/work-surface.md#工作台响应优化2026-11-14)和[本轮验收](../../../docs/verification/2026-11-14-workbench-response-performance.md)核对：真实性能采样定位消息证据筛选的重复关联扫描，入口判断与完整关联计算分开；同数据召回和搜索均已重放，模拟、SDK 与本机加载分别记录。

2026-11-14 记忆中心自动关联按[连接契约](../../../docs/memory-center.md)、[当前摘要](../current/memory-center.md)和[自动关联验收](../../../docs/verification/2026-11-14-memory-auto-association.md)核对：已登录启动、OA 登录成功及后续工作台连接触发后台关联；原生凭据恢复、过期交换、30 秒重试和退出取消均有回归。!79 合入的 38abd2e1e14a 已实际重载，895 项、构建、六 SDK、43 制品及数据/会话/配置保留通过；无需点击即自动关联当前 OA、原生新会话身份 200、设置已连接、无系统密码提示。真实安装对话仍未执行，完整备份与旧发布保留。

2026-11-13 主控安装残留清理以[记忆中心契约](../../../docs/memory-center.md)和[清理验证](../../../docs/verification/2026-11-13-memory-install-controller-cleanup.md)为准：主控只保留两个查询入口，移除安装工具、自然语言计划和输入拦截；安装须绑定项目安装对话，旧请求仅留历史。891 项、本轮隔离 SDK 和 1920×1080 模拟浏览器通过；本轮未重载插件或执行真实安装对话。

2026-11-13 记忆中心紧凑页签、技能/MCP 全宽卡片、公共详情/安装弹窗、技能管理 MCP 置顶及知识库/文件页安装入口移除，以[界面契约](../../../docs/ui-style.md#记忆中心2026-11-13)和[布局验证](../../../docs/verification/2026-11-13-memory-center-layout.md)为准；已按用户明确指令将 !68 的 faead7d1404e 正常重载至本机，880 项发布回归、五项隔离 SDK、四类真实页面、21 个制品、唯一插件及数据/模型/暂停状态保留见[生效验收](../../../docs/verification/2026-11-13-memory-center-layout-deployment.md)。

2026-11-13 记忆中心及统一平台身份连接以[当前契约](../../../docs/memory-center.md)、[能力摘要](../current/memory-center.md)和[原生页面与安装验证](../../../docs/verification/2026-11-13-memory-native-resources.md)为准：保留知识树，插件原生展示平台资源；UI 直接创建项目安装对话，个人凭据自动绑定；真实主控和安装对话验收待用户确认。!66 的 53d591ebd802 为上一版真实发布，当前运行源见上方布局生效记录。

2026-11-13 的重试补位部署历史以[部署验收](../../../docs/verification/2026-11-13-controller-retry-deployment.md)和[环境记录](../../../docs/environments/local-dsh.md)为准：!53、!54 已合入，固定 d5069a8191b1；850 项发布回归、四项 SDK、五项浏览器检查、45 项制品及原数据和配置保留通过。1375 秒自然窗口取得复核和推荐的独立补位见证；消息新增输入自动处理，但完整多会话见证和自然超时测量仍缺样本。不得将来源检查次数当请求数或真实外发成功数。

2026-11-13 首次重载后的[兼容恢复验收](../../../docs/verification/2026-11-13-controller-timeout-recovery.md)补充一项历史误冻结的实际发现：累计三次整回合超时被旧版冻结，现仅对自有超时错误恢复一次，保留累计次数及真正的证据冻结。新增两项回归，整合后完整 850 项；最终安装版本与自然观察以上方部署记录为准。

2026-11-13 的 develop 合入复核与事项收尾见[当前推进摘要](../current/controller-progression.md)、[生命周期契约](../../../docs/controller-lifecycle.md#develop-合入复核与关闭2026-11-13)、[程序验证](../../../docs/verification/2026-11-13-develop-merge-closure.md)及[本机验收](../../../docs/verification/2026-11-13-develop-merge-closure-deployment.md)。!52、!56–!58 已合入，本机固定加载 4cdc376e50ec，854 项、四项 SDK 及原数据/配置保留通过；真实模型已有关闭建议，原事项在交接时仍为 done，实际关闭由用户继续验收。

2026-11-13 到期重试、取消和排队计时的当前源码契约见[主控](../../../docs/controller.md#到期重试取消收尾与计时2026-11-13)、[消息](../../../docs/controller-message-turn.md#失败重试的到期补位2026-11-13)、[生命周期](../../../docs/controller-lifecycle.md#到期失败事件和取消2026-11-13)与[样式](../../../docs/ui-style.md#工作概览排队与计时2026-11-13)：三路失败重入及全空闲唤醒、有界取消收尾、blocked 分类和独立时钟。原基线 824 项、整合最新 develop 后 848 项、构建、四项 SDK 及五项浏览器检查的源码证据见[本地验收](../../../docs/verification/2026-11-13-controller-retry-timeouts.md)；部署状态另以环境记录为准。

2026-11-13 的[持续运行观察](../../../docs/verification/2026-11-13-controller-live-observation.md)补充 ec92e6c76505 的真实运行边界：复核两路在途、推荐实际轮换，消息仍出现单路活动和已到期候选；隔离调度复现同版本失败重试受整轮 attempted 排除影响。该观察时缺口尚未修复；原发布回归通过不能替代这一新场景。队列数与共享计时的展示口径一并记录，本轮没有部署。

2026-11-12 滚动调度已通过 !49 合入，并从 **ec92e6c76505** 正常重载本机 DSH / SDK 0.2.2-rc.2，固定版本、802 项发布回归、四项 SDK、45 项制品、唯一运行插件及全部原数据/模型配置保留以[部署验收](../../../docs/verification/2026-11-12-controller-rolling-deployment.md)为准。消息和推荐恢复两路，实际消息整理与推荐检查已接纳；自然窗口的完整三回合时间见证缺口保留，不能将其说成真实吞吐测量已通过。

2026-11-12 主控滚动补位以[消息调度](../../../docs/controller-message-turn.md#滚动补位与短状态提交2026-11-12)、[主控契约](../../../docs/controller.md#滚动并发与等待隔离2026-11-12)、[启动与发送](../../../docs/controller-progression.md#并发启动与发送2026-11-12)及[本地验收](../../../docs/verification/2026-11-12-controller-rolling-scheduling.md)为当前实现来源：消息/复核/推荐持续补位、评分及职责提炼有界并行，同步、启动和发送移出共享状态队列。802 项、构建及四项安装 SDK 通过；历史诊断仅说明旧版本，本机固定版本另按部署契约核对。

2026-11-12 网页目录、文件与独立投屏以[接口契约](../../../docs/browser-files-and-cast.md)、[界面规范](../../../docs/ui-style.md#网页目录与文件操作2026-11-12)、[投屏摘要](../current/meeting-cast.md)及[验收](../../../docs/verification/2026-11-12-browser-files-cast.md)为准：Work 目录使用当前原生工作区标题/顺序，附件由当前客户端保存；网页只下载独立 Windows EXE。后台认证、中转和缓存保留，安装路由复用原生 owner Peer 准入；Windows 实机和物理投屏由用户验证，本机未重载。

2026-11-12 主控并发利用率的定位见[调度诊断报告](../../../docs/analysis/2026-11-12-controller-scheduling-audit.md)及[历史记录](../history/20261112-controller-scheduling-audit.md)。消息整理整组等待，复核/推荐批内补位但有有限批次慢尾；同步共享状态队列、跨项目 worker 启动及项目评分另有等待。八项隔离探针、固定源码与本机只读配置已核对，775 项既有回归及构建通过。本次为诊断证据，优化建议未实施、未重载，不替代运行契约。

2026-11-12 主控非 JSON 输出修复以[结构化输出契约](../../../docs/controller.md#结构化输出与格式恢复2026-11-12)、[上下文摘要](../current/controller-context.md)和[本地验收](../../../docs/verification/2026-11-12-controller-json-output.md)为准：独立系统协议、有界语法纠正、取证循环和宿主的单一纠正归属；DSML 仍不执行为工具。已通过 MR !45 合入，并从 9d6e74e01edf 重载本机；真实后台及原 DeepSeek 路由隔离调用、原数据与配置保留通过，见[部署验收](../../../docs/verification/2026-11-12-controller-json-deployment.md)。

2026-11-12 主控三类工作独立模型及简约配置以[主控契约](../../../docs/controller.md#按工作配置模型2026-11-12)、[界面规范](../../../docs/ui-style.md#主控配置2026-11-12)、[当前摘要](../current/work-surface.md#主控分工作模型与简约配置2026-11-12)及[本地验收](../../../docs/verification/2026-11-12-controller-work-models.md)为准。旧单模型配置自动回退；新配置待当前批次完成后生效。已通过 MR !43 合入并从 1e629894329c 重载本机 DSH 0.2.2-rc.2，真实五分类、单实例及原数据保留通过，见[部署验收](../../../docs/verification/2026-11-12-controller-work-models-deployment.md)。


2026-11-12 本机旧助理入口清理以[本机环境](../../../docs/environments/local-dsh.md#发布来源)、[当前项目助理摘要](../current/project-assistant.md)和[清理验收](../../../docs/verification/2026-11-12-legacy-assistant-cleanup.md)为准：按用户授权移除当时剩余的两个原生登记，保留内部记忆目录和全部历史会话；旧会话实际从“未分组”打开。安装代码及主控保持。

2026-11-12 新建普通项目不再创建助理工作区，以[项目助理当前契约](../current/project-assistant.md)、[使用说明](../../../README.md#云端与持久数据)及[本地验收](../../../docs/verification/2026-11-12-project-assistant-workspaces.md)为准：项目记忆继续隔离保存，消息整理与 Bot 问答直接使用无工具模型；主控与旧助理会话保留。已通过 !40 合入 develop，并从 4bb5acef0559 完成本机 DSH / SDK 0.2.2-rc.2 重载，760 项发布回归、唯一插件实例、真实 Work 及原数据保留通过；到期消息归档和同时发生的宿主模型选择变化见[发布验收](../../../docs/verification/2026-11-12-project-assistant-workspaces-deployment.md)。

2026-11-12 近期对话补强与待办协助以[推荐契约](../../../docs/controller.md#近期对话补强与待办协助2026-11-12)、[当前摘要](../current/work-surface.md#近期对话补强与待办协助2026-11-12)和[本地验收](../../../docs/verification/2026-11-12-proactive-replies.md)为 current 来源：新增草稿周期复核、已回复后的人工确认补充、同会话相关待办和有界公平调度，替代旧“有效草稿及已回复来源永不再查”规则。已以 develop 的 2c508b4e562b 完成本机重载、唯一组件运行、原数据保留与实际推荐队列接续，见[部署验收](../../../docs/verification/2026-11-12-proactive-replies-deployment.md)；真实增量建议语义未验收。

2026-11-12 合并请求名称和交付阶段以[推进契约](../../../docs/controller-progression.md#交付名称与审查阶段2026-11-12)、[样式契约](../../../docs/ui-style.md#合并请求的名称与阶段2026-11-12)及[本地验收](../../../docs/verification/2026-11-12-mr-review-stages.md)为准：GitLab MR / GitHub PR，卡片和详情共用待审查、合入及实际版本验证阶段；真实宿主未重载。

2026-11-12 历史读取、归档和 Work 加载优化以[上下文契约](../../../docs/controller-context.md#历史读取与工作台加载2026-11-12)、[加载规范](../../../docs/ui-style.md#加载与恢复2026-11-12)、[当前摘要](../current/controller-context.md#历史读取与工作台加载2026-11-12)、[本地验收](../../../docs/verification/2026-11-12-history-loading.md)和[发布验收](../../../docs/verification/2026-11-12-history-loading-deployment.md)为准。已合入 !33 并从 develop 的 a24e51bc6046 加载本机 DSH / SDK 0.2.2-rc.2；742 项合并版测试、45 个运行制品及原数据和 1692 份会话日志前缀保留通过，实际历史读取与更早记录正常，HikBot 在线。原生归档按安全门禁逐批执行，未清除原始历史；首次重建和完整归档追平不作为已完成项。

2026-11-11 待办状态数量及项目页签简化以[样式契约](../../../docs/ui-style.md#待办状态数量与项目页签2026-11-11)、[当前能力](../current/work-surface.md#待办状态数量与项目页签2026-11-11)及[本地验收](../../../docs/verification/2026-11-11-todo-toolbar.md)为准：待处理、执行中按当前项目范围显示数量，删除时间筛选前置标签及项目页签旁重复名称；真实环境未重载。

2026-11-11 Work 聚焦与选中以[样式契约](../../../docs/ui-style.md#聚焦与选中2026-11-11)、[当前能力](../current/work-surface.md#中性聚焦2026-11-11)及[本地验收](../../../docs/verification/2026-11-11-neutral-focus.md)为准：移除蓝色聚焦外框、宿主 Work 聚焦阴影和消息定位蓝边，保留轻微中性键盘提示；运行环境未重载。

跨私聊协作、保留归并来源及原会话答复以[消息入口契约](../../../docs/controller-message-turn.md#跨私聊协调归入原需求)及[协调验收](../../../docs/verification/2026-11-11-cross-chat-coordination.md)为准。

事项完整结论、独立证据复核及历史更正以[生命周期契约](../../../docs/controller-lifecycle.md#当前复核结论与更正历史2026-11-11)及[历史事项验收](../../../docs/verification/2026-11-11-controller-history-recovery.md)为准。

2026-11-11，历史 JSON 技术失败自动接续及远端提交正文读取以[当前生命周期规则](../../../docs/controller-lifecycle.md#格式失败自动恢复2026-11-11)、[接续验收](../../../docs/verification/2026-11-11-controller-history-recovery.md)为准；格式失败与业务取证缺口分别调度，附带答复拒绝不撤回有效复核，空位检查已恢复优先事项；同版本恢复时重新执行读取计划，具体本机发布和实际语义结果以环境契约及验收为准。

2026-11-11 主控运行审查的五项修复以[消息回合](../../../docs/controller-message-turn.md)、[生命周期](../../../docs/controller-lifecycle.md)和[本地及发布验收](../../../docs/verification/2026-11-11-controller-audit-recovery.md)为准。

2026-11-10 HikBot 本人确认合入遵循[主控通道确认规则](../../../docs/hikbot-platform-gateway.md#在-hikbot-确认合入)。实发故障、原事项接续及隔离回放见[验收记录](../../../docs/verification/2026-11-10-hikbot-merge-receipt.md)。


2026-11-10 推荐数量和群新待办覆盖诊断以[验收](../../../docs/verification/2026-11-10-reply-coverage.md)、[推荐契约](../../../docs/controller.md#未回复消息独立复核2026-11-10)及[消息调度](../../../docs/controller-message-turn.md)为准。群最新提及、完整风格引用、项目补读和跨批次会话轮转在本地验证，具体发布状态按本机环境核对。

2026-11-10 主控证据复核及群连续图片取证已合入 develop，选定 df183deeef62 完成真实 DSH 重载。当前运行、配置及数据保留以[部署验收](../../../docs/verification/2026-11-10-controller-evidence-deployment.md)和[本机环境](../../../docs/environments/local-dsh.md)为准。群推荐规则以[主控契约](../../../docs/controller.md#未回复消息独立复核2026-11-10)、[图片摘要](../current/controller-images.md)及[本地验收](../../../docs/verification/2026-11-10-group-reply-images.md)为准，真实业务语义仍需按具体回合验证。

2026-11-10 主控三条路径的复核以[消息取证](../../../docs/controller-message-turn.md)、[事项复核](../../../docs/controller-lifecycle.md)、[推荐回复](../../../docs/controller.md#未回复消息独立复核2026-11-10)及[验收记录](../../../docs/verification/2026-11-10-controller-evidence-review.md)为准。历史关联补读、归档失败恢复、窗口完整性与采用时重验通过本地验证，发布状态见上方最新记录。

2026-11-10 紧凑消息界面以[当前样式契约](../../../docs/ui-style.md#消息展示与单行分类2026-11-09)、[Work 当前能力](../current/work-surface.md#紧凑消息界面2026-11-10)、[本地验收](../../../docs/verification/2026-11-10-message-compact.md)及[真实重载与保留验收](../../../docs/verification/2026-11-10-message-compact-deployment.md)为 current 来源：未关联会话不占项目说明行，@ 筛选改为图标，气泡与列表收紧；移除独立推荐栏和采用按钮，采用提示紧随建议正文。553 项回归、四项安装 SDK 与 45 个文件摘要通过；本机已加载 develop 的 18ea163dc401，真实页面及 Tab 采用/清空恢复通过，现有配置与业务数据保留。一条到期消息已按既有规则完整归档；主控模型输出校验告警不作为本次界面验收通过项。

2026-11-10 本地主控小时复盘以[审计报告](../../../docs/analysis/2026-11-10-controller-hour-review.md)、[可靠性契约](../../../docs/controller.md#运行可靠性与证据强度2026-11-10)、[本机环境](../../../docs/environments/local-dsh.md)和[验收](../../../docs/verification/2026-11-10-controller-hour-review.md)为准：当前安装 DSH 为0.2.2-rc.1；已修复独立回复宿主绑定、原生模型接口和失败复核覆盖旧摘要，增加有界格式纠正及证据强度指令。修复现已合入develop的4122430ccaec并完成[真实重载与原澄清事项接续](../../../docs/verification/2026-11-10-controller-reliability-develop.md)：539项合并回归及四项安装SDK检查通过，原生插件唯一组件运行，原数据保留；指定事项进入真实只读调查。业务完成及全部语义质量仍未验收，未手动向联系人发验收消息。

2026-11-10 合入对话的分支调整与同项目并行以[当前契约](../../../docs/controller-progression.md#人工确认合入与合入后验证)、[本地验收](../../../docs/verification/2026-11-10-native-merge-parallel.md)及[本机生效验收](../../../docs/verification/2026-11-10-native-merge-activation.md)为 current 来源：用户授权本事项必要的分支更新、冲突解决、生成文件重建及提交推送；不同事项并行，原事项去重及实际合入后验证保留。已重载 develop 的 df7fa4d，原两项真实 MR 合入提交分别为 82908f4、ecd11e7；两个实际版本均通过独立前后端检查，原事项均为 done，真实卡片“合入验证通过”。

2026-11-10 最新事项推荐回复以[当前契约](../../../docs/controller.md#未回复消息独立复核2026-11-10)、[Work摘要](../current/work-surface.md#未回复来源复核与即时草稿2026-11-10)和[最新验收](../../../docs/verification/2026-11-10-latest-reply-recommendations.md)为current来源：近七天、每会话只推荐最新事项，证据不足不展示；移除历史草稿选择及二次润色；并发数默认3、可设1–10，助理像素悬浮卡展示真实回复处理信息。此前广泛补扫历史来源与失败保留未核实推荐的约定已被替代。已以develop的5f059bc完成[本机重载和真实界面/数据保留验收](../../../docs/verification/2026-11-10-latest-reply-develop.md)；未手动发验收消息或派发worker，真实模型语义质量未验收。

2026-11-10 事项执行中分类以[当前定义](../../../docs/controller.md#执行中事项2026-11-10)、[Work 当前能力](../current/work-surface.md#执行中事项与合入阶段2026-11-10)、[本地验收](../../../docs/verification/2026-11-10-todo-execution-status.md)和[本机生效](../../../docs/verification/2026-11-10-native-merge-activation.md)为 current 来源：合入确认后的排队、原生对话及合入后验证进入执行中，筛选与概览计数一致；内部 tracking 阶段不变，真实 DSH 已加载 df7fa4d 并同屏核实两个原事项“合入执行中”。

2026-11-10 人工确认合入以[当前契约](../../../docs/controller-progression.md#人工确认合入与合入后验证)和[本地验收](../../../docs/verification/2026-11-10-native-merge-conversation.md)为准：在 DSH 已打开的目标项目创建原生合入对话，确认时展示当前 PR/MR 改动说明；移除直接合入 API 写路径，保留合入后独立验证。已合入 develop 的 3859654 并在本机正常重启生效；492 项回归、安装 SDK、原生插件启用、新确认窗口及原数据保留通过，真实业务 MR 未合入。

2026-11-09 反馈事项的回应、待发送建议和分阶段通知以[主控契约](../../../docs/controller.md#反馈事项的回应与待发送建议2026-11-09)、[当前推进摘要](../current/controller-progression.md)及[本地验收](../../../docs/verification/2026-11-09-feedback-replies.md)为 current 来源。保持原归类与执行范围，事实复核和发送方式分开；修复已合入 develop 的 1baac28a6036 并在本机正常重启生效，488 项本地测试、安装 SDK、原生插件启用、资源摘要及原数据保留均通过；未手动重放真实消息或向真实联系人发信。

2026-11-09 消息增量展示与阅读位置以[界面契约](../../../docs/ui-style.md#消息展示与单行分类2026-11-09)、[Work 当前能力](../current/work-surface.md#消息展示分类与像素动静2026-11-09)和[滚动验收](../../../docs/verification/2026-11-09-message-scroll.md)为 current 来源：后台只追加新消息，不替换已加载历史或强制滚动；桌面、窄窗口、延迟响应、主动发送及现有消息流程本地验证通过。该功能已随 1baac28a6036 在本机重载，实际来源见上方反馈回复验收。

2026-11-09 本机 DSH 曾加载 develop 的 2d0afc3，[重载验收](../../../docs/verification/2026-11-09-owner-attention.md#本机重载与实际生效)确认消息悬停及本人分流实际生效。该部署事实更新下文较早的“未重载”边界；真实模型措辞、对外实发等未验收项仍保留原边界。

2026-11-09 主控关注提醒措辞和待办默认入口以[网关契约](../../../docs/hikbot-platform-gateway.md)、[待办契约](../../../docs/controller.md#待办默认页与本人决策2026-11-09)及[本地验收](../../../docs/verification/2026-11-09-notice-todo-default.md)为 current 来源：2026-11-10 提醒更新为事项标题、对接用户、需求、卡点、编号推荐方案和需本人确认的问题，见[本地验收](../../../docs/verification/2026-11-10-hikbot-attention-layout.md)；进入 Work 优先打开需我处理，无此类事项回退待处理。真实宿主未重载，HikBot 实发及真实模型措辞尚未验收。

2026-11-09 对话内回复草稿、待回复筛选、实际发送状态及画像衔接以[回复契约](../../../docs/controller.md)、[Work 当前能力](../current/work-surface.md)和[本地验收与真实画像只读核对](../../../docs/verification/2026-11-09-reply-suggestions.md)为 current 来源。原实现本地 448 项测试通过；合入 bba0a4d 后 470 项测试、安装 SDK、浏览器及真实 DSH 重载通过。真实筛选入口生效，原数据保留；实际业务发送、真实模型润色及新样本学习效果未联调。

本映射适用于 amr-test-work 0.2.0。源码和测试是当前实现证据，文档描述与源码不一致时明确报告差异。

| 范围 | 来源 | 状态与边界 |
|---|---|---|
| 功能、安装、现有限制 | [README](../../../README.md)、[本机部署契约](../../../docs/environments/local-dsh.md)、[插件列表验收](../../../docs/verification/2026-11-04-plugin-list.md) | current；插件 bundle 安装与原生列表已验证，真实联调边界按其中说明 |
| HikLink 登录与发布认证组件 | [独立认证契约](../../../docs/hiklink-auth.md)、[当前恢复能力](../current/hiklink-auth.md)、[本轮验证](../../../docs/verification/2026-11-13-dsh-owned-oa-autologin.md) | current 源码使用 DSH 原生 grant 及官方加密协议；存储选择、迁移和实际安装以最终原生验收及环境契约核对 |
| 初始设计 | [设计说明](../../../docs/design.md) | reference；实现以当前源码为准 |
| 项目、待办和原生主控 | [Workbench](../../../src/workbench.ts)、[HTTP 路由](../../../src/http.ts) | current；消息只占位 |
| 项目助理归属与界面 | [当前摘要](../current/project-assistant.md)、[原生项目与菜单验证](../../../docs/verification/2026-11-03-project-native-navigation.md)、[侧栏初始化验证](../../../docs/verification/2026-11-03-sidebar-initialization.md)、[本机设置与页签验收](../../../docs/verification/2026-11-05-project-preferences-desktop.md)、[设置、思考等级与断连验证](../../../docs/verification/2026-11-05-project-preferences.md)、[菜单与主控图标验证](../../../docs/verification/2026-11-04-sidebar-icons.md) | current；状态格式 v2，项目下普通会话、待办优先、悬停统计、原生更多菜单；侧栏缓存修复经两次真实 DSH 重启及模式往返验证；图标更新经本机 SDK 导出核对和本地浏览器验证，未重载真实宿主 |
| 主控、工作记忆与派发 | [主控契约](../../../docs/controller.md)、[一周窗口验证](../../../docs/verification/2026-11-04-weekly-mention-window.md)、[本机重载](../../../docs/verification/2026-11-04-dsh-reload.md)、[两周提及入口验证](../../../docs/verification/2026-11-03-personal-mention-intake.md)、[广播准入纠正](../../../docs/verification/2026-11-03-broadcast-intake.md)、[词汇表](../../../GLOSSARY.md)、[验证记录](../../../docs/verification/2026-11-03-controller.md)、[原生整合验证](../../../docs/verification/2026-11-03-native-controller.md)、[超时调度验证](../../../docs/verification/2026-11-03-controller-reliability.md) | current；本地回归与真实原生对话/历史整理已验证，worker 与对外发信未联调 |
| 高匹配度推进与项目记忆 | [人工合入调查、取证恢复与通知回执](../../../docs/verification/2026-11-08-controller-continuity.md)、[自主接续与跨环境通知](../../../docs/verification/2026-11-06-controller-autonomy.md)、[主控复盘](../../../docs/analysis/2026-11-06-controller-autonomy.md)、[主动答复本机真实发送](../../../docs/verification/2026-11-06-proactive-replies-deployment.md)、[修复进展主动答复](../../../docs/verification/2026-11-06-proactive-fix-replies.md)、[本机澄清入口与紧凑按钮](../../../docs/verification/2026-11-06-local-clarification-buttons.md)、 [失败事项澄清与接续](../../../docs/verification/2026-11-06-review-clarification.md)、[人工确认合入与实际版本验证](../../../docs/verification/2026-11-05-merge-confirmation.md)、[评估接续、MR 与部署跟踪](../../../docs/verification/2026-11-05-approved-assessment-mr.md)、[提交、部署记录与补充回答跟踪](../../../docs/verification/2026-11-05-project-evidence.md)、[新增项目职责与积压复评](../../../docs/verification/2026-11-05-project-intake.md)、[积压优先复核与真实关闭](../../../docs/verification/2026-11-05-closure-priority.md)、[图片请求拒绝与运行状态修复](../../../docs/verification/2026-11-05-prompt-admission.md)、[关闭与重开验收](../../../docs/verification/2026-11-05-controller-closure.md)、 [持续推进本机升级](../../../docs/verification/2026-11-05-controller-autonomy-deployment.md)、 [持续推进与 PR 验收](../../../docs/verification/2026-11-05-controller-autonomy.md)、 [生命周期契约](../../../docs/controller-lifecycle.md)、[生命周期验收](../../../docs/verification/2026-11-04-controller-lifecycle.md)、[契约](../../../docs/controller-progression.md)、[初期验证](../../../docs/verification/2026-11-04-auto-progression.md)、[来源澄清与交办验证](../../../docs/verification/2026-11-04-source-clarification.md)、[当前摘要](../current/controller-progression.md)、[本机部署验收](../../../docs/verification/2026-11-04-followup-deployment.md) | current；本地合成执行、项目资料生命周期与浏览器验证；本机隔离项目真实只读 worker、批量交办与暂停通过，本机一次原私聊生命周期主动答复已实发并回读；真实业务修改仍未联调 |
| 主控上下文、记忆与分段 | [上下文契约](../../../docs/controller-context.md)、[连续历史与本机部署验收](../../../docs/verification/2026-11-05-controller-history.md)、[消息回合契约](../../../docs/controller-message-turn.md)、[消息回合验收](../../../docs/verification/2026-11-04-controller-message-turn.md)、[当前摘要](../current/controller-context.md)、[本地验证](../../../docs/verification/2026-11-03-controller-context.md)、[token 自适应验证](../../../docs/verification/2026-11-04-token-context.md)、[模型输出继承验证](../../../docs/verification/2026-11-04-controller-model-output.md)、[批次交接验证](../../../docs/verification/2026-11-04-controller-batch-handoff.md) | current；[本机真实部署验收](../../../docs/verification/2026-11-03-controller-context-deployment.md)，含真实压缩、轮换、记忆及重启验证；模型输出继承仅完成本地及安装 SDK 合成验证；消息回合已装载本机，旧对话归档切换与数据保留已核实；新事件生命周期按本次验收记录区分本地回归和真实语义结果 |
| 主控消息读图 | [当前摘要](../current/controller-images.md)、[验证记录](../../../docs/verification/2026-11-03-controller-images.md)、[本机生效](../../../docs/verification/2026-11-03-controller-images-activation.md) | current；本地回归、浏览器、SDK 契约通过；宿主原生图片库路径已修复，真实 DSH 后台 5 张图片读图成功，完整积压及逐图准确率未验收 |
| 图片消息发送 | [当前摘要](../current/work-surface.md)、[图片协议验证](../../../docs/verification/2026-11-03-image-message-send.md)、[队列验证](../../../docs/verification/2026-11-05-message-send-queue.md) | current；截图按添加顺序逐个确认成功后再发文字，多附件追加与失败停止；本地协议和浏览器验证，真实发信未联调 |
| HikBot 集中网关与完整主控对话 | [当前摘要](../current/hikbot-platform-gateway.md)、[契约](../../../docs/hikbot-platform-gateway.md)、[关注提醒本机部署](../../../docs/verification/2026-11-09-hikbot-attention-deployment.md) | current；关注提醒已合入 develop 并部署本机，原生插件启用、通道在线；真实业务轮次与客户端格式仍待单独验收 |
| 投屏下载 | [投屏](../../../docs/browser-files-and-cast.md) | historical；2026-11-21 会议室投屏已移除，见[退役记录](../history/20261121-retire-meeting-cast.md) |
| GitHub、标签、领域文档 | [任务](../../../docs/agents/issue-tracker.md)、[标签](../../../docs/agents/triage-labels.md)、[领域](../../../docs/agents/domain.md) | accepted；用户已确认 |
| Work 卡片、待办与统计 | [当前摘要](../current/work-surface.md)、[验证记录](../../../docs/verification/2026-11-03-work-surface.md)、[消息与新增提醒验证](../../../docs/verification/2026-11-03-message-todo-project.md)、[群屏蔽与批量待办验证](../../../docs/verification/2026-11-03-group-block-batch-todos.md) | current；本地界面回归及真实 DSH 重启后的批量入口已验收，真实群屏蔽及任务派发写操作未执行 |
| 插件控件样式与宿主主题 | [待办本机生效](../../../docs/verification/2026-11-09-todo-dsh-deployment.md)、[样式规范](../../../docs/ui-style.md)、[当前摘要](../current/work-surface.md)、[样式验证](../../../docs/verification/2026-11-04-ui-style.md)、[消息控件与顶部尺寸验证](../../../docs/verification/2026-11-04-message-controls.md) | current；以本机 DSH 0.2.1-rc.5 原生 CSS 核对控件，隔离浏览器验证；待办优化已在本机 DSH 重启生效，顶部切换保持 32px |
| 网页独立投屏与桌面投屏 | [历史能力](../current/meeting-cast.md)、[契约](../../../docs/browser-files-and-cast.md)、[本轮验收](../../../docs/verification/2026-11-12-browser-files-cast.md) | historical；2026-11-21 会议室投屏已移除，见[退役记录](../history/20261121-retire-meeting-cast.md) |
| 工具使用 | [CodeGraph](../../README.md) | current |
| 服务验证 | [0.2.0 记录](../../../docs/verification/2026-11-02-v2.md) | evidence；按报告区分真实与模拟 |

工作台开发从[项目入口](../../../AGENTS.md)选择 DSH、助理和控制器契约。

主控表达习惯的新增契约见[上下文学习](../../../docs/controller-context.md#表达习惯持续学习)及[验证记录](../../../docs/verification/2026-11-04-communication-style.md)：源码已支持历史样本增量学习与澄清措辞应用，本地合成验证；真实 DSH 部署和语义验收未执行。


2026-11-08 消息与主控界面更新以[消息体验验收](../../../docs/verification/2026-11-08-message-experience.md)、[Work 当前能力](../current/work-surface.md#消息复制运行配置与像素状态2026-11-08)、[运行配置契约](../../../docs/controller.md#运行时修改配置与进展展示2026-11-08)和[界面规范](../../../docs/ui-style.md#像素状态与-mac-顶部布局2026-11-08)为 current 来源：消息复制、下次任务配置生效、像素悬停进展、统一待处理统计和导航、Mac 标题分行已通过本地验证；真实宿主未重载。

2026-11-09 已关闭事项原因显示以[Work 当前能力](../current/work-surface.md)和[本机部署验收](../../../docs/verification/2026-11-09-closure-reason-deployment.md)为 current 来源：develop 的 `778de9110dcb` 已部署本机，原生插件启用，13 条已关闭事项均显示原因；真实业务执行未包含在本次验收。

2026-11-09 主控并行复核与本人待办以[生命周期契约](../../../docs/controller-lifecycle.md#并行复核和本人待办)和[本地验收](../../../docs/verification/2026-11-09-parallel-review.md)为 current 来源。按来源隔离取证，按序提交及交接；工作台展示本人动作，开放 MR 的提醒绑定具体提交。真实运行版本按本机部署契约另核。


2026-11-09 处理中对话数量及摘要以[主控进展契约](../../../docs/controller.md#运行时修改配置与进展展示2026-11-08)、[界面规范](../../../docs/ui-style.md#处理中对话概览2026-11-09)和[本地验收](../../../docs/verification/2026-11-09-message-activity.md)为 current 来源：全部有效活动和会话去重已通过本地回归与浏览器验证，真实 DSH 已在 2d0afc3 重载生效，活动数组、两路对话与数据保留核对通过，见[真实重载](../../../docs/verification/2026-11-09-owner-attention.md#本机重载与实际生效)。

2026-11-09 消息展示、单行分类与像素动静以[界面规范](../../../docs/ui-style.md#消息展示与单行分类2026-11-09)、[Work 当前能力](../current/work-surface.md#消息展示分类与像素动静2026-11-09)和[本地验收](../../../docs/verification/2026-11-09-message-presentation.md)为 current 来源：日期分隔、长消息排版、会话列表与输入区、高精度像素角色和只在真实活动时播放动画均通过本地浏览器验证；真实宿主未重载。


2026-11-09 本人动作分流以[当前契约](../../../docs/controller.md#待办默认页与本人决策2026-11-09)、[界面规范](../../../docs/ui-style.md#本人动作与待处理分流2026-11-09)和[验收](../../../docs/verification/2026-11-09-owner-attention.md)为 current 来源：明确复核本人动作与开放 MR 审查是统一入口依据，旧缺信息、缺项目和失败状态不自动推给本人；替代此前宽泛的待办状态筛选。


2026-11-10 主控上下文聚焦以[上下文契约](../../../docs/controller-context.md#当前事项与按需正文2026-11-10)、[消息取证](../../../docs/controller-message-turn.md)、[当前摘要](../current/controller-context.md#当前事项优先与资料目录2026-11-10)和[本地验收](../../../docs/verification/2026-11-10-context-focus.md)为 current 来源：最新澄清优先，必需关联事项完整保留，其他长资料按目录显式读取；部署冲突和状态校验保留。553 项本地回归与安装 SDK 通过；已合入 develop 的 1fa6c179831e 并完成[真实重载及原数据保留](../../../docs/verification/2026-11-10-context-focus-deployment.md)，真实模型按需阅读效果待验收。

2026-11-10 群覆盖修复此前的运行源为 develop 的 c12929ecdca8，真实重载、组件摘要、数据保留与原群入口产出以[发布验收](../../../docs/verification/2026-11-10-reply-coverage-deployment.md)为 evidence；实现契约仍为[消息回合](../../../docs/controller-message-turn.md)及[推荐复核](../../../docs/controller.md#未回复消息独立复核2026-11-10)。

2026-11-10 此前本机运行源为 develop 的 9519dfd9c68a，消息格式重试、启动复核并发及后续定稿的验证见[业务验收](../../../docs/verification/2026-11-10-finalized-followup.md)与[部署契约](../../../docs/environments/local-dsh.md)。

2026-11-10 实现对话在原业务项目下创建，缺验收正文的已结束执行可复用任务副本接续。见[推进契约](../../../docs/controller-progression.md#独立代码工作副本与-pr)与[本地验收](../../../docs/verification/2026-11-10-delivery-recovery.md)。当前本机 DSH 已加载 develop 的 e1335c9d7791，原卡已关联开放业务 MR 并待确认合入，见[发布验收](../../../docs/verification/2026-11-10-delivery-recovery.md#真实交付与-dsh-重载)。

HikLink 引用消息以[上下文契约](../../../docs/controller-context.md)、[消息样式](../../../docs/ui-style.md)及[引用消息验收](../../../docs/verification/2026-11-11-hiklink-quotes.md)为准，运行环境生效另行验收。

2026-11-13 此前发布加载 `3e6862c40790`，来源、893 项检查、单次授权与完整后台续登上游限制以[本机更新](../../../docs/verification/2026-11-13-hiklink-upgrade-deployment.md)和[当前认证能力](../current/hiklink-auth.md)为准。Mac 持续授权针对稳定程序与现有条目，不能把一次“始终允许”解释为跨官方重建记录仍有效。

2026-11-13 本机当前加载 !75 的 `33394c092251`，DSH 专属密码及直接认证以[当前契约](../../../docs/hiklink-auth.md)和[发布验收](../../../docs/verification/2026-11-13-dsh-owned-oa-autologin.md)为准；真实首次保存与完整续登待用户完成新 OA 表单后补验。

2026-11-13 原生凭据、设置去重及侧栏图标以[最终验收](../../../docs/verification/2026-11-13-dsh-native-credentials-settings.md)和[界面规范](../../../docs/ui-style.md#账号连接与侧栏图标2026-11-13)为准。原系统条目阶段的三次真实续登已通过，最终原生迁移另行核对。

2026-11-13 本机最终加载 `eb0b32cb531c`；原生三项迁移、旧系统项清理、重启续登、设置去重与全部图标已实际通过，见[最终发布关闭](../../../docs/verification/2026-11-13-dsh-native-credentials-settings.md#最终加载与关闭)。

2026-11-16 推荐生成的固定输入限额、复核图片能力及本机低产出以[当前限制](../current/work-surface.md#推荐生成限制核对2026-11-16)和[诊断证据](../../../docs/analysis/2026-11-16-reply-generation-diagnosis.md)为准。实际加载 09d35bb6cabe，仍有两路活动及当天新推荐；本轮仅检查与隔离回放，无运行修复，超时的服务侧原因尚未确认。

2026-11-16 用户随后要求输入遵循 DSH 原生配置，源码已移除推荐 16000 上限、共享 70% 折扣、2048 预留和未配置输出时的 8192 代填；当前实现以[上下文契约](../../../docs/controller-context.md#共享上下文与预算)、[推荐契约](../../../docs/controller.md#按工作配置模型2026-11-12)和[原生预算验收](../../../docs/verification/2026-11-16-native-input-budget.md)为准。前述诊断限额仅适用于修复前运行版；本机实际生效单独核对。

2026-11-16 输入修复的实际运行源已为 4e710351481d，用户授权重载、唯一实例、49 制品、979 项、六 SDK、原数据/九份配置保留、完整备份与零删除清理见[本机实际加载](../../../docs/verification/2026-11-16-native-input-budget.md#本机实际加载)及[环境契约](../../../docs/environments/local-dsh.md)。模型推荐语义、图片能力和长期延迟不作通过结论。

2026-11-16 零推荐追查确认旧实现会用不足 0.9 的复核结论删除仍有效草稿，并非重载时清空数据。当前处理以[推荐契约](../../../docs/controller.md#近期对话补强与待办协助2026-11-12)、[当前摘要](../current/work-surface.md#推荐复核保留2026-11-16)和[复核保留验收](../../../docs/verification/2026-11-16-reply-recheck-preservation.md)为准：不足结论保留有效旧稿，确定无需回复撤稿，新证据仍立即失效。

2026-11-16 复核保留修复当前实际运行源为 b1196633f425，985 项、六 SDK、49 制品、唯一原生实例、原数据与配置保留和完整备份见[实际加载及恢复校验](../../../docs/verification/2026-11-16-reply-recheck-preservation.md#实际加载及恢复校验)。最终未恢复两条后来已不符合条件的旧稿；当前零计数与此前低评分误删分别记录，清理零删除，锁释放。

2026-11-16 推荐覆盖的语义结论以[服务端消息审计](../../../docs/analysis/2026-11-16-reply-coverage-audit.md)及[当前已知边界](../current/work-surface.md#推荐覆盖语义审计2026-11-16)为准：26 个私聊、7 个明确个人提及群逐项核对，发现四个会话仍值得生成建议；整会话澄清互斥、最近话题覆盖和模型漏读分别取证。本轮仅记录问题，没有修复覆盖逻辑或发送业务消息。

2026-11-19，Codex 模型 503 等待、停止与按宿主安装 CLI 以[执行契约](../../../docs/project-harness.md)和[开发验证](../history/20261119-codex-503-and-install.md)核对。

2026-11-19，模型等待的调度依据[主控推进](../../../docs/controller-progression.md)，请求恢复、CLI 修复与本机验证依据[开发记录](../history/20261119-model-wait-recovery.md)。

2026-11-19，0.3.11 的更新器安装状态与发布准备见[更新契约](../../../docs/plugin-updates.md)和[准备记录](../history/20261119-workbench-0311-preparation.md)。

2026-11-19，工作台 0.3.11 发布、本机加载、数据保留与重启影响依据[发布验收](../../../docs/verification/2026-11-19-workbench-0311-release.md)。

2026-11-20，HikLink 中文消息分块解码与旧预览修复见[消息文字](../current/work-surface.md#hiklink-消息文字2026-11-20)及[回读验证](../history/20261120-hiklink-message-utf8.md)。

主控配置的状态布局和记忆阅读入口见[当前交接契约](../../../docs/controller-handoff.md#在-work-查阅记忆)与[子菜单与页内阅读验收](../history/20261120-controller-cloud-settings.md)。

跨终端仓库匹配、旧快照迁移与人工关联依据[交接契约](../../../docs/controller-handoff.md#本地项目如何跨终端匹配)和[双终端验收](../history/20261120-controller-repo-identity.md)。

2026-12-06，Codex 回环传输层双栈 DNS 超时修复及 Codex CLI 0.171.0 前后端对齐以[执行契约](../../../docs/project-harness.md)、[上游连接池](../../../src/codex-upstream-fetch.ts)、[RPC 报告命令](../../../src/codex-rpc-reports.ts)与[开发记录](../history/20261206-codex-relay-dns-and-0171-alignment.md)为准。

2026-12-06，项目 `codegraph` MCP 免联网本地启动器、首轮 `required = true` 等待与活动守护进程锁兼容以[启动脚本](../../../scripts/codegraph/start-codegraph.mjs)、[初始化脚本](../../../scripts/codegraph/bootstrap.mjs)、[CodeGraph 说明](../../../codegraph/README.md)和[开发记录](../history/20261206-codegraph-mcp-local-launcher.md)为准。
