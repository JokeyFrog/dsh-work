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

## 本机实际加载

[MR !96](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/96) 已将源码提交 7073ddca2ff7 合入 develop，合并提交为 **09d35bb6cabece7e20b2df2c41bff2a3972796a5**。按本轮样式修改及既有“现在重载，允许中断当前回合”授权，从该提交建立干净、锁定的独立发布目录，重新构建并正常退出、启动本机 DSH。DSH / SDK 保持 0.2.2-rc.2，Codex CLI 保持 0.147.0；插件版本随已合入的 Windows 更新基线为 0.3.0，本轮未发布 GitLab Release。

- 实际原生新对话中，“标准模式”后紧随一个 CLI 弹出按钮，输入框工具行无 CLI 控件；原生菜单展示 DSH、Codex CLI 及各自说明。图标、字号、间距和菜单视觉证据由上表实际 SDK 组件的 1920×1080 浏览器验收覆盖。
- 原 question-answer“你好问候”对话中，模式标签后展示相同入口，实际完成 Codex CLI → DSH → Codex CLI；MiniMax-M3.1-Flash / High 与原有两轮已停止记录保留。空白对话原 GPT-6.1 Sol / Medium 保持。本轮未操作模型菜单、未发送测试消息。
- 用户在最后核对期间自行继续另一个已有对话，实际出现禁用的 Codex CLI 控件及“运行中”。保留用户当前界面，未再切页或重启；插件详情卡未再次打开。安装 SDK 核对启用且只有一个组合入口，真实菜单及切换请求正常。
- 49 项插件文件与发布清单摘要一致，发布源码干净。原 9 项目、215 待办、4155 消息、81 执行、45 回复、2453 个会话日志前缀及九份配置通过保留核对；全局默认、模型与 Bot 配置未变，profile 仅插件发布路径变化。
- 本轮 3,605,657,600 字节完整停机备份、旧 04c9f986b12d 和全部历史发布保留。清理预演与执行均零候选、零删除，部署锁释放。

原始构建、安装 SDK、摘要、原生 UI 及数据保留结果位于主克隆忽略目录 `.runtime/environment-operations/conversation-cli-native-menu-20261116/`；实际桌面进程 75378、宿主 75400，回环端口 62404。此证据覆盖本轮界面生效；真实模型请求及 Windows 实机不在本轮验证范围。
