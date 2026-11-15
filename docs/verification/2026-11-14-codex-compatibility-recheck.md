---
status: evidence
updated: 2026-11-15
---
# Codex / DSH 当前兼容性再审

结论：**当前候选实现尚未完整兼容，确认 4 项 P1、6 项 P2。** 既有 928 项回归、构建、真实 CLI 基本合约和普通原生聊天渲染仍通过；新增边界探针发现适配层会改变原生取消、交互和后台路由语义，另有进度及媒体呈现缺口。P1 应在部署前关闭。

本次审查于 2026-11-14–15 进行，固定为 develop 的 `be6f77c2b9f5715a4437f29a45888d7c815fcc16`；收尾时重新 fetch，远端 develop 仍为该提交。差异入口为 `d52b27f42abf472433852569a3ad74c6bed43465...be6f77c2b9f5715a4437f29a45888d7c815fcc16`，同时检查当前调用方、安装 SDK 和原生协议，不把问题限定为某一提交引入。任务分支 `codex/codex-compat-audit-20261114`。规范轴和需求轴独立复核，以下分别保留其结论。

用户要求完整保留 Codex 原生 shell、文件修改、skills/MCP、审批、上下文与压缩；DSH 负责界面、会话及配置的第三方 Responses 模型路由。规格依据为[执行底座契约](../project-harness.md)在审查提交中的内容；[前轮验收](2026-11-14-codex-native-embedding.md)只证明其已覆盖场景，不能替代本轮新增检查。

## 版本与隔离

CLI **0.147.0**，安装 SDK **0.2.2-rc.2**，系统 Node.js **24.15.0**；本次重算已安装应用 app.asar SHA256 为 `1535941c163698d68a0cf45dd06e1ce1a18a308108d9b84076074f35a6e9c39d`，与用于组件测试的提取包一致。浏览器视口固定 **1920×1080 CSS**。

真实 CLI 探针均用独立临时 cwd、CODEX_HOME、合成密钥和本地 Responses/MCP。受控 stdio 探针使用当前协议结构；SDK 探针使用真实 ReactLoopAgent、Session 和 UserQuestionService。没有重载实际 DSH、调用真实第三方模型、操作业务文件或发送消息。非法请求只发给隔离子进程中的测试 relay。

## Standards

共 **5 项**：3 项 P1、2 项 P2。未发现需要单列的代码气味。

1. **P1 — 原生正常清理被当成用户停止。** `src/dsh-codex-bridge.ts:219` 将所有 `ASK_ABORTED` 都映射为 `agent.cancel({kind:"user"})`。`src/codex-harness.ts:150,205` 在成功完成或 `serverRequest/resolved` 时本会正常撤销尚未回答的交互。真实 SDK＋受控 RPC 证明，两种无用户动作的清理都会使 DSH 回合变成 aborted；成功答复未写成 DSH 最终消息。违反“只有父线程…completed…构成正常结束”的契约。证据：`.runtime/codex-compat-audit/standards/resolved-interaction/result.json`、`.runtime/codex-compat-audit/standards/completed-interaction/result.json`。
2. **P1 — 未鉴权非法 URL 可令承载 relay 的进程退出。** `src/codex-relay.ts:16` 在鉴权及 try/catch 之前解析不可信 URL。原始请求 `GET http://[` 令隔离 Node 进程以 `ERR_INVALID_URL`、exit 1 退出。安装 SDK 的 profile 启动及 fatal handler 也会在未处理 rejection 后退出进程。违反 Home 约定“在外部输入、文件和网络边界校验数据”。这是回环本机请求边界；未攻击正在运行的 DSH，实际宿主退出行为由 SDK 源码核对。证据：`.runtime/codex-compat-audit/standards/relay-malformed-probe.json`。
3. **P1 — 秘密输入降级为明文并进入持久草稿。** `src/codex-interactions.ts:12–15` 丢弃原生 `isSecret` 和 `isOther`。实际 SDK 使用普通 textarea，草稿按 `dsh.user-questions.drafts.v1` 持久化；因此秘密答案失去原生保密呈现，禁止自由回答的题目也仍显示自定义入口。违反“完整保留 Codex 原生能力”。使用的是 `SYNTHETIC_SECRET` 合成值。证据：`.runtime/codex-compat-audit/standards/interactions-probe.json`，并核对安装包 QuestionComposer/草稿存储实现。
4. **P2 — 网络审批缺少被批准对象及权限范围。** `src/codex-interactions.ts:22` 只展示 reason/command/cwd/grantRoot，忽略 `networkApprovalContext`、`additionalPermissions`。合法网络请求在 command/cwd/reason 为空时显示空详情，用户看不到目标 host/protocol。违反原生审批呈现契约。证据：同一 `interactions-probe.json` 的 network 项。
5. **P2 — 任意结构化表单未被完整编码和校验。** `src/codex-interactions.ts:44–48,86` 把 `openai/form` 的任意 schema 当扁平 primitive 表单。嵌套对象填写合法 JSON 仍被当字符串反复拒绝；只在 allOf 内定义属性时直接 accept `{}`，没有按 schema 校验。违反“按原生 schema 校验后才返回 accept”和“未知结构化交互保留 JSON 响应入口”。此项由本机 schema＋适配器探针确认；普通 MCP 试发该模式被 CLI 自身拒绝，不能据此声称普通 MCP 联调也复现。证据：同一 `interactions-probe.json` 的 nested/schemaWithoutTopProperties 项。

## Spec

共 **3 项**：1 项 P1、2 项 P2。未发现独立未授权范围扩张。

1. **P1 — 早期停止仍可能提交并执行原生工具。** `src/codex-harness.ts:252–268` 在等待 `threadReady` 后未复查取消；`:158–162` 提前设置 `cancelling`，取得 turnId 后再次取消直接返回。违反“停止按钮使用 turn/interrupt”。真实 CLI 在持久化等待期间收到停止后，仍执行 `exec_command` 写入临时 `ran-after-stop.txt` 并返回 done；受控延迟 ack 场景同样记录零次 interrupt。证据：`.runtime/codex-compat-audit/spec/real-cancel-before-submit/evidence.json`、`.runtime/codex-compat-audit/spec/cancel-admission/evidence.json`。
2. **P2 — 父回合切提供方会串改仍运行的原生子线程。** `src/codex-harness.ts:249` 更新整个会话共用的 relay；`src/codex-relay.ts:33–45,78` 不区分原生线程。违反“运行中保持该回合的快照”与子线程独立交互要求。真实 CLI 父回合由 A 切至同容量 B 后，旧子线程的 `model=fixture-a` 请求发往 B，并携带合成的 B 凭据。证据：`.runtime/codex-compat-audit/spec/real-background-route/evidence.json`。
3. **P2 — Codex 切回 DSH 后项目新模型未应用。** `src/dsh-codex-bridge.ts:38–43` 仅在选择 Codex 时更新模型，`src/workbench.ts:488–490` 只保存项目设置。违反“普通项目对话在下一次输入时采用项目配置”。实际 SDK 驱动验证 Codex A → DSH B → Codex C 时，中间 DSH 回合仍请求 A。往返历史补入已确认正常，不报历史丢失。证据：`.runtime/codex-compat-audit/spec/project-route-switch/evidence.json`。

## 原生渲染补测

另确认 **2 项 P2**。通过真实安装包 Session/registry/assembler/ChatFlow/AssistantNodeView/ToolCallTree 渲染合成原生协议记录。计划完成项作阳性对照可正常显示，页面无脚本异常或横向溢出。

| 编号 | 缺口与依据 | 实际观察 |
| --- | --- | --- |
| UI-1 | 计划与 MCP 进度未完整映射。`src/codex-mirror.ts:25–26` 丢弃无 itemId 的 turn/plan/updated；`src/codex-chat-state.ts:14–26` 未消费 item/plan/delta 与 item/mcpToolCall/progress。 | 计划草稿保持空白，完成后才显示；计划进度通知未生成 item 记录；MCP 运行卡存在，但具体进度文本缺失。 |
| UI-2 | MCP 图片只作为 JSON 文本展示。`src/codex-chat-client.ts:59,88` 把 result 序列化到 text 内容，未投影成原生图像内容。 | 工具卡显示 image/png 和编码数据，实际 img 数为 0。CLI 向模型转交图片的既有合约仍通过；此项是界面呈现缺口。 |

证据：`.runtime/codex-compat-audit/ui-state-probe.json`、`.runtime/verification/work-surface/native-chat-audit-results.json` 和同目录 `native-audit-*.png`。已人工查看截图。原生协议依据为本机生成 schema；[官方 App Server 文档](https://learn.chatgpt.com/docs/app-server)也分别定义计划增量、计划更新及 MCP 工具进度事件。

## 当前覆盖矩阵

| 能力/场景 | 本轮结果 | 证据层级 |
| --- | --- | --- |
| 项目添加/设置、Responses 模型筛选和保存 | PASS | 1920×1080 模拟业务界面，生产构建 |
| 原生工具目录、shell/文件修改、纯文本 skill 入口 | PASS | 真实 CLI＋临时项目＋合成 API；与直接 CLI 目录对照 |
| MCP 文本/图片进入模型、会话授权、扁平表单多选/可选值/默认值 | PASS | 真实 CLI＋本地双向 MCP；适配器与既有单测 |
| 终端跨回合、进程恢复、checkpoint fork、同 ID 新会话隔离 | PASS | 真实 CLI、真实 SDK、受控 RPC 各按既有合约覆盖 |
| 运行中 Steer 与 ACK 前持久保留、上传文件、9 图及 offloaded | PASS | 实际 DSH driver＋真实 CLI＋合成数据 |
| 已取得 turnId 后的普通停止、显式拒绝并结束审批 | PASS | 实际 SDK/CLI 既有合约 |
| 提交前/待 ack 窗口停止 | FAIL | SPEC-1 |
| 原生交互自动清理、秘密字段、网络批准范围 | FAIL | Standards 第1、3、4项 |
| 同容量提供方切换期间的后台原生子线程 | FAIL | SPEC-2，真实 CLI |
| Codex/DSH 来回切换的模型归属 | FAIL | SPEC-3，实际 SDK |
| 普通过程说明/命令/最终答复的五阶段顺序与去重 | PASS | 实际原生组件浏览器，verbose/standard |
| 原生计划/MCP 进度及工具图片预览 | FAIL | UI-1、UI-2，实际原生组件浏览器 |
| 不同容量模型在活动线程中热切换 | 已知限制 | CLI 0.147.0 下前置拦截并要求新会话，原终端保留 |
| Responses/compact 载荷透传 | PASS（转接边界） | 既有单测；不代表真实第三方压缩协议已联调 |
| openai/form 任意 schema | FAIL（协议/适配器层） | 普通 MCP 端到端触发未成立，按上文限定 |
| 真正第三方网关、实际桌面重载、长期运行及其他版本 | 未执行 | 不以隔离模型或组件测试替代 |

## 复现与变更范围

```sh
npm test
npm run build
npm run test:copy
node --import tsx tests/codex-native-runtime-contract.mjs
node --import tsx tests/dsh-codex-contract.mjs
node --import tsx tests/codex-chat-audit-fixture.ts
FIXTURE_NATIVE_CHAT=1 FIXTURE_CONTROLLER=1 FIXTURE_PORT=4332 npm run test:browser
# 另一终端，使用安装了 Playwright 的 Python：
python tests/work_surface_browser.py --native-chat-only --base-url http://127.0.0.1:4332
python tests/work_surface_browser.py --native-chat-audit-only --base-url http://127.0.0.1:4332
python tests/work_surface_browser.py --project-harness-only --base-url http://127.0.0.1:4332
```

审查新增可复用的协议记录生成器及既有浏览器入口的 audit 参数；`AUDIT_COMPLETE` 表示观测完成，gaps=true 表示确认缺口。没有修改 src 下的执行实现或原生 CLI。原始日志及隔离探针在 `.runtime/codex-compat-audit/`，既有合约产物在 `.runtime/native-chat-compat/`，截图在 `.runtime/verification/work-surface/`。本轮只检查与记录，以上十项仍待实现修复。

两轴计数：Standards **5 项（最高 P1）**；Spec **3 项（最高 P1）**；另有渲染补测 **2 项 P2**。合计 **4 项 P1、6 项 P2**。
