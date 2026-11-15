---
status: evidence
updated: 2026-11-15
---
# 常驻运行重构与 Codex 边界修复验收

用户要求吸收 [Anthropic 常驻 agent 文章](https://claude.com/resources/articles/building-always-on-agents)，同时处理对话 `01a1d8c1-afbf-7f82-afc8-8d4887d0805d` 指出的缺陷。基线为 develop `705e16550c4d0701f29713d17deee3f1224ea5c1`，其中[前轮再审](2026-11-14-codex-compatibility-recheck.md)的 4 项 P1、6 项 P2 尚未修复。本轮十项均已实现并按下表回测，当前契约见[常驻运行](../controller-runtime.md)和[项目执行底座](../project-harness.md)。

## 设计与范围

输入落盘、周期唤醒和通知投递拆为三个有明确状态边界的模块。复用 messages/triaged、生命周期期限、记忆来源及既有授权，不增加另一套任务库或 agent 执行器。Codex 仍是未修改的原生 app-server，DSH 适配层修正取消、交互、配置快照及呈现。

新增通知字段均可选，状态版本继续为 2；没有数据迁移、真实业务写入或桌面重载。测试仅使用合成问题、合成密钥、本地 Responses/MCP 和临时工作目录。

## 十项缺陷对应证据

| 前轮编号 | 修复与实际验证 |
| --- | --- |
| Standards-1 / P1 | ASK_ABORTED 若来自交互 signal 清理，不取消 DSH。真实 SDK＋受控 RPC 的 resolved、completed 两种场景均结束为 completed，最终消息保留，零次 spurious interrupt。永久入口 `tests/dsh-interaction-contract.ts`。 |
| Standards-2 / P1 | relay 先鉴权，URL 解析单独捕获。原始非法 URL 未鉴权返回 403、鉴权后返回 400，后续请求仍可用。回归 `tests/codex-boundaries.test.ts`。 |
| Standards-3 / P1 | isSecret/isOther 通过问题 ID 传递。真实 SDK PendingQuestion＋原生 Button 浏览器验证 password、封闭选项、提交、signal 取消和重挂载清空；useStore 若被访问测试直接失败，浏览器存储无合成秘密。宿主拒绝封闭题目的自定义回答。 |
| Standards-4 / P2 | 网络审批展示 networkApprovalContext 与 additionalPermissions；回归确认 host、protocol 和权限范围均在详情。 |
| Standards-5 / P2 | 嵌套对象按 JSON 解析；组合 schema 走完整 JSON 输入，Ajv 按 draft 校验。嵌套必填字段、allOf 和 unevaluatedProperties 回归先拒绝错误对象，修正后 accept。任意 openai/form 的证明限于协议/适配器，普通 MCP 未触发该模式。 |
| Spec-1 / P1 | 每个准入 await 后复查取消；取消意图与 interruptSent 分开。受控 ACK 延迟场景只中断一次；真实 CLI 在 threadReady 等待期间停止后 requestCount=0，临时工具写入 marker 不存在。 |
| Spec-2 / P2 | 按原生线程/回合及父回合映射冻结路由。真实 CLI 父线程 A→B 时，子线程前后两次仍使用 A/model-A/合成 A 凭据；单测额外验证切换后才首次到达的旧子线程与孙线程。永久入口 `tests/codex-background-contract.mjs`。 |
| Spec-3 / P2 | 项目原生输入采用当前项目模型，覆盖两种底座。实际 SDK 驱动的 Codex A→DSH B→Codex C 请求分别为 A/B/C，迁移历史仍保留。 |
| UI-1 / P2 | item/plan/delta、turn/plan/updated、MCP progress 全部投影，含无 itemId 的计划更新。安装 SDK registry/assembler/ChatFlow 的浏览器回归确认三类文本可见。 |
| UI-2 / P2 | MCP 栅格图片生成 img，文本中不再展开编码。实际原生工具卡保留，图片 naturalWidth>0；不安全媒体不生成预览。 |

前轮停止探针原结果为 done 且零次 interrupt；非法 URL 原隔离 relay exit=1；旧子线程原本 model-A 被转给 B。修复后的探针结果保存在 `.runtime/always-on/` 与 `.runtime/codex-compat-audit/`，历史审查报告保持原结论和原基线。

## 常驻运行回归

- 模型第一轮被阻塞时，第二个输入已经出现在 state.json；相同 ID 的重复请求共用结果，正文冲突拒绝，完成后不再处理。
- 未完成来源经 Store.load 恢复后，正常消息 worker 消费并标记 triaged；不再调用模型两次。
- 通知先落盘尝试再发送；失败分片不越序，其他通知可发送，重连重试使用同一键；空闲扫描零次写盘。
- 发送前持久化等待期间暂停或换绑不会继续产生网络发送；unknown 的同组后续片段在重启后仍不续发。
- 模拟时间回归覆盖周期任务重复启动、在途重启、失败重试和停止后不复活。

## 命令与结果

环境：Node.js **24.15.0**、Codex CLI **0.147.0**、安装 DSH SDK **0.2.2-rc.2**。原生组件来自与前轮相同的已提取安装包；浏览器视口 **1920×1080 CSS**。

| 命令/入口 | 结果 |
| --- | --- |
| `npm test` | 941 项通过（含新增输入、outbox、周期任务和 Codex 边界回归） |
| `npm run build`、`npm run test:copy` | 通过类型检查、生产打包与界面文案检查 |
| `node --import tsx tests/codex-native-runtime-contract.mjs` | 真实 CLI 工具目录、shell/文件修改、skills、MCP 图片/表单/授权、终端跨回合、resume/fork、默认 effort 通过 |
| `node --import tsx tests/dsh-codex-contract.mjs` | 真实 SDK driver＋CLI 的 steer/准入持久化、文件/9 图、审批取消、辅助调用旁路、冻结派发和停止通过 |
| `node --import tsx tests/dsh-interaction-contract.ts resolved` / `completed` | 两种正常交互清理通过 |
| `node --import tsx tests/codex-background-contract.mjs` | 原生后台子线程路由快照通过 |
| `node --import tsx tests/codex-chat-audit-fixture.ts` | 五种审查事件数据生成通过 |
| `tests/work_surface_browser.py --native-chat-only` | verbose/standard 五阶段顺序与去重通过 |
| 同入口 `--native-chat-audit-only` | 三类计划/进度、图片、秘密输入验证通过；gaps 全 false |
| 同入口 `--project-harness-only` | 项目底座/模型/思考等级保存和恢复通过，pageErrors=[] |

浏览器服务用 `FIXTURE_NATIVE_CHAT=1 FIXTURE_CONTROLLER=1 FIXTURE_PORT=4332 npm run test:browser`，测试传 `--base-url http://127.0.0.1:4332`。截图和结果在 `.runtime/verification/work-surface/`，已人工查看计划、MCP 进度、图片和秘密问题截图。原始测试日志在 `.runtime/always-on/`。

CodeGraph 校验曾报告旧认证二进制路径缺失；已按 vendor/PROVENANCE.md 和既有原生凭据迁移事实登记为退役路径，保留历史报告。随后重建代码索引、严格审计并导出文档图。

## 剩余验证边界

本轮未重载实际 DSH、未接真实第三方模型网关、未做长时间运行和跨平台验收。不同上下文容量模型仍需新会话，这是 CLI 0.147.0 的既有约束。结论为已修复所列十项并通过相应隔离回归，不扩大为所有版本、网关及全部原生扩展能力均已验证。
