---
status: evidence
updated: 2026-11-14
---
# Codex 与 DSH 原生聊天兼容审查

结论：普通文本、Markdown 最终答复和工具卡已能复用原生渲染，但当前实现尚未完整适配原生聊天。共确认 **6 类兼容缺口**，涉及过程消息、运行中纠偏、结束回合信号、文件附件、PTC 图片和历史图片预算。本轮只审查并更正能力记录，未修改业务实现。

## 范围与证据等级

- 审查固定范围为 `git diff e9a3287372bdc20a397124c56c3d443f9700eb03...d540b5d0be6337ceb1aa6f14953cfd1c400a9e7f`，对应实现提交 `31131ae45a7bb7dc289846b5dc290ce0f1742158` 和已合入的 [!83](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/83)。需求来自本次用户指令及[项目执行底座契约](../project-harness.md)：派发任务、手动新建和继续对话均使用项目选择的 Codex，模型继续使用 DSH 已配置的第三方 Responses API。
- 从当前安装的 `/Applications/DeepSeek Harness.app/Contents/Resources/app.asar` 只读提取 SDK，版本 **0.2.2-rc.2**；包 SHA-256 为 `1535941c163698d68a0cf45dd06e1ce1a18a308108d9b84076074f35a6e9c39d`。本机 Codex CLI 为 **0.147.0**，项目测试使用 Node.js **24.15.0**。
- 渲染探针使用真实 CLI、真实 SDK Session/工具执行器及合成回环 Responses 服务。把其事件和流帧送入安装包的 `ClientAssistantStream`、`ConversationNodeAssembler`、原生聊天节点定义，再用原生 `ChatFlow`、`AssistantNodeView`、`ToolCallTree`、Markdown 和 UI primitives 渲染。组件读取使用隔离数据绑定，未启动完整原生桌面会话。
- 浏览器通过项目既有 `tests/browser-fixture.ts` 和 `tests/work_surface_browser.py` 入口的临时审查开关执行，视口固定 **1920×1080 CSS**。探针、临时入口补丁和原始结果分别保存在 `.runtime/native-chat-audit/`、`.runtime/native-standards-review/`、`.runtime/spec-native-chat/`；截图及 DOM 结果保存在 `.runtime/verification/work-surface/native-chat-audit.png`、`native-chat-audit-results.json`。临时入口已恢复，SDK、截图和原始响应不纳入版本控制。
- 本轮未重载正在运行的 DSH，未访问真实第三方模型网关，未执行真实业务工具或审批操作。合成 CLI 探针与原生组件隔离渲染的结论分别标明，不将其视为桌面全流程验收。

## 原生渲染复现

**[P2] 过程说明被最终答复替换，答复在收尾时改变位置。** [桥接器](../../src/dsh-codex-bridge.ts)第 202–218 行把所有 Codex `agentMessage` 增量写入同一个 `index: 0`，完成时再以最终文本覆盖该块；消息完成回调为空，未保留每条消息及其阶段边界。

合成模型依次输出“先读取 README，再汇总结果。”、一次 `read` 调用、含标题和行内代码的最终答复。为清楚观察步骤间状态，服务在过程说明和工具调用之间保留 120ms 间隔。真实 CLI 执行两次 Responses 请求、一次真实 SDK 工具调用；浏览器中的原生组件无页面异常，Markdown 标题、行内代码和工具卡断言通过，但同时复现：

| 时刻 | 原生投影顺序 | 聊天中可见内容 |
| --- | --- | --- |
| 工具完成、模型尚在生成 | `assistant-step @2.5` → `tool-call @3` | 过程说明、工具卡 |
| 最终消息已提交、Step 尚未关闭 | `assistant-step @2.5` → `tool-call @3` | 最终答复替换过程说明，暂时出现在工具前 |
| Step 关闭并退役流帧 | `tool-call @3` → `assistant-step @5` | 最终答复移到工具后 |
| 重新从持久事件打开历史 | `tool-call @3` → `assistant-step @5` | 只展示最终答复，过程说明不再作为消息出现 |

原生 `assistant-step` 为一整个 SDK Step 保留首个可见流帧的 anchor；本实现将 Codex 的多消息、多工具循环折叠进一个原生 Step，造成上述不一致。工具卡本身可由原生 `tool/call`、`tool/result` 事件生成，并未整体丢失。这里确认的是过程消息和生命周期映射问题。

原始证据为 `.runtime/native-chat-audit/evidence.json`、`probe.log` 及浏览器结果中的 `renderedOrder`。审查探针成功执行并检测到缺口，不能据此写成“原生聊天兼容通过”。修复需保留 Codex 消息/工具步骤边界，比较流式、完成收尾与重新打开历史三种状态。

## Standards

规范轴发现 3 项 P2 契约缺口；未发现值得单列的代码气味。规范依据为[项目执行底座](../project-harness.md)在审查基线中对原生输入、原图和工具审批语义的承诺。

1. **结束回合信号被丢弃。** `src/dsh-codex-bridge.ts:193–200` 未处理 `batch.concluded`。SDK `dsh-plan-mode/src/index.ts:334–341` 在用户关闭计划审批、准备自行回复时调用 `concludeTurn()`；原生 `dsh-agent-loop/src/agent.ts:603` 随即结束。隔离协议探针确认首个宿主工具返回 `concluded: true` 后，桥接仍执行第二个工具调用。这是回合控制失效；工具权限守卫仍是独立执行边界。
2. **PTC 工具图片没有交给模型。** `src/dsh-codex-bridge.ts:175–198` 只读取主工具结果图片，将 `additionalContexts` 原样 JSON 化。SDK `dsh-tool-executor-ptc/src/ptc.ts:612–619` 将嵌套截图等图片放入这些上下文，原生 loop 第 600–602 行将其注入下一步。探针确认图片读取次数和原生 inbox 插入次数均为零，Codex 收到 `images: []`。因此截图工具可执行、日志可显示，而本轮模型未收到图像。
3. **原生文件上传缺少可读路径。** `src/dsh-codex-bridge.ts:263` 直接序列化文件引用，绕过 SDK `dsh-llm/src/index.ts:1115–1118` 的文件投影。SDK `content.ts:144–158` 约定文件对模型的表示应包含保存副本的只读路径；引用只有摘要、名称和大小。用户上传 TXT/PDF 后，Codex 无法按原生附件句柄直接读取。SDK 已提供 `llm.fileRequestText()`。

证据：`.runtime/native-standards-review/concluded-result.json`、`context-result.json`。这些是实际桥接/runner 配合合成 app-server 和宿主工具结果的隔离探针，未点击真实计划审批。

## Spec

需求轴发现 3 项 P2 缺口；未发现独立范围扩张。下列契约引文来自审查基线，当前文档已补充本次发现。

1. **运行中纠偏延迟到整个 Codex 回合结束。** 契约要求“原生输入…仍由 DSH 管理”。原生 SDK `dsh-agent-loop/lib/index.js:582–584、755–811` 在模型/工具步骤之间消费 `next-step`；桥接 `src/dsh-codex-bridge.ts:21–34` 只更新模型，`src/codex-harness.ts:409` 仅提交一次 `turn/start`，未转发 `turn/steer`。探针在首个 Read(A) 后将“不要再读取 A，改为读取 B”插入真实 Session 的 next-step 并触发 inbox handler，第二个工具仍读 A，纠偏仍待消费。
2. **非图片附件丢失可读地址。** 契约要求提供“完整可见历史”。桥接 `src/dsh-codex-bridge.ts:263` 将 `type: file` 原样序列化，绕过原生 `dsh-llm/lib/index.js:2445–2446` 的附件路径投影。探针对照原生 `projectFilesToText`：原生输入有只读文件路径，Codex 输入只有 `attachmentId/name/bytes`。此项与规范轴第 3 项是同一个实现缺口。
3. **图片配额错误作用于整段历史，并重新加载已卸载图片。** 契约要求“图片沿用宿主…大小额度检查”。桥接第 246–258 行忽略 `offloaded`，第 274–279 行将全历史限制为 8 个图片块；原生 `dsh-llm-pi-ai/lib/index.js:1264–1275、1414–1429` 会去重、跳过卸载图片并按路由预算处理。历史累计 9 个图片块后，即使本轮输入纯文字也被拒绝；同一附件重复出现也计数。探针还确认已 offload 的旧图仍被桥接解码。

证据：`.runtime/spec-native-chat/compat-results.json`、`compat-probe.mjs`。纠偏使用真实 Session、实际桥接和 runner、合成 Codex stdio；文件和图片使用实际桥接及 SDK 投影函数，不能替代桌面交互验收。

两轴计数：Standards **3 项**，最严重项为结束回合信号失效（P2）；Spec **3 项**，最严重项为运行中纠偏未转发（P2）。加上原生渲染复现并对重复文件问题去重，共 **6 类**。

## 回归与后续验收

| 检查 | 实际结果 |
| --- | --- |
| `npm test` | 922 项通过，0 失败；日志 `unit-tests.log`。 |
| `npm run build` | 类型检查和构建通过；日志 `project-build.log`。 |
| `knowledge.mjs audit --strict-all` / `export` | 通过，0 阻断引用、0 本地缺口；文档图已导出。 |
| Home `check_projects.py --checkout` | 本任务工作区绑定检查通过。 |
| 原生组件浏览器探针 | 1920×1080，0 页面异常；Markdown/工具卡断言通过，并确认过程文本覆盖和顺序变化。 |

上述命令日志位于 `.runtime/native-chat-audit/`。本轮未改变生产代码。此前的[底座验收](2026-11-14-project-codex-harness.md)仍是普通续聊、工具守卫、取消信号和模型转接等隔离检查的历史证据，其浏览器 shell 使用替代原生组件，不能覆盖本报告发现的原生事件和渲染缺口。

另已核对当前桌面后端实际通过 Electron Node 模式启动；同一安装版可执行程序在该模式下提供 `process.resourcesPath`，因此未将“所有桌面实例均因资源路径缺失而无法启用桥接”的猜测列入缺口。

修复后至少重跑：多条过程说明与多工具交错、流式到历史回放、运行中 Steer、计划审批取消后零后续工具调用、TXT/PDF 上传、PTC 截图、超过 8 张历史图片及 offloaded 图片续聊。再在实际 DSH 会话中核验输入、停止、审批、附件和刷新恢复，并用所选第三方 Responses 网关完成一次真实对话。
