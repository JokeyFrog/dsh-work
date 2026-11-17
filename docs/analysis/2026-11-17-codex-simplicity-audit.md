---
status: evidence
updated: 2026-11-17
---
# DSH / Codex 简洁性与接入完整性审查

## 结论与范围

用户要求纯 Codex 驱动，DSH 提供对话界面渲染，额外逻辑不影响 Codex 运行。审查固定在远端 develop `3135f9c8cd3acf04ef87fea5b666a70cb124da3c`，插件源码版本 0.3.5；2026-11-17 在 macOS arm64 / Node 24.15.0 / Codex CLI 0.147.0 / 已提取 DSH SDK 0.2.2-rc.2 执行。

**核心执行归属已正确，但还不能认定为纯展示外壳，也未达到完整接入。** 官方外部 CLI 的 app-server 执行工具和模型循环，插件未修改 CLI、未再实现工具执行循环。0.3.5 输入过滤已排除 DSH 生成规则/技能/提醒及旧历史包装；仍有 DSH 前置流程、自动任务结果协议和展示缺口需要处理。

本轮只记录审查结果，没有修改运行代码、安装或重载插件，没有调用真实业务模型或发送业务消息。任务 worktree 无代码索引，按工具指示定向读取当前源码；既有主克隆索引对应较早提交，不用于证明本轮代码状态。

## 已验证的主体链路

| 能力 | 本轮证据 |
| --- | --- |
| 原生执行与上下文 | 真实 CLI 的工具目录与直接启动基线一致；shell、文件修改、skill、MCP 及图片结果通过 |
| 用户输入 | 实际 DSH driver 的规则/技能/提醒过滤、原生 AGENTS 和显式技能发现、旧 DSH 历史排除通过 |
| 会话 | 同线程续聊、后台终端跨回合、恢复、按 checkpoint 分叉通过 |
| 交互 | 权限映射、审批取消、MCP 类型表单及会话授权、Steer 准入与中断通过 |
| 附件与统计 | 文件、九图、offloaded 图片、整轮 token 累计通过 |

输入、输出和线程的主要入口分别为 [codex-input](../../src/codex-input.ts)、[桥接器](../../src/dsh-codex-bridge.ts)、[harness](../../src/codex-harness.ts)、[事件镜像](../../src/codex-mirror.ts)与[客户端投影](../../src/codex-chat-client.ts)。使用 app-server 的路线符合[官方接入方式](https://developers.openai.com/codex/app-server/)；采用该接口不等于插件已经覆盖其全部事件。

## 尚未修正的发现

### F1 · P1：Codex 回合仍被无关 DSH 记忆配置阻断

[DshHost](../../src/dsh.ts)第 117–123 行先执行 `memoryTools.bind` 再调用后续 pre-step，普通 Codex 对话没有提前绕过。绑定逻辑在 [MemoryTools](../../src/memory-tools.ts)第 64–72 行解析 `.dsh/memory-center.json`，语法、版本或服务配置错误会直接抛出。

隔离复现：选定 Codex 的普通会话、有效账号及项目、一个损坏的 DSH 记忆配置即可在进入后续步骤前抛 `SyntaxError`；删除该文件后同一路径继续。该文件不是 Codex 原生配置，不能决定 Codex 能否接收用户输入。

建议在进入 DSH 记忆绑定、工具解析及提示构建前确定执行归属；Codex 使用自己的技能/MCP 发现。不能只在最终输入转换时过滤文本。

### F2 · P1：Work 自动派发结果协议被过滤，收尾契约未同步

[DshHost](../../src/dsh.ts)第 135–142 行按 `reportRequestId` 追加 `source.kind=amr-worker-report`，其中包含 `AMR_RESULT` 和结构化验收字段；[输入适配](../../src/codex-input.ts)第 20 行排除该来源。[自动推进](../../src/controller-progression.ts)第 240–251 行仍用 `amr-result` 发起任务，第 123–124 行仍强制要求结果标记；[报告修复](../../src/controller-followup.ts)第 152 行对没有该标记的代码交付直接跳过。

隔离复现真实 pre-step 与输入适配：宿主待发送消息含结果格式要求，Codex 实际 prompt 不含；自然语言完成答复被 `readProgressionReport` 拒绝。本轮未派发真实任务，因此不声称已观察到业务事项被卡住。

建议将业务验收协议移到 Work 明确的任务交接/独立验收层，并调整收尾读取；普通 Codex 对话保持原文。不要为恢复 Work 兼容而重新全量放行 DSH 生成消息。

### F3 · P2：DSH 原生压缩前置处理仍在 Codex 路径执行

[桥接器](../../src/dsh-codex-bridge.ts)第 42–43 行在 `llm/stream` 才接管；安装 SDK 的 `dsh-agent-loop/src/agent.ts` 第 298–303 行此前已解析 DSH tools、组装 systemPrompt、运行 pre-step。默认 bundle 挂载 `dsh-compaction-basic`；其 `src/index.ts` 第 157–177、183–206 行分别注册压力及模型切换压缩钩子，无 Codex 分支判断。插件 [DshHost](../../src/dsh.ts)第 142 行的局部返回只能绕过插件自己的调查预算分支，不能取消宿主其他钩子。

实际安装 SDK/driver 加载真实 BasicCompactionEngine 自动钩子，将摘要实现替换为计数器：共触发 18 次压力检查，其中 13 次已选 Codex；另有 1 次模型切换检查。该证据证明 DSH 处理链仍会进入，**没有测试长会话实际压缩、额外耗时或历史丢失**。源码显示达到压力门槛后可进入独立摘要流程，属于用户要求移除的重复职责。

建议为 Codex 建立更早的执行分流，使原生 Codex 独占上下文与压缩；DSH 会话日志只承担展示和恢复映射。

### F4 · P2：错误信息在转发和显示两层丢失

[Responses 转接](../../src/codex-relay.ts)第 74–78 行把所有非成功响应替换为通用 `server_error`，且错误分支不转发 Retry-After / request-id。[事件镜像](../../src/codex-mirror.ts)第 34–35 行丢弃没有 itemId 的原生 `error`；[harness](../../src/codex-harness.ts)第 231–235 行用固定失败文案替代 `turn.error`，第 250 行只排空 stderr。

回环服务返回的 `context_length_exceeded` 经转接后丢失 code/type/正文与两个诊断头。真实 CLI 直连/经转接对照中，两路均为 failed / `codexErrorInfo=other`，原错误细节仅直连保留。**本轮未证明该样例改变重试或自动压缩，不能据此声称这些机制已坏。** 已证明排查能力下降，用户难以区分具体模型/工具/配置问题。

建议保留协议错误分类、必要诊断头，并对正文定向脱敏；将原生 error、重试状态和 turn.error 显示为可读失败原因。展示失败仍不得中止 CLI。

### F5 · P2：子代理及部分原生媒体没有完整展示

[镜像](../../src/codex-mirror.ts)第 30–32 行保存子线程事件，但[客户端](../../src/codex-chat-client.ts)第 19–23 行将 subagent 记录归入 `buildViewNode: null`。本机 CLI 0.147.0 生成的协议中协作条目为 `collabAgentToolCall`，客户端第 101 行仅识别 `collabToolCall`，因此真实协作条目退回 JSON。`imageView/imageGeneration` 也转为 JSON，只有 [codexImages](../../src/codex-chat-state.ts)中的 MCP 栅格图有专门预览。

隔离投影确认子线程答复已存储但没有视图；协议名称由当前 CLI `generate-json-schema --experimental` 生成，不以在线最新协议推断旧版本。未进行本轮浏览器视觉验收或真实图像生成。

建议补齐子代理状态/结果、真实协作类型及图像文件的原生展示。未知事件继续保留可查看后备，不等同于完整的对话体验。

## 本机安装与配置边界

只读核对本机 desktop profile 的插件链接指向 `~/.dsh/hikwork/updates/release-0.3.4-1794901059297`，package 版本为 **0.3.4**。该安装包 `lib/index.js` 第 4378 行的旧 `codexInput` 只排除 system/developer，仍包装历史和 DSH 生成 user 消息。0.3.5 源码通过不能代表这个安装包已经生效；未核对正在运行进程的加载内容，也未检查用户 Windows 机器。旧原生线程中已写入的内容不会被新输入过滤追溯清除。

模型路由、权限菜单映射和 Windows Shell 选择也会显式影响运行参数，它们不是纯渲染。当前契约允许这些适配；如按本次目标继续简化，应保留明确用户选择及必要传输，把 Work 自动任务的范围/报告规则留在独立业务层。进程生命期、线程映射、Steer/停止、审批问答回传属于必要接入职责。

## 本轮验证与原始证据

- `npm test`：1149/1149；`npm run build`：类型及构建通过。
- `node --import tsx tests/dsh-codex-contract.mjs <安装 SDK node_modules>`：18 次合成请求通过；实际 CLI/SDK，非真实模型 API。
- `node --import tsx tests/codex-native-runtime-contract.mjs`：原生工具目录对照、文件、skill、MCP/图片/授权/表单、终端跨轮、resume/fork 通过。
- 补充隔离用例记录 F1/F2/F4/F5；实际 SDK 钩子计数记录 F3；真实 CLI 两路错误对照只确认诊断丢失。
- 原始文件位于任务 worktree 忽略的 `.runtime/simplicity-audit/`：`tests.log`、`build.log`、`dsh-driver.log`、`native-runtime.log`、`probes.ts`、`probes.json`、`error-differential.ts`、`error-differential.json`、`driver-compaction.mjs`、`driver-compaction.log` 及 `schema/`。安装 SDK 来自本机先前提取的 0.2.2-rc.2；未升级 SDK 或 CLI。

建议先修 F1/F2，再移除 F3 的宿主重复前置职责，补齐 F4/F5；随后用完整宿主插件组合而非仅桥接器做隔离回归，再验收目标 Windows 桌面。上述建议尚未实施。
