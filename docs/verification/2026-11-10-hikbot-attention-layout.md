---
status: evidence
updated: 2026-11-10
---
# HikBot 本人关注提醒的需求、建议与分段

开发基线 f985d6d。截图中多个问题和建议挤在一个段落。原排版函数合并了字段内部的空白，原协议只承载摘要、对接人、背景和决策。此次修改覆盖消息整理、生命周期澄清、执行回执及合并请求审查。适用格式见[网关契约](../hikbot-platform-gateway.md#主控回复与进展)。

| 本地检查 | 结果 |
| --- | --- |
| `pnpm build` | 类型检查及插件构建通过 |
| `pnpm test` | 611 项通过。通知格式、必填需求、方案条数、多问题换行、发送队列、复核去重和旧复核记录均有覆盖 |
| `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-channel-contract.mjs` | 安装 SDK 的隔离通道契约通过 |
| RDoc Markdown 和本机 Chrome | 将提示词中的 DDL 示例交给实际格式函数，与一条新增待办一起渲染。390px 和 900px 下标题、两步方案、两个确认点、分隔线及新增待办均可区分，无横向溢出 |
| CodeGraph 的 bootstrap、严格引用检查和 export | 本地索引及文档图检查通过 |

截图与日志位于实现工作副本的 `.runtime/verification/`。截图为浏览器离线预览。真实 DSH 尚未部署此次修改，真实模型输出、HikBot 实发及 HikLink 客户端显示待验收。

## 合入 develop

以 develop 的 dacb76d 为基线合入 128eeb4。通知代码与主控已有的超时交接修复自动合并；文档图按合并后的来源重新导出。合并工作副本执行 `pnpm build`、`npm test`（611 项通过）、安装 SDK 的隔离通道契约和文档严格引用检查，均通过。以实际格式函数重建 DDL 示例，与已做桌面和窄屏验收的 Markdown 逐字相同。本次操作未部署真实宿主。
