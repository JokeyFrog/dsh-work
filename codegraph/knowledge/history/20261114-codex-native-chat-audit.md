---
status: historical
updated: 2026-11-14
---
# Codex 原生聊天兼容审查

用户在底座功能合入后要求核对当前 DSH 原生聊天渲染与兼容缺口。以 `e9a3287372bdc20a397124c56c3d443f9700eb03...d540b5d0be6337ceb1aa6f14953cfd1c400a9e7f` 为固定范围，在 `codex/codex-native-chat-audit-20261114` 分支开展规范、需求两轴审查，并使用当前安装包 SDK 0.2.2-rc.2、Codex CLI 0.147.0 和回环模型服务补做原生组件渲染。

确认 6 类缺口：过程说明被最终答复覆盖且收尾变位、Steer 未及时转发、工具结束回合信号被丢弃、非图片附件缺少路径、PTC 图片未交给模型、图片预算错误作用于全历史。普通 Markdown 和工具卡隔离渲染通过；未执行真实 DSH 桌面会话或第三方网关验收。

本次只新增[审查证据](../../../docs/verification/2026-11-14-codex-native-chat-compatibility.md)，同步[当前契约](../../../docs/project-harness.md)、[知识摘要](../current/project-harness.md)与来源映射。临时浏览器入口已恢复，原始脚本/补丁/截图保留在忽略的运行目录；未改业务实现、未重载 DSH、未发送消息。提交和 MR 状态由本分支 Git 及交付记录追溯。
