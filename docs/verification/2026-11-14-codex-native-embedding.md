---
status: evidence
updated: 2026-11-14
---
# Codex 原生嵌入与聊天适配验收

用户要求补齐[前次审查](2026-11-14-codex-native-chat-compatibility.md)的六类缺口，并确认完整保留 Codex 原生 shell、文件修改、skills/MCP 和审批。最终以[当前契约](../project-harness.md)为准：官方 app-server 独立拥有执行，DSH 负责入口、模型路由与展示。

基线 `d52b27f42abf472433852569a3ad74c6bed43465`；任务分支 `codex/codex-native-chat-compat-20261114`。提交与合入结果以 Git/MR 为准。本机 CLI **0.147.0**，安装包 DSH SDK **0.2.2-rc.2**，Node.js **24.15.0**，DSH app.asar SHA256 `1535941c163698d68a0cf45dd06e1ce1a18a308108d9b84076074f35a6e9c39d`。临时配置、MCP、模型响应和项目文件均为隔离合成数据。

## 六类缺口的结果

| 原缺口 | 最终行为与证据 |
| --- | --- |
| 过程消息覆盖、收尾跳位与重放丢失 | 按原生 item 建立固定行。实际 SDK ChatFlow/AssistantNodeView/工具卡与 Markdown 在 live、最终块抵达但尚未结束、settled、closed、replay 五种状态保留“说明 → 工具 → 最终答复”顺序，最终标题及代码只出现一次；verbose/standard 均通过。 |
| 运行中纠偏延迟 | 实际 DSH ReactLoopAgent 在 Codex 原生命令运行时插入“改读 B”，下一次模型请求已包含纠偏，随后真实读取 B，next-step 队列为空。暂停在准入前重放实际 inbox 事件仍保留输入；延迟回执至原生完成附近，DSH 完成等待原子落盘。 |
| DSH `concluded` 被丢弃 | 混合工具执行路径退出 Codex 分支。真实 CLI 原生命令审批选择“拒绝并结束本轮”后 DSH 回合 aborted，模型仅请求一次，未创建命令标记文件。 |
| 上传文件无地址 | 实际 SDK 文件句柄包含上传副本宿主路径，真实 CLI `exec_command` 读取并将文件内容交给模型。 |
| PTC 附加图片丢失 | Codex 不再依赖 DSH PTC。真实原生 MCP 返回文本和有效 PNG，下一次原生 Responses 输入同时包含文本结果与图片。 |
| 八图限制及 offloaded 重读 | 同一输入九张有效 PNG 正常完成，随后纯文字不重新读取历史图片；offloaded 输入只保留句柄。使用 SDK 路由尺寸/大小投影。 |

## 原生能力与执行边界

`tests/codex-native-runtime-contract.mjs` 调用真实 CLI 和本地合成 Responses/MCP，验证原生 exec、文件修改、显式 skill 正文装载、MCP 文本/图片、MCP 会话审批、终端跨回合保留、进程重启后的 thread/resume，以及按原生回合边界 fork。使用仅文本 $skill 的实际入口，未依赖测试专用 skill 输入。真实 MCP 双向 elicitation 多选返回数组；原生默认/关闭/恢复思考等级均通过，恢复后保持原终端。跨容量切换在调用前被拒绝，随后原终端继续可用。另直接启动官方 CLI、绕过全部插件代码，以相同配置比较模型请求中的原生工具目录，逐项相同。

`tests/dsh-codex-contract.mjs` 编译并运行安装包真实 ReactLoopAgent、inbox projection、AgentRegistry、UserQuestionService、SessionStore 和 SDK 标记，连接真实 CLI。除上表外验证未标记与辅助调用透传、项目切回 DSH、派发底座冻结、用户停止，以及线程映射不含 DSH 模型密钥。DSH 工具守卫在整个 Codex 合约中未被调用。

`tests/codex-native-state.test.ts` 使用可控 stdio 协议，验证子线程完成不抢父结果、父完成不撤销子线程交互、旧控制句柄不能取消下一轮、同 ID 重建的 DSH 会话不继承旧线程或旧事件、原生环境保持、展示异常不结束 CLI，以及审批规则对象和权限 scope 原样返回；MCP 带标题枚举、多选数组、可选字段省略、默认值和非法数值修正也通过。

## 浏览器与复现

浏览器仍由仓库 `tests/work_surface_browser.py` 启动，固定 **1920×1080 CSS**。`tests/native-chat-fixture.mjs` 从当前安装包提取 frontend staticModules、真实 UI 源码与样式，只移除桌面启动入口。它使用实际 registry、assembler、ClientAssistantStream、ChatFlow、AssistantNodeView、ToolCallTree 和 Markdown；真实 SDK/CLI 合约生成的 durable/frame 轨迹作为输入。没有替代版 Markdown 或聊天流组件。

```sh
npm test
npm run build
npm run test:copy
node --import tsx tests/codex-native-runtime-contract.mjs
node --import tsx tests/dsh-codex-contract.mjs
FIXTURE_NATIVE_CHAT=1 FIXTURE_CONTROLLER=1 FIXTURE_PORT=4328 npm run test:browser
# 在另一终端使用已安装 Playwright 的 Python：
python tests/work_surface_browser.py --native-chat-only --base-url http://127.0.0.1:4328
python tests/work_surface_browser.py --project-harness-only --base-url http://127.0.0.1:4328
```

完整单测 **928/928**、构建（含类型检查）和文案检查通过。

原始结果保存在忽略目录 `.runtime/native-chat-compat/`：`native-runtime-results.json`、`native-sdk-results.json`、`native-evidence.json`、`native-tool-catalog.json` 及构建/单测日志。浏览器结果和截图在 `.runtime/verification/work-surface/native-chat-results.json`、`native-chat-verbose.png`、`native-chat-standard.png`，并人工检查截图。

## 复核后的补充修复

规范轴确认 MCP 数组表单映射缺口；需求轴确认 Steer 准入前的持久移除、同一 MCP 表单缺口，以及持久线程的容量/effort 黏滞问题。分别以类型保留与 schema 校验、准入后的原子记录、原生 effort 恢复及容量切换前置拦截修复。浏览器还增加最终块到达与 frame.end 之间的窗口，复现并修正该时刻的重复最终答复。

真实 CLI 对 thread/resume 和 config reload 的隔离探针确认：已加载线程不能热改容量。该场景要求新建对话，原进程及终端保留；没有以重启线程换取容量更新。探针原文位于忽略的 `.runtime/spec-native-compat/`。

## 验证范围

本轮完成插件实现、真实 CLI 的合成协议验证、安装包原生 driver 与真实组件浏览器验证。尚未重载正在运行的 DSH、调用真实第三方网关或发送业务消息。其他 CLI/SDK 版本、第三方网关对原生压缩及全部工具类型的支持、完整桌面生命周期和长期运行仍需在实际环境验收；这些边界不以合成验证代替。
