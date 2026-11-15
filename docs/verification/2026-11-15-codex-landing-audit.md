---
status: evidence
updated: 2026-11-15
---
# Codex CLI 嵌入落地复查

结论：**代码主链路及前轮十个原始复现样例通过，原四项 P1 风险未再复现；仍有两项 P2 协议适配边界，本机安装尚未切到包含 Codex 的版本。** 当前不能把合入等同于桌面生效或全部协议能力完成验收。

审查固定为 develop `f9d5d4e0ff1725b62dabd54240d9600a33ab90c6`，对应 [MR !87](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/87)，差异为 `705e16550c4d0701f29713d17deee3f1224ea5c1...f9d5d4e0ff1725b62dabd54240d9600a33ab90c6`。实现提交为 `fd1e951`。规范与需求两轴独立检查；本次聚焦 Codex 嵌入，不对同一 MR 的主控常驻重构作完整审查。

规格以[项目执行底座](../project-harness.md)及用户要求为准：完整保留 Codex 原生 shell、文件修改、skills/MCP、审批、会话与压缩；DSH 负责 UI、会话入口及第三方 Responses 模型路由。[前轮再审](2026-11-14-codex-compatibility-recheck.md)和[修复验收](2026-11-15-always-on-codex-boundaries.md)分别保留其原始版本结论。

## Standards

新增边界发现 **2 项，最高 P2**；未发现需单列的代码气味。前轮 Standards-1、-2、-4 关闭；-3 的秘密输入及显式封闭选项已修复，但默认值边界仍在；-5 的 nested/allOf 原样例通过，任意 schema 的可填写性仍为部分适配。

1. **P2：省略 isOther 时默认值颠倒。** `src/codex-question.ts:5` 以 `isOther !== false` 编码，`src/codex-interactions.ts:23–24` 仅拒绝显式 false 的自定义答案。当前 CLI 0.147.0 生成的 ToolRequestUserInputParams schema 把该可选字段定义为 default=false。合法的省略字段、仅提供 A 选项的题目被编码为 other=true，适配器接受 `not-offered`。这违背契约中的封闭选项呈现及宿主校验要求。最小 question 为 `{id:"closed",header:"Closed",question:"Pick A",options:[{label:"A",description:"Offered choice"}]}`。
2. **P2：dependentRequired 表单无法完整填写。** `src/codex-interactions.ts:77,87–105` 的完整 JSON 分支未识别此约束。合法 schema 只在 properties 声明 source，同时要求 source 存在时必须有额外 target，并允许字符串 additionalProperties；适配器始终只提供 source 输入，用户无法提交 target。填写完整 JSON 也只成为 source 的字符串值，反复报缺 target，违背组合 schema 可用完整 JSON 修正的约定。请求 schema 和合法答案如下。

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "required": ["source"],
  "properties": {"source": {"type": "string"}},
  "dependentRequired": {"source": ["target"]},
  "additionalProperties": {"type": "string"}
}
```

合法 content 为 `{"source":"fixture-source","target":"fixture-target"}`，已通过 Ajv 校验。

两项均通过本机生成 schema 确认输入合法，并直接调用当前适配器复现；**没有观察到当前真实 CLI 触发这两个样例**。第二项为 `mcpServer/elicitation/request` 的 `mode:"openai/form"`，普通 MCP 的平面 schema 模式未端到端触发此分支。不得把协议兼容发现扩大为真实网关联调失败。

证据：`.runtime/landing-audit/standards/adapter-probe.json`、`dependent-required-request.json`、`schema/ToolRequestUserInputParams.json`（29–31 行为默认值，50–54 行为 required）、同目录探针及独立边界回归日志。

## Spec

**新增确凿偏差 0 项，前轮三项均关闭。** 未发现独立的未授权范围扩张。

- **早期停止**：`src/codex-harness.ts:261–282` 在准入等待后复查 abort，已提交但待 ACK 时记住停止意图并只发送一次 interrupt。独立真实 CLI 复跑得到 failed/提交前停止、requestCount=0、marker=null；没有 turn/start 或工具执行。待 ACK 窗口的永久回归通过。
- **后台路由快照**：`src/codex-relay.ts:50–59,104–106` 保留线程/回合快照及父回合继承。真实 CLI 父 A→B 后，既有子线程继续使用 A/model-A/合成 A 凭据；实际原生请求头包含父线程和父回合身份。迟到子线程及孙线程由边界回归覆盖。
- **切回 DSH 的项目模型**：`src/dsh-codex-bridge.ts:38–43` 对两种底座应用项目模型。独立实际 SDK driver 验证 Codex A→DSH B→Codex C，请求为 A/B/C，迁移输入仍保留 DSH 答复。

额外用真实原生 app-server 经当前 relay 执行 `thread/compact/start`，contextCompaction 正常 completed。合成提供方收到两次 `/v1/responses` 请求，其中压缩请求携带 `request_kind:"compaction"`；没有改写原生输入或转用 DSH 工具。此证据不代替真实第三方网关，也不声称当前 CLI 必然使用 `/responses/compact` 路径。

证据：`.runtime/landing-audit/spec/real-cancel-before-submit/evidence.json`、`project-route-switch/evidence.json`、`compact/evidence.json`；既有真实子线程合约产物及本轮 `.runtime/landing-audit/background.log`。

## 能力与渲染结果

| 检查 | 本轮结果 | 证据边界 |
| --- | --- | --- |
| 原生工具目录与直接 CLI 对照 | PASS，目录一致 | CLI 0.147.0，合成 Responses |
| shell、文件修改、skill、MCP 文本/图片/会话授权/类型表单 | PASS | 真实 CLI、临时项目、本地 MCP |
| 终端跨回合、resume、checkpoint fork、默认 effort 恢复 | PASS | 真实 CLI |
| Steer/ACK 持久化、上传文件、9 图、offloaded、辅助调用旁路、冻结派发 | PASS | 安装 SDK driver＋真实 CLI |
| 正常 resolved/completed 清理 | PASS，最终消息保留，零次误 interrupt | 安装 SDK＋受控 RPC |
| 非法回环 URL | PASS，未鉴权 403、鉴权后 400，relay 存活 | 原始 HTTP 请求的隔离回归 |
| 网络审批目标/协议/额外权限 | PASS | 适配器回归 |
| 秘密输入、显式 isOther=false、关闭/提交/重挂载清空 | PASS | 真实 PendingQuestion/原生 Button 组件；draft store 未访问，浏览器存储无合成秘密 |
| 普通聊天 verbose/standard 五阶段顺序和去重 | PASS | 原生 registry/assembler/ChatFlow/AssistantNodeView |
| 计划增量、计划更新、MCP 进度、MCP 栅格图片 | PASS，四项 gaps=false | 原生组件渲染合成有效事件，图片 naturalWidth>0 |
| 项目添加/设置、Responses 模型与底座/effort 保存恢复 | PASS | 1920×1080 CSS 业务界面 fixture |
| 省略 isOther、dependentRequired 任意表单 | FAIL（协议/适配器） | 见 Standards，两项均未观察真实 CLI 触发 |
| 真实第三方 API、桌面端到端、长期运行、其他版本/平台 | 未执行 | 不由合成 API 或组件测试替代 |

浏览器截图已人工查看，图片真实解码显示，秘密输入被遮蔽；页面无脚本异常或横向溢出。CLI→模型图片路径仍由原生 CLI 管理。已执行场景中未发现工具执行被转给 DSH 或原生工具目录被删减。

## 本机安装状态

2026-11-15 只读核对 `~/.dsh/profiles/desktop/node_modules/dsh-amr-test-work`，链接仍指向主克隆下 `.runtime/releases/38abd2e1e14a`，Git 提交为 `38abd2e1e14a74fccf111c3146a564d9ee7d23ca`。该目录不存在 Codex harness 源文件及对应构建模块。**当前插件安装链接没有落到本轮 Codex 实现版本**；不能从 develop 已合入推断正在运行的桌面已经支持此入口。本次没有切换链接或重载桌面。

这是一项安装来源核对，不是桌面运行实例的端到端调用证据。原安装目录、配置及业务数据保持原状。脱敏结果保存在 `.runtime/landing-audit/installed-plugin.json`。

## 环境、复现与交付范围

Node.js **24.15.0**、Codex CLI **0.147.0**、DSH SDK **0.2.2-rc.2**；安装 app.asar SHA256 重新核对为 `1535941c163698d68a0cf45dd06e1ce1a18a308108d9b84076074f35a6e9c39d`，与前轮提取包相同。浏览器固定 **1920×1080 CSS**。原生探针使用临时 cwd/CODEX_HOME、合成密钥及本地 API/MCP。

`npm test` **941/941 PASS**；`npm run build`、`npm run test:copy` PASS。实际重跑入口：

```sh
node --import tsx tests/codex-native-runtime-contract.mjs
node --import tsx tests/dsh-codex-contract.mjs
node --import tsx tests/dsh-interaction-contract.ts resolved
node --import tsx tests/dsh-interaction-contract.ts completed
node --import tsx tests/codex-background-contract.mjs
node --import tsx tests/codex-chat-audit-fixture.ts
FIXTURE_NATIVE_CHAT=1 FIXTURE_CONTROLLER=1 FIXTURE_PORT=4334 npm run test:browser
# 另一终端，使用已安装 Playwright 的 Python：
python tests/work_surface_browser.py --native-chat-only --base-url http://127.0.0.1:4334
python tests/work_surface_browser.py --native-chat-audit-only --base-url http://127.0.0.1:4334
python tests/work_surface_browser.py --project-harness-only --base-url http://127.0.0.1:4334
```

原始日志及新增探针在 `.runtime/landing-audit/`，合约产物在 `.runtime/native-chat-compat/`、`.runtime/always-on/`，截图与浏览器 JSON 在 `.runtime/verification/work-surface/`。本次只增加审查记录和能力边界说明，未修改运行实现，未调用真实业务模型或发送消息。部署、生效和真实网关联调仍为后续验收动作。

Standards：**2 项，最高 P2**；Spec：**0 项，无最高严重项**。前轮原始触发样例均通过，能力层的封闭选项默认值与任意 schema 两类边界仍为部分适配。
