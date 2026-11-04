---
status: evidence
updated: 2026-11-04
---
# 主控新消息批次交接验证

结论：PASS（实现与本地验证）；未重启真实 DSH，不能作为真实长上下文超时消失的验收。工作台 0.2.0 / DSH 0.2.1-rc.5，源码基线 develop / e50fbb936491fb7b73e80c6a6907d0d08c6eb115。用户要求主控每批新消息（积压时例如 40 条）先总结归档上一对话，再新开对话，不持续积累历史。`glab issue list` 无开放关联 Issue，该直接要求是本次范围与验收依据。集成标准和 local-checks 文档仍缺失，沿用当前契约与本地入口。

## 原因及修改

1. 原轮换仅检查活动会话 token 数，短批次进展能长期积累在同一会话；新批次不等待后台交接。
2. 新批次现在先等待已有维护，再执行按批次触发的交接：已有对话即总结、归档、创建新会话，空会话直接复用。完整交接沿用已校验快照和持久目标 ID，失败阻止该批提取，按正常扫描间隔重试。
3. 交接等待放在主控输入队列之外，定时扫描合并；用户直接输入可继续处理。无新消息、仅重评待办和风格学习不因批次策略另建会话，原有 token 阈值维护保留。
4. 上下文按 checkpoint.sourceIds 排除已总结的原生对话，只携带交接摘要、当前结构化状态及未覆盖对话，保留原文归档与来源校验。迟到对话不会冒充已总结来源。
5. 有活动会话但宿主缺少历史或创建能力时明确失败，不带旧会话继续处理新消息。没有原生会话的纯后台宿主保留原路径。

## 验证

所有验证在本机，日志位于 Git 忽略的 `.runtime/batch-rotation-*.log`。

| 命令 | 结果 |
|---|---|
| `node --import tsx --test --test-name-pattern='backlogged batches\|failed batch handoff' tests/controller.test.ts` | 修复前 2/2 失败：低于 token 阈值仍复用旧会话、总结失败不阻止批次；修复后 2/2 通过 |
| `node --import tsx --test tests/controller.test.ts` | 初次针对性回归 126/126 通过；随后增加缺失能力拒绝策略，旧测试的两个不完整宿主 fixture 补齐历史和创建接口 |
| `npm test` | 最终 233/233 通过；新增 5 项批次回归，含连续 80 条分两批、摘要和创建失败、重启目标去重、扫描间隔、慢总结时用户输入、重复扫描合并、空会话/小批次、能力缺失与取消 |
| `npm run typecheck` / `npm run build` | PASS；首次类型检查发现批次返回类型过宽及重复不可达 catch，修复后类型与宿主/客户端/页面资源构建通过 |
| `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-controller-contract.mjs` | PASS；安装版 SDK 的历史、压缩、持久重放、上下文注入、token 计量及输出参数契约；合成模型、无真实网络请求 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all` / `export` / `node scripts/codegraph/bootstrap.mjs` | PASS；本地引用门禁与文档图/代码索引刷新 |
| `git diff --check` | PASS |

## 文件及边界

实现：`src/controller.ts`、`src/controller-sessions.ts`、`src/controller-context.ts`。回归：`tests/controller.test.ts`。契约：`docs/controller-context.md`；同步当前知识、来源映射、开发记录与文档图。

没有 UI 源码变更，不增加浏览器验收。构建生成了仓库本地 lib/dist，未执行安装或重启 DSH，未触发真实主控批次、worker 或联系人发信。真实运行进程尚未验收新行为；模型延迟、网络超时和首次已有长对话的总结耗时仍取决于宿主及模型，不把本地合成回归表述为已解决全部超时。
