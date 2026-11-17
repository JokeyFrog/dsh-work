---
status: evidence
updated: 2026-11-17
---
# 工作台 0.3.5 发布

用户要求发布包含 Codex 原生输入边界修正的插件。任务以远端 develop `67eff0a7cde715d82154b562ec9541745b95d7c7` 为基线，已发布稳定版为 0.3.4；本次同步 package.json 与 npm 锁文件至 0.3.5。

本版包含 [MR !142](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/142) 的输入边界修正：DSH 转交用户输入及附件，项目规则、技能、MCP 和会话历史由原生 Codex 管理。之前通过 1149 项测试、构建及真实 CLI/DSH SDK 与合成模型的验证，具体边界见[输入验证](2026-11-17-codex-native-input.md)。Home 的多项目 MCP 配置独立接入，不包含在本插件包中。

发布准备、包验证、上传及远端回读以实际回执更新；运行中的桌面不会因发布自动重载。Windows 桌面及真实业务模型的本版验收尚未执行。
