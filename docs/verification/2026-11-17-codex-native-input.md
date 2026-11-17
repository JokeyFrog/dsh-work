---
status: evidence
updated: 2026-11-17
---
# Codex 原生输入边界验证

基线为实际远端 develop `ba63a4efd4af97faecce9f84cb1eb0cd2b75ebff`，分支 `codex/codex-input-native-20261117`。用户要求 DSH 仅提供界面、模型配置和输入输出转交，由 Codex 自行处理项目规则、技能与 MCP。

## 证据与修正

用户提供 `dsh-session-session-a906fe67-0f8a-464a-8344-4bc4ab2c7ad4.zip`。其中原生输入包含由 DSH user/message 包装的技能目录、规则、技能正文和时间；system/developer 消息虽然已过滤，生成的 user 消息仍进入原生上下文。Windows 每轮提示也另行附加。该记录实际模型为 deepseek-v4.1-flash-1017/high，不以本轮修复宣称模型能力对比结果。

修正按消息来源转交实际用户输入，移除 DSH 的生成说明、旧 assistant/tool 历史包装及 Windows 操作建议。首次进入 Codex 从当前回合开始，后续继续使用原生线程历史；附件仅保留名称/路径与图像内容，不附 DSH 的文件读写或委派指导。原生 Codex 继续负责 AGENTS、技能、MCP、终端、工具与压缩。

## 已执行验证

- 新增输入来源和原文保持用例，修改 Windows turn/start 断言，先复现三项失败，再修正通过。
- `npm test`：1149/1149 通过；清理已停用 SDK 辅助方法后，相邻 harness/session-policy 回归通过。
- `npm run build`：类型检查和宿主/客户端/页面构建通过。
- `tests/dsh-codex-contract.mjs` 使用实际 Codex CLI **0.147.0**、DSH SDK **0.2.2-rc.2** 与本机合成 Responses 服务，完成 18 次请求。验证 DSH 规则/技能/运行消息不进入原生请求，旧 DSH 用户历史不导入，新 AGENTS 与显式技能由 CLI 自行加载；同时验证工具原生执行、文件与九图附件、offloaded 图片、模型保持、权限、Steer、停止、续聊及会话 CLI 切换。
- CodeGraph bootstrap、严格文档审计与导出通过。

原始日志保存在本工作区忽略的 `.runtime/native-input/`；原生回执保存在 `.runtime/native-chat-compat/`。模型请求是合成响应，不冒充第三方模型实际业务验收。

## 适用范围

本轮无界面代码变更。Windows 输入边界通过协议/环境模拟验证，Windows 桌面未安装本轮代码。旧 Codex 线程已保存的历史不会被追溯删除，新建对话用于验证完整输入边界。Home 的多项目 MCP 配置接入由 Home 单独交付，插件使用 CLI 的正常配置发现，不复制配置、不追加工具代理或项目提示词。
