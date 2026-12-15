# DSH Work · 微信小游戏开发工作台

源码、Issues 和发布统一使用私有 GitHub 仓库 [JokeyFrog/dsh-work](https://github.com/JokeyFrog/dsh-work)，默认开发分支为 `develop`。任务与分诊见 [Issue tracker](docs/agents/issue-tracker.md)，代码与文档检索见 [CodeGraph](codegraph/README.md)。

## Work 模式

在 DSH 顶部选择 **Work**，默认进入**游戏工坊**。关联游戏所在的本地项目后，在「项目设置 → 常规 → 执行底座」选择 DSH 或 Codex CLI。Codex 使用 DSH 配置的 Responses 模型和原生 app-server。项目默认值用于新对话，已有对话可独立切换模型、CLI 和思考等级。详见[执行底座](docs/project-harness.md)和[本地对照与验证记录](docs/verification/2026-12-15-game-workbench-alignment.md)。

| 入口 | 可以完成的工作 |
| --- | --- |
| 游戏工坊 | 整理案例、新闻和素材来源，确认玩法与验收目标，构建、试玩、打磨，导出微信包和扫码预览。 |
| 游戏中心 | 管理多款游戏，检查八阶段进度，配置微信同步，定位具体工程。 |
| 开发待办 | 按项目、工程路径或来源查找任务，核对验收条件，确认后交办。 |
| 发行与运营 | 对照开发版、体验版、审核与线上版本，登记真机和合规检查，根据访问与留存数据制定下一轮实验。 |

工坊与发行页可以把具体游戏的目标和验收条件整理为可编辑的任务。可复制、确认加入待办，或在 DSH 内打开 Codex 草稿后手动发送。新建的游戏任务默认暂停自动推进。入门见[从资料到真机预览](docs/game-studio.md)、[首款游戏计划](docs/game-studio-sources.md)和[游戏中心规范](docs/game-center.md)。

次级菜单提供**主控配置**、**执行记录**和**设置**。本地工作使用 DSH 宿主权限，不接入 OA、HikLink CLI 或消息收发。云端项目与[跨终端主控](docs/controller-handoff.md)使用独立平台连接，后台[记忆检索](docs/memory-center.md)保留。项目 SSH 凭证由 DSH 原生凭据服务管理。

## 安装与更新

需要 Node.js 22.16+ 和支持原生凭据服务的 DSH。开发构建：

```sh
npm ci
npm run build
```

DSH 可通过插件管理器安装构建好的本地 bundle。开发者也可运行 `npm run install:dsh` 为 Desktop profile 建立源码链接，再退出并重新打开 DSH。安装脚本会备份 profile 配置；移动源码目录后需重建链接。卸载仅移除插件配置及链接，项目数据、历史记录与 DSH 会话保留。兼容的数据目录仍为 `~/.dsh/hikwork`。

插件版本入口从固定 GitHub 仓库检查稳定 Release，更新包通过提交、大小与摘要核对后安装；正常重启 DSH 后加载。构建、资产和凭证要求见[安装与更新契约](docs/plugin-updates.md)。

## 验证

```sh
npm test
npm run build
npm run test:copy
```

界面回归使用隔离数据，不访问真实业务服务。示例：

```powershell
$env:FIXTURE_CONTROLLER='1'; $env:FIXTURE_PORT='4324'; npm run test:browser
# 在另一终端，使用已安装 Chromium 的 Playwright Python 环境：
python tests/work_surface_browser.py --base-url http://127.0.0.1:4324 --game-studio-only
python tests/work_surface_browser.py --base-url http://127.0.0.1:4324 --controller-settings-only
```

测试证据写入 `.runtime/verification/`。模拟环境通过与当前 DSH profile 安装、实际加载是不同验收步骤。

## Home

本仓独立管理 Git。共享技能和规则由 [Home](https://github.com/JokeyFrog/czj-home) 维护，项目入口见[本仓规则](AGENTS.md)及[绑定清单](.agent-home.json)。绑定清单中的相对路径按 `czj-home/repos/` 目录布局解析。
