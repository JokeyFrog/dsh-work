---
status: history
updated: 2026-11-24
---
# 游戏中心与微信小游戏生命周期打通

基于 `ce99b71`（`origin/develop`）新增 Work 顶层菜单「游戏中心」（`view=game-center`），实现游戏从设计、开发中、提审、发布到迭代的八阶段生命周期台账（立项调研、原型设计、开发制作、测试验收、合规提审、发布上线、运营迭代、下架归档）与微信小游戏实时/定时同步。

- **自动收录与生命周期**：`GameCenterService`（`src/game-center.ts`）在 `game-studio/create`、`game_studio_create` 及后续构建、试玩、素材应用、微信导出/上传、GitHub Pages 发布时自动登记并更新游戏记录与时间线；支持扫描已绑定本地项目中的 Studio 工程与原生微信小游戏。
- **微信小游戏打通**：`src/wechat-minigame-sync.ts` 对接 `api.weixin.qq.com`（`stable_token` / `token`、`datacube/getweanalysisappiddailysummarytrend`、`datacube/getweanalysisappiddailyvisittrend`、`datacube/getweanalysisappiddailyretaininfo`、`wxa/getversioninfo`、`wxa/get_latest_auditstatus`、`wxa/get_qrcode`）、可选自定义状态网关及本地 `wx-minigame/` 配置；`AppSecret` 与授权令牌存入 DSH 原生凭据库（`amr-test-work.wechat-minigame.v1`），`PeriodicTask` 按配置周期后台同步。
- **Agent 规范与工具**：按 `writing-for-agents` 新增项目技能 `.agents/skills/game-center/SKILL.md`（登记于 `.agent-home.json`），更新 `AGENTS.md` 指针与[游戏中心规范](../../../docs/game-center.md)，并注册 `game_center_list` / `game_center_register` / `game_center_update` / `game_center_sync_wechat` 四个工作区工具。
- **验证边界**：单元测试与 HTTP/工具集成测试使用本地模拟微信接口与隔离临时目录；浏览器回归使用隔离 fixture 服务，不代表真实微信公众平台线上账号或真机审核通过。
