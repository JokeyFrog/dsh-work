# DSH Work · 微信小游戏开发工作台

源码、Issues 和发布统一使用私有 GitHub 仓库 [JokeyFrog/dsh-work](https://github.com/JokeyFrog/dsh-work)，默认开发分支为 `develop`。任务与分诊见 [Issue tracker](docs/agents/issue-tracker.md)，代码与文档检索见 [CodeGraph](codegraph/README.md)。

## Work 模式

在 DSH 顶部切换到 **Work**。默认进入待办事项；可添加已打开的 DSH 项目，也可以连接平台后选择云端项目及 Agent。侧栏按项目展开原生会话，项目详情可查看待办、执行记录和配置。本地项目支持逐项目选择 DSH 或 Codex CLI；原生对话可独立设置模型、CLI 和思考等级。见[项目执行底座](docs/project-harness.md)。

**小游戏工作台**使用原消息入口。选择一个小游戏项目，手工收录案例、新闻和素材出处；让主控分析所选来源，逐项确认才会出现在该项目的原生待办。想先试手感，可直接试玩双端样例，或下载《星港引航》，以小游戏导入微信开发者工具。详见[从资料到真机预览](docs/game-studio.md)和[首款游戏计划](docs/game-studio-sources.md)。不读取、同步或发送聊天消息，不下载消息附件。Work 使用当前 DSH 宿主的访问权限，无需 OA 登录，也不读取 HikLink 凭证或调用 HikLink CLI。旧消息与事项的来源证据仍在本地数据中，不会重新排入消息处理队列。

可在「更多 → 主控配置」启用主控，使用 DSH 原生会话交办事项、补充背景和查看执行结果。云端项目、记忆中心及跨终端主控协作由独立的平台连接提供，使用「设置 → 智能测试工作台」提交平台服务地址和凭证，并验证平台身份。见[记忆中心](docs/memory-center.md)与[跨终端主控](docs/controller-handoff.md)。项目 SSH 凭证继续由 DSH 原生凭据服务管理，与平台身份分开。

## 安装与更新

需要 Node.js 22.16+ 和支持原生凭据服务的 DSH。开发构建：

```sh
npm ci
npm run build
```

DSH 可通过插件管理器安装构建好的本地 bundle。开发者也可运行 `npm run install:dsh` 为 Desktop profile 建立源码链接，再退出并重新打开 DSH。安装脚本会备份 profile 配置；移动源码目录后需重建链接。卸载仅移除插件配置及链接，项目数据、历史记录与 DSH 会话保留。兼容的数据目录仍为 `~/.dsh/hikwork`。

插件版本入口从固定 GitHub 仓库检查稳定 Release，更新包通过提交、大小与摘要核对后安装；正常重启 DSH 后加载。构建、资产和凭证要求见[安装与更新契约](docs/plugin-updates.md)。

## 会议室投屏

从「Work → 更多 → 会议室投屏」进入。Windows 桌面端保留本机启动和按需安装；网页端下载可独立运行的 Windows x86/x64 程序，不会启动 DSH 主机上的投屏窗口。优先使用包内已校验的程序，否则从固定 GitHub Release 获取资产，需要 DSH 主机具有读取权限。实际资产可用性与物理大屏连接需分别验收。见[网页文件与投屏契约](docs/browser-files-and-cast.md)。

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
python tests/work_surface_browser.py --game-studio-only
python tests/work_surface_browser.py --controller-settings-only
```

测试证据写入 `.runtime/verification/`。模拟环境通过与当前 DSH profile 安装、实际加载是不同验收步骤。

## Home

本仓在 `czj-home/repos/` 中独立管理 Git。共享技能和规则由 [Home](../../README.md) 维护，项目入口以[本仓规则](AGENTS.md)及[绑定清单](.agent-home.json)为准。
