---
status: current
updated: 2026-12-15
---
# 从一条参考到手机上的第一关

DSH 的 **Work** 默认进入**游戏工坊**。工作台还提供**游戏中心**、**开发待办**与**发行与运营**。主控配置、执行记录和设置在次级菜单。可以先试内置样例，保存资料或构建时再关联自己的游戏目录。不要把插件仓库当作游戏项目。

工坊分为「立项与灵感」「制作与打磨」「预览与发布」。可用 `?view=studio&project=<项目 ID>&tab=craft&game=<工程相对路径>` 定位游戏，`tab` 支持 `design`、`craft`、`publish`，旧 `?view=messages`、`?view=research`、`?view=publish` 入口继续可用。选中工程后可跳转至对应待办或[发行与运营](game-center.md#发行与运营)。

**交给 Codex 前先核对任务。** 从工坊或发行页打开任务，核对游戏名、工程路径、目标和验收条件。可以修改后复制，或确认加入开发待办。待办默认暂停自动推进，项目内不同工程可以使用相同的任务标题。在 DSH 嵌入页面还可选择「打开 Codex 草稿」，核实目标工程与内容后手动发送。切换游戏后请重新生成对应任务。

## 1. 把参考变成可验证的工作

例如，想判断「缩短失败后的重开路径，是否比加新道具更值得做」：

1. 在项目中收录一个**案例**，填来源 URL，以及你亲自观察到的重开交互。收录**素材**时记作者、授权状态和引用位置；来源是**新闻**时注明日期、是否已核实。只填链接不代表主控已经打开链接。正文是本人的笔记，不需要粘贴整篇文章或密钥。
2. 勾选相关来源，请主控分析。工作台用已配置的推理模型处理所选内容，返回带来源的候选任务，不会建项或派发。没有可用模型时仍可保存资料。不同项目不会混合分析。
3. 核对建议中「具体改什么、用什么结果判断值不值得继续」，只确认准备做的几项。可在同一个项目的原生待办继续推进。例如：**测试结算页单击重开**，验收是 iOS 和 Android 各连续重开五局，计分清零、输入响应、不开第二个渲染循环。尚未确定版权、AppID 或商业化条件的建议先留在分析区。

**资料库容量与模型**：每项目最多 100 条来源、20 条分析；此工作台实例合计最多 1,000 条来源、200 条分析。单次选 1–8 个来源、最多 6 条建议；每项目同时最多一次分析，总并发最多三次。调用本地主控配置的「事项回顾模型」；如果提供商是远程服务，所选摘录和引用字段会发送给该提供商。原文链接不会被抓取，素材路径不会被打开。删除仍被分析引用的来源，须先删除相关分析，已经确认的待办保留自己的来源摘要。

## 2. 选择制作路径与工作台全流程

| 场景 | 使用哪一种 | 下一步 |
| --- | --- | --- |
| 想立刻检验一个触控循环 | 原生模板《星港引航》 | 下载并解压，微信开发者工具以「小游戏」导入解压根目录。无需 npm 和外部素材。接 8 枚获胜、漏 3 枚失败，结算后可再来一局。 |
| 想在同一份工程上做 Web 和微信版 | 《星屑收集》2D 样例或《方块旅途》3D 样例 | 可在工具页先试玩再下载双端样例。打开 `dist/index.html` 本地试玩；微信工具导入 `wx-minigame/`。根目录是可编辑的制作工程，不是微信导入目录。 |
| 在工作台或 DSH 会话直接建游、生图、分享与发布 | 工作区双端制作与一键发布 | 在「游戏工坊」页统一完成立项需求确认（`.studio/design.json`）、一键构建与微信视口体检、上架品质 6 维评分（`quality`）及微信包一键导出预检，在 DSH 原生会话与 Codex 会话（经内置 `amr_game_workbench` MCP 服务自动挂载）中均可直接调用全部 18 项 `game_studio_*` 工具（含 `game_studio_save_design`、`game_studio_audit` 与微信真机扫码预览 `game_studio_preview_wechat`）及 4 项 `game_center_*` 工具，并支持将品质阻塞项一键转入项目「开发待办」。Agent 游戏设计品味与多轮打磨门禁见[游戏工坊技能](../.agents/skills/game-studio/SKILL.md)。本地引擎基于[引擎操作手册](../studio-engine/README.md)。 |

在 `cli.mjs` 所在目录也可脱离界面手动运行（Node 22.16+）：

```text
node cli.mjs create ../my-game --template collector --title 我的第一关
node cli.mjs design ../my-game --confirmed --core-loop "单指滑动收集与连击" --touch-controls "直接拖拽角色" --art-style "暖色手绘柔光"
node cli.mjs build ../my-game --note "v1 核心玩法"
node cli.mjs playtest ../my-game --platform wechat
node cli.mjs audit ../my-game
node cli.mjs export ../my-game
node cli.mjs export-wechat ../my-game
node cli.mjs preview-wechat ../my-game --appid wx0123456789abcdef
node cli.mjs upload-wechat ../my-game --version 1.0.0 --appid wx0123456789abcdef
node cli.mjs share ../my-game --minutes 30 --scope lan
node cli.mjs publish ../my-game
node cli.mjs list ..
node cli.mjs export-wall ..
node cli.mjs publish-wall ..
```

微信配置默认游客 AppID；上传开发版须在参数或工程配置中换成自己的正式小游戏 AppID。构建不等于上传，不会开广告或使用他人账号。网页试玩与 `playtest` 只用于提前发现启动、画面和输入问题，不能代替微信真机验收。

> **与游戏中心的同步说明**：直接执行 `node cli.mjs` 只操作本地工程文件，不会实时推送 DSH 事件；将工程建在 DSH 已打开的本地工作区或已绑定 Work 项目中（而非 `dsh-work` 插件仓本身），并在完成构建或 `playtest` 后打开「游戏中心」或调用 `game-center/scan`、`game_center_register`，即可自动同步游戏记录与八阶段进度。

## 3. 交付、预览分享与一键发布

- **目录预检**：只读检查当前关联本地项目中的 `wx-minigame/` 或工程根（启动文件、开发者工具游戏类型、配置、4 MiB 本地预警预算、SVG 等）。
- **单页导出与游戏墙**：在「制作工具」页可将单款游戏导出为离线单页 HTML，或扫描工作区多款已构建游戏合并导出为离线 `game-wall.html`（3D 游戏共享一份 Three.js 运行时）。
- **素材槽位与 AI 生图**：支持查看槽位缩略图、通过 `OPENAI_API_KEY`、DSH 配置的 Gemini 凭据，或工作台配置的 DSH Responses 模型与 Codex CLI 为指定槽位生成候选图，选中应用后自动保留历史以便一键退回。
- **局域网 / 公网临时预览**：启动只读临时 HTTP 服务并生成二维码（默认局域网）；配合本机 `cloudflared` 可开通临时 `trycloudflare.com` 公网试玩链接，支持随时停止。
- **一键发布到 GitHub Pages**：使用本机已登录的 GitHub CLI（`gh`）将单款游戏或整面游戏墙一键发布到公开 GitHub Pages 仓库（默认 `dsh-games`，带 `.dsh-game-studio.json` 标记；已有非标记仓库拒绝写入），支持更新与下架。
- **微信真机扫码预览与开发版上传**：支持一键调用本机微信开发者工具 CLI（`wechatide` 或 `cli`）生成真机预览二维码（`.studio/preview-qr.png`，约 25 分钟有效，直接在工坊页面或 Codex 对话流内展示扫码）；上传开发版成功后，仍需在微信侧单独设置体验版并确认体验资格。导出包内建 `weapp-adapter.js` 自动兼容 iOS 静音键（`obeyMuteSwitch: false`）、WebAudio 链式 `.connect()` 与前后台音频恢复。
- **微信真机验收与提交**：在开发者工具确认首屏、方向、胶囊留白、触控坐标，并在 iOS / Android 微信实机复测冷启动、重开与后台恢复；后台提审文案、素材许可与隐私说明逐条核对。详见[经验来源与首款实施计划](game-studio-sources.md)。

## 开发与安全边界

- **资料与主控隔离**：本地资料 / 主控分析 / 确认待办继续使用 Work 宿主鉴权和受限工具清单；工作台主控与调查 Agent 均不会获得 `game_studio_*` 写入或外发工具，只有普通本地项目工作区会话才会挂载全部 18 项 `game_studio_*` 工具（DSH 原生工具与 Codex `amr_game_workbench` MCP 同步生效），并禁止误在 `dsh-work` 插件仓库内创建小游戏。
- **目录 containment**：所有 HTTP 与 Agent 操作均受限于当前已关联且开放的本地项目或当前工作区目录，拒绝符号链接逃逸和目录穿越。
- **显式确认**：Agent 侧涉及调用付费生图、开启公网隧道或向 GitHub Pages 公开发布时，必须经 DSH `approval` 明确同意；未提供交互确认服务时拒绝静默外发。制作引擎核心来自[上游 `dsh-game-studio`](https://github.com/ZSeven-W/dsh-game-studio/tree/02d7f26670d89883583edbf1cdd1a4fd3e4a6187)（MIT）。
