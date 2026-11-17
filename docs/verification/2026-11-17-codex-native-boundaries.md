---
status: evidence
updated: 2026-11-17
---
# Codex 纯驱动边界与五项问题修复

基线为已核实的远端 develop `2a9da313bd26f342bf0641abd3e9b0bea528eee7`，任务分支 `codex/codex-native-boundaries-20261117`。本轮按用户授权修复[审查报告](../analysis/2026-11-17-codex-simplicity-audit.md)的 F1–F5，并提交合入；未发布或重载桌面安装。

## 修复与证据

| 项目 | 修正 | 验证 |
| --- | --- | --- |
| F1 记忆配置阻断 | Codex 从对话输入入口接管，绕过 DSH 记忆绑定；无关任务上下文和 DSH 工具守卫不再为 Codex 装配 | 实际 MemoryTools 对损坏配置仍抛 JSON 错误；同配置下完整 DSH Host → Codex CLI 对话完成 |
| F2 Work 报告格式丢失 | 仅显式 Work 任务把验收格式放入业务输入，普通 Codex 原文不变 | 真实 Host.start → DSH Agent I/O → CLI → 合成 Responses → Host.observe → readProgressionReport 返回 ready；普通输入无标记 |
| F3 宿主准备与压缩 | 删除模型流接管；对话适配只负责输入队列、状态和持久渲染记录 | 实际 SDK 的工具解析、提示装配及 BasicCompactionEngine 前置/模型切换检查对 Codex 均为零；DSH 自身仍执行检查；CLI 来回切换回合编号唯一 |
| F4 错误诊断丢失 | 保留原生错误字段、回退等待头和请求标识，脱敏且有界；透传原生 RPC/回合错误，记录异常退出 stderr；SSE 断连不混入 JSON | 429 code/type/Retry-After/request-id 保留且认证值不泄露；真实 CLI 直连与转接的 400 context_length_exceeded 错误事件、失败终态完全一致 |
| F5 子代理与媒体缺口 | 正确识别 collabAgentToolCall、按子线程展示结果/过程；补齐 imageView 和 imageGeneration 图片；原生错误/重试可见 | 真实 DSH 组件的合成事件回放：协作、子代理结果、查看/生成/MCP 图片、诊断、计划、MCP 进度均可见；图片解码成功且无 base64 正文；原生问题表单仍通过 |

## 执行记录

环境：macOS arm64、Node 24.15.0、官方 Codex CLI 0.147.0、已提取 DSH SDK 0.2.2-rc.2。所有模型服务均为隔离合成服务，未发送业务消息或调用真实业务模型。

- `npm test`：1153 项通过。新增 Work 结果契约、错误语义、原生事件重放与本地图片回归；原有模型选择测试改为验证输入入口，DSH 模型流不再被拦截。
- `npm run build`：类型检查、宿主、客户端和界面构建通过。
- `tests/dsh-codex-contract.mjs <SDK>`：完整 DSH Host/真实 Agent 和 CLI 联调通过，覆盖 21 次请求。原生技能、项目规则、文件与九图、权限、Steer、取消、模型保持、切换、线程保持，以及 F1/F2/F3。
- `tests/codex-native-runtime-contract.mjs`：原生工具目录、文件修改、技能、MCP 图片/类型表单、审批、fork/resume、终端跨回合、effort 与上下文容量切换保护通过。
- 真实 CLI 直连/转接错误对照：`error-differential.json` 中两路 error / turn/completed 等价。CLI 将该合成错误归为 `other`，未宣称改变 CLI 的错误分类或强制压缩行为。
- 浏览器使用项目统一入口 `tests/work_surface_browser.py`，1920×1080，实际提取的 DSH 组件；`--native-chat-only`、`--native-chat-audit-only`、`--codex-runtime-only` 覆盖实时/终态/刷新回放、去重、媒体/子代理/错误和既有统计/设置。截图已目视复核。
- CodeGraph bootstrap、严格文档审计与文档图导出用于记录本次源码与契约。任务开始时无当前 worktree 索引，诊断阶段定向读取源码。

原始证据位于忽略目录 `.runtime/native-chat-compat/`、`.runtime/codex-compat-audit/`、`.runtime/simplicity-audit/`、`.runtime/verification/work-surface/`，不提交含运行数据的原始日志。

## 合入前独立复核

### Standards

复核发现 1 项：JSON 转义的认证值不能按原始字符串替换。已改为对错误对象逐字符串脱敏，兼容嵌套 JSON 中的已转义认证值；含引号、反斜杠的 relay/原生错误回归通过。

### Spec

复核发现 4 项：保留队列的停止操作仍续跑、收尾微任务间隙丢唤醒、DSH 生成通知触发空回合/空 steer、超过 1 MiB 的完成事件被诊断截断丢弃。已同步保留取消控制器、区分取消前后唤醒、过滤通知进入原生 I/O，并只脱敏 error 字段而保留整个原生事件边界。真实 SDK/CLI 额外验证立即停止、保留队列停止、维护期间停止、确定性收尾唤醒及生成通知过滤；2 MiB 完成通知保留原生 turn ID 和 items。所有新增回归通过。

复核共 Standards 1 项、Spec 4 项，修复与回归后无遗留阻断。

## 兼容边界

DSH 当前没有注册第二个会话执行器的公共入口。本实现保留原 Agent 的 inbox、模型、作用域和生命周期，替换公共输入/取消/等待入口；不维护工具执行循环。唯一内部兼容点是闲置 DSH driver 的回合编号游标，输入时校验结构，真实 SDK 契约验证切回后不重复。DSH 升级须重新运行该契约。

本轮未部署桌面、未验收 Windows 实机、未运行真实模型的多代理或图片生成服务。媒体/协作事件采用 CLI 生成的协议定义和真实 DSH 组件验证；不把合成事件等同生产服务能力。
