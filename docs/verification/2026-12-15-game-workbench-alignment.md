---
status: current
updated: 2026-12-15
---
# Codex CLI 对照检查与小游戏工作流验收

基线为 `dsh-work` 的 `92a8b223`。只读参考本机 `czj-home/repos/amr-test-work` 的工作树，检查时其 HEAD 为 `bd7c541a`，工作树另有本地变更。对照范围包括二进制选择、app-server、模型请求、DSH 会话、原生聊天组件、待办派发与结果验收。保留当前项目的游戏 MCP、原生提示词隔离、网络兼容处理和斜杠命令。未引入消息收发、OA 或参考项目的业务菜单。

## 接入差异和修复

| 检查项 | 原先的风险 | 当前行为与验证入口 |
| --- | --- | --- |
| CLI 与模型目录 | macOS 可能遗漏桌面端 CLI，冷启动超时后继续复用空指令 | 检测插件管理版本、桌面内置版本与 PATH，遵守指定路径。失败的原生指令探测可重试。用 `test:codex-protocol` 核对请求和通知名称，原生契约检查实际模型输入。 |
| 会话上下文 | 切换底座时隐式带入历史文字，工作目录变更后可能复用旧进程 | 切换只发送本轮输入。显式会话引用作为受限资料处理。复用进程时核对工作目录和执行配置。 |
| 长会话 | 旧进程长时间驻留，长消息重复投影，终端与子代理难以跟踪 | 对空闲客户端设数量和时间限制，保护活跃终端。复用聊天展示结果，补全回合耗时、子代理详情、终端输入与工具错误状态。 |
| 请求失败 | 长限流持续等待，普通请求与压缩失败难区分 | 429 等待超过 60 秒时结束对应等待。503 沿用可选重试并显示进度。两种 413 可检查原请求、已完成动作和未完成项，在新对话中编辑续聊草稿。 |
| 派发与验收 | 项目失效或模型不可用时仍可能排队，强制报告格式干扰任务正文 | 校验工作区和模型，提示未启动原因。直接提交任务，结束后单独提取并核验原文证据。提取重试不重复执行原任务。 |
| 游戏隔离 | 读取失败、筛选无结果或并行同步后可能展示旧游戏 | 用项目和工程路径定位任务与跳转。检查选中项、同步快照、凭据归属和待办去重范围。 |
| 发行决策 | 开发版上传、体验版、网页试玩与微信上线易混淆 | 分列开发版、体验版、微信审核和线上版本，附来源与时间。将真机验收与构建时间对照，保留缺失指标，生成可编辑的复测与复盘任务。 |

## 本地验证结果

- `npm run build` 含类型检查，`npm run test:copy` 通过。加载本机 DSH SDK 后 `npm test` 共 1,274 项，通过 1,273 项，失败 0 项。跳过 1 项，涉及两套独立 Work 目录、真实 Panel 和文件节点。
- macOS 上的 Codex CLI 0.147.0 和 0.177.4 均通过协议名称检查、真实 DSH SDK 会话契约和原生运行契约。用临时工程与本地 Responses 测试服务检查模型切换、冷恢复、文件及图片、技能、MCP、审批、跨轮终端、503 恢复与两类 413。协议名称检查不涵盖所有字段的语义。
- 12 组 Chromium 流程通过。工作台覆盖工坊与游戏中心、发行与运营、待办默认视图及时间筛选、主控配置、项目底座和任务报告。原生聊天覆盖回放、顶栏、运行设置、模型选择和会话 CLI 切换。发行页检查了浅色、深色和 390px 窄栏。截图存放在本机 `.runtime/verification/work-surface/`。
- 浏览器使用隔离数据和构建产物。没有改动在用的 DSH profile，没有使用生产模型、真实微信凭据或外部发布服务。真实手机预览、上传开发版、设置体验版、提审、上线、线上运营数据和 Windows 实机仍需分别验收。

## 复现

在插件仓库根目录准备 Node.js 依赖，将 `DSH_SDK` 指向 DSH SDK 的 `node_modules` 目录。示例采用本机相邻仓库已有的 SDK，CLI 路径可替换。

```sh
npm ci
export DSH_SDK="$PWD/../czj-home/repos/amr-test-work/.runtime/dsh-sdk/dsh/node_modules"
npm run build
npm test
npm run test:copy
desktop="/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex"
npm run test:codex-protocol -- "$HOME/.local/bin/codex" "$desktop"
AMR_CODEX_BIN="$HOME/.local/bin/codex" npm run test:codex
AMR_CODEX_BIN="$desktop" npm run test:codex
```

在同一环境启动隔离浏览器服务。原生聊天回放依赖 `test:codex` 生成的本机测试记录。先启动工作台，再用另一个终端运行对应的 Python 循环。停止该服务后可用相同端口启动原生聊天服务。

```sh
FIXTURE_CONTROLLER=1 FIXTURE_PORT=4324 npm run test:browser
# 原生聊天回放
FIXTURE_NATIVE_CHAT=1 FIXTURE_CONTROLLER=1 FIXTURE_PORT=4324 npm run test:browser
```

在已安装 Playwright 和 Chromium 的 Python 环境分别执行两组检查。

```sh
for scenario in game-studio todo-default todo-age todo-time controller-settings project-harness worker-report
do
  python3 tests/work_surface_browser.py --base-url http://127.0.0.1:4324 "--${scenario}-only" || break
done

for scenario in native-chat-audit codex-header codex-runtime codex-model conversation-cli
do
  python3 tests/work_surface_browser.py --base-url http://127.0.0.1:4324 "--${scenario}-only" || break
done
```
