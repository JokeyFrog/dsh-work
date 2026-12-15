---
status: current
updated: 2026-12-15
---
# 游戏中心与微信小游戏生命周期契约

**游戏中心**（`view=game-center`）是 Work 顶层主菜单之一，统一记录每款游戏从**立项调研 → 原型设计 → 开发制作 → 测试验收 → 合规提审 → 发布上线 → 运营迭代 → 下架归档**的完整八阶段生命周期，并与微信小游戏打通实时及定时状态同步。

## 发行与运营

「发行与运营」按游戏聚合发布准备项和微信状态。可从游戏中心、工坊进入，或用 `?view=operations&project=<项目 ID>&game=<工程相对路径>` 直达。路径按 URL 参数编码。目标不存在时先重新选游戏，避免操作其他工程。

1. 核对本次构建、自动试玩、微信包预检和 AppID。真机验收包括 iOS、Android、冷启动、胶囊避让。新构建会使早于它的试玩和真机记录失效。原生工程在开发者工具中核对构建。
2. 只登记实际完成的检查和合规资料。开发版上传、设置体验版、提交审核和上线分开显示。工作台区分手工登记与同步结果，网页试玩链接单独呈现。登记或生成任务不会在微信侧提审、发布。
3. 查看数据日期和访问人数、新增用户、次日及 7 日留存等指标。缺失值用占位符表示，保留真实的零值。可生成发布前复测或运营复盘任务，核对目标和验收条件后再交办。
4. 换 AppID 或网关时核对凭据归属，按提示更新或清除对应凭据。变更前启动的旧同步不能覆盖新配置下的结果。

## 1. 自动收录与生命周期八阶段

每次在 `dsh-work` 新建游戏（通过「游戏中心 → 新建游戏」、「游戏工坊」`game-studio/create` 或 DSH 原生会话工具 `game_studio_create`），工作台都会自动在游戏中心创建或更新对应记录；执行构建、自动试玩、素材应用、微信包导出、开发版上传与 GitHub Pages 发布时同步追加时间线节点。打开「游戏中心」或点击「扫描工作区」时，工作台会自动扫描**已绑定本地项目与 DSH 已打开的本地工作区**中的 Studio 工程（含 `.studio/playtest/run-*/report.json` 试玩结果）与原生微信小游戏（含 `compileType: "game"` 的 `project.config.json`、`game.json` 与 `game.js`）。若通过终端或 Codex CLI 直接运行 `studio-engine/cli.mjs` 建游，请将工程放在 DSH 已打开的工作区或已绑定的本地项目中，打开「游戏中心」或触发扫描即可自动接续其八阶段生命周期。

| 阶段 | 标识 | 自动判定依据（`stageMode: "auto"`） | 核心展示与核对信息 |
| --- | --- | --- | --- |
| 立项调研 | `ideation` | 仅立项登记，尚未构建或填写设计简述 | 灵感来源数、变现模式（免费/广告/内购）、需求待办拆解 |
| 原型设计 | `design` | 已创建初始工程或填写设计简述，尚未进入多版本/素材迭代 | 核心玩法简述、2D/3D/原生规格、屏幕方向、美术槽位规划 |
| 开发制作 | `developing` | 存在多版本快照、定制素材或进行中开发待办 | 最新 `buildId`、包体大小、版本快照数、素材定制进度 |
| 测试验收 | `testing` | 已导出微信包、执行自动试玩、上传开发版或登记真机测试 | 自动试玩与 FPS、4 MiB 预检、开发版上传、iOS/Android 真机与胶囊留白 |
| 合规提审 | `review` | 存在非 `none` 的微信审核状态（`pending` / `approved` / `rejected` / `withdrawn` / `delayed`） | 正式 AppID、ICP 备案号、软著、隐私指引、适龄提示、防沉迷、审核单号与驳回原因 |
| 发布上线 | `released` | 微信线上版本为 `live` / `gray`（或纯网页游戏已发布 GitHub Pages） | 微信线上版本号、发布时间、体验版对照、GitHub Pages 公开试玩链接 |
| 运营迭代 | `iterating` | 已上线游戏出现更新的开发/体验/提审版本或发布后新构建 | 线上 vs 开发版本、微信日趋势与 D1/D7 留存数据、迭代待办与备注 |
| 下架归档 | `archived` | 标记 `archived: true` 或微信线上状态为 `offline` | 下架/暂停运营状态、归档原因与历史数据保留 |

用户或 Agent 可随时切换为 `manual` 指定阶段，或恢复 `auto` 自动推进。

## 2. 微信小游戏实时与定时打通

- **凭据隔离**：`AppSecret`、第三方平台 `authorizer_access_token` 与自定义状态网关令牌仅保存在 DSH 原生凭据库（服务名 `amr-test-work.wechat-minigame.v1`，按 `gameId` 索引），不写入 `state.json`、`game.json` 或日志。
- **官方接口（`https://api.weixin.qq.com`）**：
  - 凭据换取：优先 `POST /cgi-bin/stable_token`，不支持时回退 `GET /cgi-bin/token`，内存缓存至过期前 120 秒。
  - 运营与留存概况：`POST /datacube/getweanalysisappiddailysummarytrend`（累计访问、分享 PV/UV）、`POST /datacube/getweanalysisappiddailyvisittrend`（打开次数、访问 PV/UV、新增 UV、人均/次均停留时长）与 `POST /datacube/getweanalysisappiddailyretaininfo`（T-2 次日留存 D1、T-8 七日留存 D7）。
  - 版本、审核与体验版二维码：`POST /wxa/getversioninfo`、`GET /wxa/get_latest_auditstatus` 与 `GET /wxa/get_qrcode`（二维码 PNG 存放在工作台数据目录 `game-center/<gameId>-exp-qr.png`，不写入 `state.json`）。若普通 `client_credential` 凭据返回 `errcode: 48001`（需第三方平台授权令牌），同步结果如实标记 `unauthorized` 能力边界，保留数据分析与本地微信包事实，不伪造审核或线上状态。
- **可选自定义状态网关**：支持配置 HTTPS（或本机 `localhost` / `127.0.0.1`）状态接口，按 `?appid=...` 拉取 `experience`、`audit`、`release`、`analytics`。
- **实时与定时同步**：
  - 实时同步：界面点击「立即同步微信」/「同步微信」，或调用 `POST /amr-test-work/api/game-center/sync` / Agent 工具 `game_center_sync_wechat`。
  - 定时同步：`Workbench` 启动 `PeriodicTask`（每 60 秒检查一次），按全局开关与单游戏 `syncIntervalMinutes`（默认 15 分钟）自动拉取未归档且启用同步的游戏状态；`workbench.stop()` 时停止调度。

## 3. HTTP 接口与 Agent 工具

- **HTTP 路由**（均需 `x-hikwork-client: 1` 与宿主 owner 鉴权）：
  - `GET game-center/games`：读取游戏列表（含八阶段核对清单、封面缩略图、体验版二维码预览与凭据存在标记）、同步配置与本地项目列表。
  - `POST game-center/scan`：扫描已绑定本地项目中的 Studio 与原生微信小游戏。
  - `POST game-center/create`：新建双端工程（`mode: "studio"`）或登记立项/原生小游戏（`mode: "register"`）。
  - `POST game-center/update`：更新阶段、真机验收（`qa`）、合规资质（`compliance`）、归档状态、设计简述、阶段备注、手工提审/发布状态或追加时间线节点。
  - `POST game-center/wechat-config`：保存 AppID、密钥（写入原生凭据库）、网关地址与定时同步周期。
  - `POST game-center/ensure-project`：将已打开 DSH 本地工作区中扫描发现的小游戏一键自动绑定为 Work 本地项目，并关联相对路径直达游戏工坊。
  - `POST game-center/sync` / `POST game-center/sync-settings` / `POST game-center/remove`。
- **Agent 工具**（仅普通本地项目工作区会话可用，DSH 原生会话与 Codex `amr_game_workbench` MCP 均自动提供，主控与调查 Agent 禁用）：
  - `game_center_list`、`game_center_register`、`game_center_update`、`game_center_sync_wechat`。
  - `GameStudioTools` 执行 `create` / `save_design` / `audit` / `build` / `playtest` / `apply_asset` / `revert_asset` / `export_wechat` / `preview_wechat` / `upload_wechat` / `restore_version` / `publish` 后自动同步更新游戏中心。
