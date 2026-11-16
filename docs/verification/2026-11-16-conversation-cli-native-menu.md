---
status: evidence
updated: 2026-11-16
---
# CLI 原生菜单及模式旁布局

用户提供原生新会话截图，要求 CLI 控件位于“标准模式”右侧、使用原生下拉和选项样式、去掉左侧 CLI 说明，并加上 CLI 特征图标。本轮从包含 Windows 更新与[首轮部署记录](2026-11-16-conversation-cli-deployment.md)的 develop 继续，分支 codex/conversation-cli-native-menu-20261116。

新会话在原 AgentPresetSeat 后紧随触发按钮，已有会话在模式标签后展示同一控件；原输入框工具行不重复注册。使用实际 DSH Menu、Toast、下拉箭头与 16px 终端线条图标。触发按钮尺寸和状态样式对齐原 AgentPresetSeat，菜单选项与该原生菜单共用渲染，不再使用 HTML select。会话持久选择、派发锁、模型选择和执行代码保持。

| 检查 | 实际结果 |
| --- | --- |
| pnpm test | 当前整合基线 977 项通过 |
| pnpm run build、test:copy、git diff --check | 通过，包含类型检查 |
| 安装 DSH 0.2.2-rc.2 插件契约 | 插件发现、唯一激活、安装/卸载、配置和数据保留通过 |
| 1920×1080 原生菜单浏览器 | 十七项通过；位置紧随标准模式、触发按钮字号/行高/高度/边框/背景与实际 AgentPresetSeat 相同，原生菜单、图标、无前缀、无输入区重复控件、非空会话入口、双向切换、草稿、刷新、键盘、禁用、失败保留及隔离均通过 |
| 原生聊天显示 | verbose/standard 两种模式各五个阶段通过 |

浏览器加载已安装 SDK 的真实 AgentPresetSeat、AgentPresetLabel、Menu、Toast、主题样式和图标 sprite；仅业务选择 API 使用合成响应。截图与结果在 `.runtime/verification/work-surface/conversation-cli-native-*.png` 及 conversation-cli-results.json，原始日志在 `.runtime/native-menu-*.log`。控件变化不代替真实模型 API 验收。

源码验收时实际桌面仍加载前轮固定发布 04c9f986b12d；新样式的本机生效在后续部署记录中核对。
