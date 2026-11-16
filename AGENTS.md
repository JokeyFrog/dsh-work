# AMR 智能测试工作台

先读 [Home 共同约定](../../AGENTS.md)。

- 启动或接入 DSH，读[运行说明](README.md)和[工作台设计](docs/design.md)；界面交互按[样式契约](docs/ui-style.md)。
- 调整助理消息处理与授权，读[业务助理约定](agent/AGENTS.md)。控制器的状态、回合与继续执行分别见[生命周期](docs/controller-lifecycle.md)、[消息轮次](docs/controller-message-turn.md)和[推进规则](docs/controller-progression.md)。
- HikBot 消息与平台接入读[网关契约](docs/hikbot-platform-gateway.md)。
- 验证运行 `npm test` 和 `npm run build`（含类型检查）。界面改动再按运行说明走浏览器流程。
- 发布工作台插件时读[插件发布入口](.agents/skills/release-dsh-workbench/SKILL.md)；发布文件上传固定限速 **8000 kbit/s**，手工恢复沿用同一上限。更新接口、包格式和 Windows 验收见[更新契约](docs/plugin-updates.md)。
