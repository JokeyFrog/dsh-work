# 微信小游戏：上游能力、取舍与首款游戏计划

**结论：先拿到能在微信真机上完成和重开的第一关。** 如果只验证单手触控，优先用[本仓原生模板《星港引航》](../templates/wechat-minigame/README.md)；如果必须同时交付 Web 与微信，才选上游的 2D/3D 单源制作路线。两个入口是替代方案，不需要先做 H5 再移植原生模板。

2026-11-21 静态核对上游 [`ZSeven-W/dsh-game-studio` 的固定提交 `02d7f26`](https://github.com/ZSeven-W/dsh-game-studio/tree/02d7f26670d89883583edbf1cdd1a4fd3e4a6187)：[包版本][pkg] `0.1.0-rc.6`，仓库声明 MIT。以下「上游有」指源码存在对应实现，不表示本机已安装、用户已授权或微信已验收。本次研究没有安装或执行上游代码，也没有登录、上传或发布。

## 能力清单与关键源码

[DSH 工具注册][host]与[独立 stdio MCP 工具表][mcp]各有 **15 项**。表中名称省略公共前缀 `game_studio_`；侧栏是 DSH 客户端界面，不是第 16 个工具，也不是其他宿主都具备的能力。

| 上游能力（工具） | 直接依据 | 能做什么、代价是什么 |
| --- | --- | --- |
| 建游与构建：`create`、`build` | [项目结构][project]、[构建器][build]、[两个模板][templates] | `collector` 是俯视 2D 收集躲避，`voxel` 是相同循环的 Three.js 体素版，不是现成的三消引擎。两者都从规则、游戏逻辑和素材槽构建内联资源的离线 HTML；Web 制品上限是 **24 MiB**，不是微信包预算。3D 另外带入渲染库与真机性能成本。 |
| 项目列表、侧栏、导出：`list`、`export`、`export_wall` | [Host][host]、[沙箱侧栏][sidebar]、[游戏墙][wall] | 列出已构建的游戏、侧栏试玩、导出单款离线 HTML 或多款游戏墙。沙箱预览适用于快速看改动，不能证明微信能启动。 |
| 自动试玩：`playtest` | [试玩器与状态协议][playtest] | 通过本机 Chrome/Edge 和 Playwright 读取 `__gameState()`，观察阶段、得分、脚本错误、帧率并截图。非方向键玩法需提供 `__autoplay(state)` 驱动真实动作；微信模式是浏览器注入的 `wx` 替身与模拟胶囊，不是手机微信。 |
| 美术：`generate_asset`、`apply_asset`、`revert_asset` | [Host 的服务选择与费用确认][host]、[素材台账][project]、[候选与还原][assets] | 可用 OpenAI 图像服务或本机已登录的 Codex，按槽位生成编号候选，选中才替换，可退回。上游 DSH 默认询问费用或额度；无凭据也可用模板。能生成图片不等于拥有参考图的商用权。 |
| 历史：`versions`、`restore_version` | [内容寻址快照][versions]、[构建器][build] | 对变更后的构建保存游戏逻辑、清单与素材快照；相同构建不重复记录，最多保留 40 份版本元数据。还原会改写项目文件，调用方重新构建；这是迭代回退，不是整个目录的永久备份。 |
| 微信构建与上传：`export_wechat`、`upload_wechat` | [微信导出、体积检查与 CLI][wechat]、[微信工具文档][wxcli] | 单源另产出 `wx-minigame/`，含启动适配层、原生配置、可配置激励视频辅助逻辑及提审说明草稿；导出不等于上传。上传另需自己的真实 AppID、开发者权限、已登录的本机微信开发者工具与服务端口；上传成功后仍要在公众平台选体验版或提交审核。 |
| 对外分发：`share`、`publish` | [分享和发布的入口与授权][host]、[分享实现][share]、[GitHub 实现][github] | `share` 开可关闭的局域网链接，公网选项需 `cloudflared` 临时隧道；`publish` 用已登录的 `gh` 写入公开 GitHub Pages。临时试玩链接、长期公开网页、微信体验版是三种不同交付物。 |

### 复用时随什么许可

- [根 LICENSE][license]：`Copyright (c) 2026 ZSeven—W`。MIT 允许使用、修改、分发和商业利用；分发副本或实质部分时保留版权与许可声明，软件按原样提供。只写「来源 GitHub」不能替代许可文本。
- [第三方声明][notices]：three.js **0.187.0 / MIT** 内联进 3D 游戏；qrcode-generator **2.0.4 / MIT** 在上游侧栏内。上游运行依赖还列出 playwright-core **1.64.1 / Apache-2.0**、pngjs **7.0.0 / MIT**、undici **7.30.1 / MIT**。核对的是**实际交付的组件**：3D 导出也要考虑内嵌库的通知；未带侧栏的纯游戏包不能仅因上游使用二维码就认定包含它。
- [上游模板与台账声明][project]区分模板、生成、导入与编辑素材。插件 MIT 不会替用户授权第三方图片、商标、音乐或文章截图。首款用程序绘制图形；未来引入的每件素材单独记作者、原链接、许可及适用范围，权利不明只作为参考，不入发布包。

## 用户经验：哪些可复现，哪些不能照抄

已阅读用户提供的 Markdown 笔记（首行指向 [finiyang 的《一箱见底》经验帖][case]；以下行号指本地笔记）。它是一位作者的一款 3D 物理三消的上线自述，不是微信政策、独立实测或本项目的案例数据。

| 笔记观察 | 与实现对照 | 对首款的决定 |
| --- | --- | --- |
| 浏览器正常，手机可能黑屏、静音、按钮被胶囊遮挡；新手不知道可左右拨开玩具（55–81 行）。 | [试玩器][playtest]叠加预设胶囊；[微信适配层][wechat]处理全局对象、触控和音频。源码静态审计只是对标题英文、特定 DOM 写法、多次创建 WebGLRenderer 及游客 AppID 给出警告，不是全面「预审通过」。 | 采用「第一下就学会手势」，不复制三消的教学动作。用户在实际微信内验证开局、触控、前后台；用[胶囊矩形 API][capsule]的实机结果复核布局。没有声音或广告的版本如实记“不适用”。 |
| 作者报告微信版 3.60 MB、同源 Web 4.09 MB；建议压缩 PNG/音频（84–111 行）。 | [导出器][wechat]会尝试将 SVG 栅格化；失败可回退为原始 SVG 并告警。超过 **4 × 1024 × 1024 字节**会报错，并不会保证任何工程自动瘦到达标。 | 分开记录 Web 和微信包；超预算先按图像／音频／代码找到大项，再复测。工作台目录预算不是微信打包结果；按[官方代码包说明][codepack]和开发者工具核对实际包。 |
| 作者建议分场景、连续动作、系统功能留真机图；还给出 11 张图、五类系统、封面尺寸和过审时间（113–145 行）。 | [上游导出器][wechat]能生成草稿和提示，不能替微信审核。文章所报 1.0.7 热修、审核时长与截图数量仅归该案例。 | 借用「每张图对应可复现步骤」的方法，不虚构本作没有的商城、抽奖或付费系统。正式材料、适龄标识、尺寸、隐私与资质按目标账号当时的后台要求逐项核验。 |
| 笔记讨论个人资质、备案、100 UV 广告门槛、账号或改名次数、认证费用与扶持资格（17–23、89 行）。 | [激励广告 API][ads]只说明技术能力，不能证明目标账号已获资格；[微信公众平台][mp]才是该账号填报、版本及审核状态的核验入口。 | 不移用作者 AppID、广告位、运营数字或「半小时上线」承诺。首关不接商业化；资格、政策与审核时间均列待确认。 |

## 上游与本工作台的取舍

| 场景 | 在本仓怎么处理 | 为什么这样取舍 |
| --- | --- | --- |
| 从案例走到开发任务 | [工作台资料流程](game-studio.md#1-把参考变成可验证的工作)：选择自己的游戏项目，录入案例、新闻或素材引用；模型分析所选内容，候选任务带来源，用户确认后才进入原生待办。 | 上游[15 项工具][mcp]主做制作，不提供我们的项目资料到待办流程。链接不是已读证据，分析不等于授权执行。 |
| 快速做一个微信关卡 | 使用[原生 Canvas 模板](../templates/wechat-minigame/README.md)；选微信原生就不要求有 Web 产物。 | 无需引入 Three.js、生成图片或启动服务器，可以直接检验单手操作；代价是没有上游双端导出与试玩协议。 |
| 同时做 Web 与微信 | [本仓制作路径及入口](game-studio.md#2-选择制作路径)采用固定上游的 `collector` / `voxel`、本地构建、快照/恢复、微信导出及可选浏览器试玩。保留一个可编辑的源工程，用独立 CLI 在开发者选择的本地游戏目录显式执行。 | 避免给 Work HTTP 接口任意命令执行能力，也不用维护 H5、微信两份玩法逻辑。上游完整插件/侧栏、多宿主安装、付费生图、游戏墙发布、隧道与微信上传不作为 Work 自动化入口。 |
| 验收与交付 | Work 可提供[固定样例和下载、按项目 ID 读取结果](../src/game-studio-http.ts#L8-L40)，[只读微信预检](../src/game-preflight.ts#L42-L93)查入口、配置、包体和 SVG。 | 资料分析不读任意远端链接；取得 HTML 或发现非空入口不代表已玩通。浏览器模拟、开发者工具、真机和后台上传回执应分别记录。 |

## 首款游戏的具体推进计划（建议，未立项）

**待用户先定：** 游戏项目目录、核心手势、目标平台，以及可分析的案例/素材范围。没有这些输入，不在插件仓库创建用户游戏。《星港引航》只是可替换候选；按[现有规则](../templates/wechat-minigame/game-core.js#L2-L48)，玩家点按或拖动引航器接光核，接够 **8** 枚胜、漏接 **3** 次败。单关先验证「能独立理解并愿意重开」，不做皮肤、排行榜、付费或多关地图。

| 顺序 / 负责人 | 具体动作与交付 | 进入下一步的条件 |
| --- | --- | --- |
| 1 · 用户 + 策划：选题 | 在自己的项目选 1 条真案例，记录链接、观察与可借鉴的动作；例如从[笔记 68–76 行][case]提出「让新玩家在首枚慢速光核落下时完成一次移动」。勾选相关来源生成建议，只确认「首局引导」与「结算直接重开」等确实要做的任务。 | 有一句话玩法、来源、一个待验证假设和验收方法；题材未确认或缺授权，先不导入素材。 |
| 2 · 开发：做可测的一关 | 只做微信：按[原生模板的导入说明](../templates/wechat-minigame/README.md#导入微信开发者工具)复制到新的游戏目录，改首屏引导和第一枚光核速度。必须双端：改选 2D `collector`（只有立体空间影响玩法时才用 `voxel`），以[源工程][project]输出离线页和独立微信目录，不改生成文件。 | 冷启动能开始；能分别抵达胜／负；点击重开回到零分满生命。双端路线另留 Web 构建 ID 和版本号，验证一次修改再还原。 |
| 3 · 测试：开发者工具 | 导入原生工程根或双端导出的 `wx-minigame/`，不用通用浏览器代替。记录包体、启动日志、屏幕方向；小屏测试左右边界、HUD 避让、切后台恢复。超预算先换小素材，未解决不传版。 | 有构建标识、实际打包大小、胜负/重开记录；无阻断启动错误。双端产物另以[试玩报告][playtest]辅助诊断，不充当真机证据。 |
| 4 · 测试 + 玩家：手机首局 | iOS、Android 各跑一次冷启动、一次胜局与一次败局、连续五次重开、一次后台切回；记录机型、微信版本和真实画面。请 3 名首次玩家不听口头说明，观察第一下移动、第一枚接取与是否找到重开。 | 建议门槛：两端零黑屏、触控无胶囊遮挡、后台不误扣生命；3 人中至少 2 人自行完成首接并能重开。不达标先只改一处引导或速度，再用同一流程复测。 |
| 5 · 账号持有人：体验版，再决定送审 | 有授权 AppID 与真机结果后才由本人上传指定版本，选为体验版、核验体验者扫码并留后台版本回执。准备与该版本一致的标题、原创/授权清单、连续玩法图、实际功能及隐私说明；公开发布另行确认。 | 上传回执、体验版可扫、送审结果、正式发布分别记状态。没有账号权限或实机就停在上一步，不以示例二维码、网页、生成的草稿或作者记录冒充上线。[CLI][wxcli] · [公众平台][mp] |

[host]: https://github.com/ZSeven-W/dsh-game-studio/blob/02d7f26670d89883583edbf1cdd1a4fd3e4a6187/src/index.ts
[mcp]: https://github.com/ZSeven-W/dsh-game-studio/blob/02d7f26670d89883583edbf1cdd1a4fd3e4a6187/src/mcp-server.ts#L109-L397
[pkg]: https://github.com/ZSeven-W/dsh-game-studio/blob/02d7f26670d89883583edbf1cdd1a4fd3e4a6187/package.json
[templates]: https://github.com/ZSeven-W/dsh-game-studio/tree/02d7f26670d89883583edbf1cdd1a4fd3e4a6187/template
[project]: https://github.com/ZSeven-W/dsh-game-studio/blob/02d7f26670d89883583edbf1cdd1a4fd3e4a6187/src/project.ts
[build]: https://github.com/ZSeven-W/dsh-game-studio/blob/02d7f26670d89883583edbf1cdd1a4fd3e4a6187/src/build.ts
[versions]: https://github.com/ZSeven-W/dsh-game-studio/blob/02d7f26670d89883583edbf1cdd1a4fd3e4a6187/src/versions.ts
[playtest]: https://github.com/ZSeven-W/dsh-game-studio/blob/02d7f26670d89883583edbf1cdd1a4fd3e4a6187/src/playtest.ts
[sidebar]: https://github.com/ZSeven-W/dsh-game-studio/blob/02d7f26670d89883583edbf1cdd1a4fd3e4a6187/src/client/index.tsx#L360-L367
[assets]: https://github.com/ZSeven-W/dsh-game-studio/blob/02d7f26670d89883583edbf1cdd1a4fd3e4a6187/src/assets.ts
[wall]: https://github.com/ZSeven-W/dsh-game-studio/blob/02d7f26670d89883583edbf1cdd1a4fd3e4a6187/src/wall.ts
[wechat]: https://github.com/ZSeven-W/dsh-game-studio/blob/02d7f26670d89883583edbf1cdd1a4fd3e4a6187/src/wechat.ts
[share]: https://github.com/ZSeven-W/dsh-game-studio/blob/02d7f26670d89883583edbf1cdd1a4fd3e4a6187/src/share.ts
[github]: https://github.com/ZSeven-W/dsh-game-studio/blob/02d7f26670d89883583edbf1cdd1a4fd3e4a6187/src/github.ts
[license]: https://github.com/ZSeven-W/dsh-game-studio/blob/02d7f26670d89883583edbf1cdd1a4fd3e4a6187/LICENSE
[notices]: https://github.com/ZSeven-W/dsh-game-studio/blob/02d7f26670d89883583edbf1cdd1a4fd3e4a6187/THIRD_PARTY_NOTICES.md
[case]: https://x.com/finiyang/status/2123725927414972793
[codepack]: https://developers.weixin.qq.com/minigame/dev/guide/base-ability/code-package.html
[capsule]: https://developers.weixin.qq.com/minigame/dev/api/ui/menu/wx.getMenuButtonBoundingClientRect.html
[ads]: https://developers.weixin.qq.com/minigame/dev/api/ad/wx.createRewardedVideoAd.html
[wxcli]: https://developers.weixin.qq.com/minigame/dev/devtools/cli.html
[mp]: https://mp.weixin.qq.com/
