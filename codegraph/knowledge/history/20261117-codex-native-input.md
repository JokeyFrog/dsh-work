---
status: historical
updated: 2026-11-17
---
# Codex 用户输入透传

用户提供 Windows 0.3.4 会话记录，要求 DSH 仅承担界面、模型路由和用户输入输出，Codex 自行加载项目能力。定位发现 DSH 将规则、技能目录/正文和时间标记为 user 消息，旧过滤仅排除 system/developer；另有每轮 Windows 操作提示。

任务分支 `codex/codex-input-native-20261117` 从 develop 的 ba63a4e 建立。输入依据来源筛选；首次进入 Codex 只发送当前回合；删除历史 JSON 包装、Windows 建议与附件读写/委派指导。保留原生线程、模型路由、审批呈现与附件数据。相关契约见[执行底座](../../../docs/project-harness.md#原生输入边界2026-11-17)。

三项原复现先失败后通过；1149 项回归、构建、实际 CLI 0.147.0 / DSH SDK 0.2.2-rc.2 的 18 次合成请求通过。详见[验证记录](../../../docs/verification/2026-11-17-codex-native-input.md)。Home MCP 配置另在 Home 仓处理；本轮未在 Windows 桌面安装，也未对第三方模型智能表现作效果承诺。
