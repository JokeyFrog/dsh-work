---
status: historical
updated: 2026-11-16
---
# 对话 CLI 下拉与手选模型保持

用户要求核对 question-answer 实际 CLI，并在对话界面显示和选择；随后报告项目默认 MiniMax 覆盖新对话手选 Responses 模型。实际进程、原生线程映射和会话事件确认当前使用 Codex CLI 0.147.0，详情见[验收](../../../docs/verification/2026-11-16-conversation-cli.md)。

从 5069fd8948d2cf70c25a02caa1a5e4c98611dafe 建立 codex/conversation-cli-selector-20261116。复用宿主插槽、现有原子配置文件及 owner Peer API，普通对话单独覆盖，派发快照保留。最小复现直接定位发送时反复写入项目默认模型；改为仅初始化新对话，后续以原生模型选择为准。963 项、安装 SDK/CLI 的合成 Responses 联调和十一项控件浏览器检查通过；保留原生线程、权限、草稿和历史。

源码提交由本记录所在任务分支 Git 历史追溯；当前真实桌面仍使用旧固定发布，新功能尚待重载，未向现有业务对话发验收消息。当前长期契约见[项目执行底座](../../../docs/project-harness.md)。
