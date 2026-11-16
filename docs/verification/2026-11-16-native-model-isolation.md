---
status: evidence
updated: 2026-11-16
---
# 项目关联与原生对话执行底座隔离

## 结果与范围

在 `origin/develop` 的 `e8403c6262090efed99a5e5530ca170b137957e6` 上复现并修复。分支为 `codex/dsh-native-model-isolation-20261116`，提交通过本文件所属 Git 历史追溯。关联项目或修改项目的 Codex CLI 配置后，已有原生 DSH 对话继续沿用自己的 CLI、模型和思考等级；项目默认底座只初始化新对话。

本轮完成源码、全量测试、安装 SDK 与原生 CLI 的隔离验证，没有重载用户正在使用的 DSH，也没有向业务对话或联系人发送验收消息。实际运行环境更新需另行执行。

## 复现与根因

`node --import tsx --test --test-name-pattern='linking a Codex project' tests/conversation-harness.test.ts` 在修复前稳定失败，走过真实 `llm/stream → enabled → selection → resolveCodexModel` 路径，错误为：

> Codex CLI 仅支持 DSH 中已配置 API 地址的 Responses 协议模型，请重新选择执行模型

最小场景只需要已有原生模型选择及请求历史、关联的 Codex 项目、下一次原生请求。补充的运行中后续步骤、新对话默认捕获和历史恢复场景也在修复前失败，共 4 个失败、5 个通过。

原实现已保留对话模型，但没有独立选择记录时，每次请求都重新读取项目 `harness`。项目改为 Codex 后，已有非 Responses 对话的下一步被送入 Codex 模型校验；原有 `executing` 只保护状态展示，没有保护实际执行路径。

## 实现与取舍

- 创建及首轮输入时，在当前请求头写入前捕获新会话的项目默认 CLI；已有会话从实际请求和 Codex 启动事件恢复原底座。
- 运行中后续步骤采用已准入的底座。首次原生执行前使用现有原子文件保存对话选择，失败回合和重启也保持归属。
- 沿用既有 `source: conversation` 记录，新增可选 `sessionCreatedAt`；旧记录继续可读，带创建时间的快照不应用于相同 ID 的新会话。手动选择同样保存会话创建时间。
- 独立手动选择与任务派发快照优先，派发权限校验保持。显式选择 Codex 时仍要求当前模型支持 Responses。

契约见[项目执行底座](../project-harness.md)，实现见[桥接器](../../src/dsh-codex-bridge.ts)，最小回归见[对话底座测试](../../tests/conversation-harness.test.ts)。

## 验证

运行 Node.js `v24.15.0`，安装 SDK `@deepseek-ai/dsh-agent 0.2.2-rc.2`，原生 CLI `codex-cli 0.147.0`。

| 检查 | 结果 |
| --- | --- |
| `npm test` | 1004 项通过，0 失败 |
| `node --import tsx --test tests/conversation-harness.test.ts tests/conversation-model.test.ts tests/codex-harness.test.ts` | 21 项通过，覆盖原始报错、运行中后续步骤、重启、历史恢复、失败回合、新会话代际、显式选择和派发冻结 |
| `npm run build` | 通过，包含类型检查及服务端、客户端构建 |
| `npm run test:copy` | 通过 |
| `node --import tsx tests/dsh-codex-contract.mjs <安装 SDK 目录>` | 通过；已有非 Responses 对话在项目切换前后均完成原生回复，模型及 high 保持；16 次合成 Responses 请求覆盖 Codex 原生工具、skill、追加输入、取消、附件、原生线程复用、双向切换和派发冻结 |
| CodeGraph 严格引用审计、导出与代码索引重建 | 通过，455 份文档，0 个本地引用缺口 |
| `git diff --check`、Home 项目入口校验 | 通过 |

类型检查曾发现新增测试使用 `Array.fromAsync` 超出项目配置的类型库范围，已改为普通异步迭代收集，再次构建通过。未放宽编译配置。

安装 SDK 联调使用临时会话、隔离 Codex home 和本地合成模型服务，不代表真实第三方 API、现有业务会话或重新加载后的桌面验收。页面实现未改动，本轮没有新增浏览器视觉验收。原始输出位于项目忽略的 `.runtime/native-model-isolation/`；证据层审计、导出与代码索引检查记录在同目录。
