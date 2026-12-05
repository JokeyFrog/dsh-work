# AMR 智能测试工作台

先读 [Home 共同约定](../../AGENTS.md)。

- 启动或接入 DSH，读[运行说明](README.md)和[工作台设计](docs/design.md)；界面交互按[样式契约](docs/ui-style.md)。
- 调整助理消息处理与授权，读[业务助理约定](agent/AGENTS.md)。控制器的状态、回合与继续执行分别见[生命周期](docs/controller-lifecycle.md)、[消息轮次](docs/controller-message-turn.md)和[推进规则](docs/controller-progression.md)。
- 本仓 Issues、PR 与发布仅用 [JokeyFrog/dsh-work](https://github.com/JokeyFrog/dsh-work) 和 `gh`。项目技能不调用旧 GitLab 项目的命令；业务项目自己的 Git 托管支持不受影响。
- 平台连接及原生主控见[记忆中心](docs/memory-center.md)与[跨终端主控](docs/controller-handoff.md)。原消息路由是项目本地[小游戏工作台](docs/game-studio.md)：案例、新闻、素材引用供主控分析，确认才落待办。不接入 OA、HikLink CLI 或消息收发。
- 设计、立项确认、制作或打磨小游戏（含参考拆解、打击与操控手感、稳帧性能、材质光影与上架品质门禁），先读[游戏工坊技能](.agents/skills/game-studio/SKILL.md)；登记小游戏、推进八阶段生命周期或同步微信状态（含凭据边界），先读[游戏中心技能](.agents/skills/game-center/SKILL.md)与[游戏中心规范](docs/game-center.md)。
- 验证运行 `npm test` 和 `npm run build`（含类型检查）。界面改动再按运行说明走浏览器流程。
- 发布工作台插件时读[插件发布入口](.agents/skills/release-dsh-workbench/SKILL.md)；发布文件上传固定限速 **8000 kbit/s**，手工恢复沿用同一上限。更新接口、包格式和 Windows 验收见[更新契约](docs/plugin-updates.md)。
