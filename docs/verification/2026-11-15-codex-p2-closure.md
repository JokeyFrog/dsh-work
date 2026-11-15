---
status: evidence
updated: 2026-11-15
---
# Codex 两项 P2 修正与收敛

[落地复查](2026-11-15-codex-landing-audit.md)保留的两项 P2 已完成修正，并通过原复现边界、相邻协议用法及原生组件交互验证。基线为 develop `16acf93f11e91fa99c7fcf5539ca935bfc42d258`，任务分支 `codex/codex-p2-closure-20261115`。历史报告保留原版本事实，当前契约见[执行底座](../project-harness.md)。

## 修正与验收

| 问题 | 实现与实际结果 | 状态 |
| --- | --- | --- |
| 省略 isOther 的默认值错误 | [问题编码](../../src/codex-question.ts)只把显式 true 编码为可自由回答；[宿主适配](../../src/codex-interactions.ts)同样按原问题判断，省略/false 均拒绝封闭题的自定义答案。允许的选项、显式 true 的自定义答案和无选项的纯文本/秘密问题均正常。 | CLOSED |
| dependentRequired 表单无法完整填写 | `openai/form` 允许任意 schema，因此统一呈现完整 JSON 输入，不再按属性名猜测字段。校验仍使用原始 schema 和对应 draft 的 Ajv；错误可修正后重新提交。普通 MCP `form` 的类型化字段、枚举、多选及默认值继续沿用原逻辑。 | CLOSED |

新增永久回归在 `tests/codex-boundaries.test.ts`。修正前，新增两项均失败（原六项通过）；修正后 **8/8 PASS**。表单覆盖 draft 2020-12 的 dependentRequired、draft-07 的 dependencies，以及 required 引用 properties 外字段三种合法输入；缺 target 时拒绝，完整 `{source,target}` 修正后 accept。没有以不断追加 schema 关键字的方式限制 `openai/form` 的填写范围。

## 原生组件交互

通过既有 `tests/work_surface_browser.py --native-chat-audit-only` 和安装包真实组件验证，浏览器固定 **1920×1080 CSS**：

- 显式 false 和省略 isOther 的两组封闭题均没有自由输入；显式 true 的题目提供“其他回答”，自定义值正常提交。
- 秘密回答仍为 password 输入，不访问持久草稿 store；重挂载、关闭和提交清空，浏览器存储不含合成秘密。
- `openai/form` 直接调用当前适配器，问题经真实 PendingQuestion/waterfall 交给原生 QuestionComposer。先输入缺 target 的 JSON，界面显示原 schema 校验错误；再补齐 target，实际返回 `{action:"accept",content:{source:"fixture-source",target:"fixture-target"}}`。
- 计划增量、计划更新、MCP 进度和图片四项 gaps 均为 false；普通聊天五阶段顺序及去重、项目底座配置仍通过，pageErrors=[]。

已人工查看 `native-questions-secret.png` 和 `native-form-json.png`。截图和浏览器 JSON 位于 `.runtime/verification/work-surface/`；`secretQuestion.omittedIsOtherClosed`、`explicitIsOtherOpen`、`arbitraryForm.missingPropertyRejected`、`completeJsonAccepted` 均为 true。

此表单证据是**当前协议适配器＋原生 SDK 组件交互**，没有扩大为普通 MCP 服务端端到端触发 `openai/form`；CLI 0.147.0 下该触发边界与前轮一致。

## 原生能力回归

执行实现仅改动问题编码和交互适配两个模块的上述判断。Codex app-server、工具循环、会话进程、模型 relay、权限策略和原生请求载荷没有改动。

| 检查 | 结果 |
| --- | --- |
| `npm test` | **943/943 PASS** |
| `npm run build`、`npm run test:copy` | 类型检查、打包及文案检查 PASS |
| `tests/codex-native-runtime-contract.mjs` | CLI 工具目录与直接原生启动一致；shell、文件修改、skills、MCP 图片/类型表单/会话授权、跨轮终端、resume/fork、默认 effort PASS |
| `tests/dsh-codex-contract.mjs` | 实际 SDK driver 的原生执行、Steer/ACK 持久化、文件/9 图/offloaded、审批取消、辅助旁路、冻结派发及停止 PASS |
| `tests/dsh-interaction-contract.ts`（分别传 resolved、completed） | 最终消息保留，零次误 interrupt |
| `tests/codex-background-contract.mjs` | 真实 CLI 父线程切提供方，后台子线程快照保持 PASS |
| 原生聊天、审查场景、项目底座浏览器三入口 | PASS |

原生执行由 Codex 完整负责；本次没有增删其工具或替换其执行/审批流程。

## 环境与复现

Node.js **24.15.0**、Codex CLI **0.147.0**、DSH SDK **0.2.2-rc.2**。安装 app.asar SHA256 重算为 `1535941c163698d68a0cf45dd06e1ce1a18a308108d9b84076074f35a6e9c39d`，与用于测试的提取包来源一致。使用合成密钥、本地 Responses/MCP 和独立临时 cwd/CODEX_HOME。

```sh
npm test
npm run build
npm run test:copy
node --import tsx tests/codex-native-runtime-contract.mjs
node --import tsx tests/dsh-codex-contract.mjs
node --import tsx tests/dsh-interaction-contract.ts resolved
node --import tsx tests/dsh-interaction-contract.ts completed
node --import tsx tests/codex-background-contract.mjs
node --import tsx tests/codex-chat-audit-fixture.ts
FIXTURE_NATIVE_CHAT=1 FIXTURE_CONTROLLER=1 FIXTURE_PORT=4336 npm run test:browser
# 另一终端，使用已安装 Playwright 的 Python：
python tests/work_surface_browser.py --native-chat-only --base-url http://127.0.0.1:4336
python tests/work_surface_browser.py --native-chat-audit-only --base-url http://127.0.0.1:4336
python tests/work_surface_browser.py --project-harness-only --base-url http://127.0.0.1:4336
```

新增前后对照日志为 `.runtime/p2-closure/boundaries-before.log` 和 `boundaries-after.log`，其余原始日志同目录。CodeGraph 重建、严格审计、导出及 Home worktree 绑定按交付流程核对。

本次收敛范围为两项已确认的 P2。桌面重载、真实第三方网关和长期运行仍按独立验收边界处理；本次没有切换插件安装链接、调用真实业务模型或发送消息。
