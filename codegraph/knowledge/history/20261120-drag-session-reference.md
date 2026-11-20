---
status: historical
updated: 2026-11-20
---
# 侧栏对话拖入聊天框

用户希望把 DSH 左侧列表中的整个对话引用到正在写的消息里。开发起点为 develop 的 `c81c353`，合入前已在 `3df1204` 上重跑验证，任务分支为 `codex/drag-chat-reference`。

[拖放实现](../../../src/session-reference-drag.ts)复用宿主的会话行和原生引用插入事件。引用保存来源 ID 和显示标题，草稿及附件由宿主管理。DSH 原生发送沿用既有的快照生成逻辑；[Codex 输入](../../../src/codex-input.ts)在初次发送和追加输入时解析直接用户消息中的显式引用，复用宿主的容量限制和引用来源标注。

DSH SDK 0.2.2-rc.2 的[引用契约回归](../../../tests/session-reference.test.mjs)使用合成消息，核对了 DSH 与 Codex CLI 的输入正文和快照一致、同一来源去重、过滤系统消息，以及来源已删除或引用自身时的拒绝。1920×1080 Chromium 的[浏览器回归](../../../tests/session_reference_browser.py)使用 SDK 的真实会话行、输入编辑器和发送序列化，验证保留草稿、同名来源、手动发送、只读输入框、自身引用和侧栏排序。`npm test` 通过 1208 项，类型检查、构建和文案检查通过。验证使用隔离数据，没有向真实模型发送对话或更新桌面插件。
