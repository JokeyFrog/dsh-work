# Studio Engine · 微信小游戏制作工具包

解压到本地，用 Node.js 20 或更高版本即可从同一套玩法代码生成网页和微信小游戏。保留整个工具包目录。下面的命令都在包含 `cli.mjs` 的目录中运行。

## 做出第一版

```sh
node cli.mjs create ../我的草甸 --template collector --title 提灯草甸
node cli.mjs build ../我的草甸 --note 第一版
node cli.mjs export-wechat ../我的草甸
```

1. 在浏览器打开 `../我的草甸/dist/index.html` 即可离线试玩。拖动角色收集提灯、避开刺球。电脑也可用方向键或 WASD 移动。点击「声音」可切换静音。
2. 打开微信开发者工具，选择「小游戏 → 导入」，选择 `../我的草甸/wx-minigame`。默认 `touristappid` 用于本地预览。有自己的 AppID 后，可重新执行 `export-wechat` 并加 `--appid wx0123456789abcdef`，将示例值替换为实际值。
3. 到工程根目录调整 `game.json` 的 `rules`（例如 `duration` 回合秒数、`heroSpeed` 移速），修改 `game.js` 中的玩法，或替换 `assets/` 中的素材。再次运行 `export-wechat` 同时更新两个产物。

要制作 3D，把第一步改为 `node cli.mjs create ../我的灯岛 --template voxel --title 方块灯岛`。可选 `--orientation landscape` 生成横屏工程。2D 使用 Canvas，3D 使用随包的 Three.js、一个 WebGL renderer 与 2D HUD 纹理。

## 版本与工程内容

```sh
node cli.mjs build ../我的草甸 --note 缩短回合到三十秒
node cli.mjs versions ../我的草甸
node cli.mjs restore ../我的草甸 --version 1
```

`create` 的父目录须已存在，工程目录须为新目录。快照覆盖玩法、清单、素材及 `assets/ASSETS.json` 的来源记录。构建只在内容变更时记录新版本。恢复会先保存当前可构建的版本，再按内容摘要校验并恢复指定快照。请保留 `.studio/` 随工程一起备份，历史记录会占用磁盘空间。

`game.json` 的 `slots` 引用 `assets/` 的直接子文件，支持 PNG、JPG、WebP 与 SVG。内置原画附在工具包 `template/` 内，建工程时会复制预制 PNG，因此两套模板都能直接离线导出。3D 的原始角色由代码建模，替换槽位图片后会使用自定义贴图。引入外部素材时，在来源账本记录作者与授权条件。HTML 内联全部图片和所需脚本并设置 CSP，限 24 MiB。

微信导出会生成 CommonJS 入口、`GameGlobal` 桥接、主画布与触摸事件映射，并读取实际胶囊位置。控制台列出代码、图片及其他字节数，超过 4 MiB 的本地工程预算会在写入包前报错。旧包保留自己的 AppID、开发者工具配置和非生成文件。已手工更改的生成文件会提示冲突，先备份，再回到源工程修改。开发者工具与微信平台的实际包体统计和审核结果以当次检查为准。

## 可选浏览器试玩与 SVG 转 PNG

仅这两项需要另装 `playwright-core` 和本机 Google Chrome 或 Microsoft Edge。工具包核心与随包插画可在断网环境工作。已安装 Node 驱动的环境可用 `STUDIO_PLAYWRIGHT_CORE` 指向该包的绝对目录。需要单独安装时，在本工具包目录执行以下命令，安装这一步需要访问 npm 镜像。

```sh
npm install --no-save --package-lock=false playwright-core
node cli.mjs playtest ../我的草甸 --seconds 8 --platform wechat
```

`playtest` 用新的无头浏览器会话，阻止外联，对本机**可信的玩法代码**实际触屏开局、移动角色，采集得分、阶段、错误、网络尝试及截图。JSON 输出含 `reportPath` 和 `shots`，保存在 `.studio/playtest/`。`--platform web` 使用普通网页环境，`wechat` 加入胶囊、wx API 与 WebGL 数量诊断。命令退出码 0 表示进入 `playing` 且无记录的页面错误或额外请求，2 表示取得报告但未过这一检查，1 表示命令本身失败。自编玩法保留 `window.__gameState()` 接口，非方向键玩法可提供 `window.__autoplay(state)`。FPS、视觉效果、声音开关、前后台切换和触控手感请结合截图及 iOS / Android 实机验收。

自供 SVG 由浏览器在禁网的页面中解码并输出 PNG。缺少浏览器驱动时导出会说明原因，使用已经转换好的 PNG 即可继续。CLI 不启动服务器，只操作命令指定的本地项目。


## 导出、分享与一键发布命令

除基础的 `create`、`build`、`versions`、`restore`、`export-wechat`、`playtest` 外，`cli.mjs` 还提供完整交付命令：

```sh
node cli.mjs list ..
node cli.mjs export ../我的草甸
node cli.mjs export-wall .. --lang zh
node cli.mjs share ../我的草甸 --minutes 30 --scope lan
node cli.mjs publish ../我的草甸 --repo dsh-games
node cli.mjs publish-wall .. --repo dsh-games
node cli.mjs upload-wechat ../我的草甸 --version 1.0.0 --appid wx0123456789abcdef --desc 体验版首版
node cli.mjs generate-asset ../我的草甸 --slot hero --prompt "手绘灯笼精灵" --count 2
node cli.mjs apply-asset ../我的草甸 --slot hero --candidate 1
node cli.mjs revert-asset ../我的草甸 --slot hero
```

- 独立 CLI 的 `generate-asset` 通过 `OPENAI_API_KEY` 使用 OpenAI 图片 API；Codex 生图由 DSH 工作台提供，使用项目 Responses 模型及原生 app-server。
- `publish` / `publish-wall` 需要本机安装并登录 `gh`（只写入带 `.dsh-game-studio.json` 标记的仓库）。
- `share --scope public` 需要本机安装 `cloudflared`。
- `upload-wechat` 需要本机微信开发者工具 CLI 并配置正式小游戏 AppID。
## 来源与许可

引擎选择性移植自 [ZSeven-W/dsh-game-studio · 0.1.0-rc.6 · 02d7f266](https://github.com/ZSeven-W/dsh-game-studio/tree/02d7f26670d89883583edbf1cdd1a4fd3e4a6187)。复用了 `collector` / `voxel` 游戏与插画、单页构建、内容寻址版本的设计、微信 CommonJS 前导和运行适配器、SVG 栅格化、Playwright 自动试玩。此发行包新增独立 CLI、严格工程路径、版本/导出校验、预制 PNG、中文交互、触屏声音开关和单 renderer 的 3D HUD。保留模板著作权与 MIT 许可。[上游许可](LICENSE)

随包浏览器运行时为 [three.js 0.187.0](https://github.com/mrdoob/three.js)，采用 MIT 许可。HTML 和微信入口内含上游完整许可，3D 产物另含 three.js 许可。可选的 Playwright 驱动由用户本地安装，沿用其安装包中的 Apache-2.0 许可。[three.js 许可](vendor/three.LICENSE.txt)
