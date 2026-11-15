---
status: evidence
updated: 2026-11-16
---
# Codex 桌面重载与 Grok 4.5 真实 API 验收

按用户“dsh桌面重载，用dsh中的grok4.5完成api验证，验证最近的优化内容”的授权，本机 DSH 已从固定提交 **191a4caf5965ceffa7fe371af18390bcc5a6352b** 正常重载。真实 Work 项目选择 Codex CLI 和 DSH 已配置的 **grok/grok-4.5**，原生文件读写、skills、同线程续聊及独立原生压缩均通过。结论适用于本机及本次模型路由；长期运行和真实业务通知另列边界。

## 发布来源与生效

| 项目 | 实际结果 |
| --- | --- |
| 源码 | develop 合并提交 191a4caf5965，包含 Codex 原生嵌入、两项 P2 收敛及主控常驻五项补强 |
| 发布前验收修正 | [MR !91](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/91)，12a181ebf8be；SDK 通道测试启动定时器从二个同步为三个，卸载仍须全部清空；生产实现未改动 |
| 固定发布目录 | 主克隆下 `.runtime/releases/191a4caf5965/`，detached、锁定且 Git 干净 |
| 安装 | desktop profile 的 dsh-amr-test-work 链接指向该发布；实际插件卡片启用，显示共 1 个、1 运行中 |
| 制品 | 43 个运行文件 SHA256 全部一致，安装 SDK 发现/启用及唯一实例检查通过 |
| 进程 | 正常退出旧主进程 14292、后端 14482 后启动原应用；新后端 5834，网页端口 51030；原生 Codex 父/子进程 24692/24693 属于该后端，两轮后仍保留 |
| 版本 | DSH / SDK **0.2.2-rc.2**，Codex CLI **0.147.0**，Node.js **24.15.0** |

应用为 `/Applications/DeepSeek Harness.app`。app.asar SHA256 为 `1535941c163698d68a0cf45dd06e1ce1a18a308108d9b84076074f35a6e9c39d`，SDK 测试提取包来自同一应用。没有更新或修改 Codex CLI。DSH 只提供会话、展示和 Responses 转接；工具执行、skills、线程及压缩均由原生 app-server 处理。

## 真实桌面对话

通过真实桌面添加专属临时工作区和 Work 项目，项目 ID 为 `8d27b947-ba73-41d8-92c5-17f2ae9c95b6`，目录名为 `dsh-grok45-191a4ca-5nie5qfi`。项目及实际模型选择均核对为 Codex CLI / Grok 4.5，未关联 Bot。临时目录仅含合成 README、AGENTS、验收 skill 及输出文件。

模型使用 DSH 中既有的 `openai-responses` 提供方，凭据引用 **GROK_API_KEY** 由宿主原生凭据服务解析。子进程使用带令牌的回环 Responses 入口；报告及原生配置不包含供应商密钥。

1. 首轮要求读取 README 并写入结果。原生自动注入 `dsh-grok-acceptance` skill，实际执行 shell 读取和写入，结果文件包含 `RELEASE_191A4CA` 与 `GROK45_API_OK`；桌面正常展示最终回复并完成。
2. 首轮结束后由验收程序追加新随机标记，续聊只要求读取文件末行，没有在提示中提供标记。原生命令再次读取文件，模型准确返回 `CONTINUATION_191A4CA_d66333a3`；追加内容未被改写，桌面正常完成并展示。

持久会话日志确认 **2 个 completed 回合、3 个 completed commandExecution 项**，两轮共用原生线程及保留的 app-server。此为对话回合数，未将其当作上游 API 请求数。

- 桌面对话：`API验收 191a4ca`。
- DSH 会话：`session-130ab9c8-513a-4180-955b-b5b46f5ed453`。
- 原生线程：`01a1dfea-b29f-71f1-90b8-0d9c92742a39`。

该项目、对话和合成文件保留供复核。全局默认模型经界面恢复为 **Lanz-Auto / High**，模型补丁文件与停机备份逐字节一致；同步恢复开启，paused=false。

## 真实原生压缩

使用同一 DSH Grok 4.5 配置、原生凭据服务和生产 Responses relay，在独立临时 cwd/CODEX_HOME 启动未修改的 CLI。正常模型回合 completed 后调用原生 `thread/compact/start`，返回 completed，原生 contextCompaction 项也 completed。该临时进程和目录已清理，未改动桌面验收线程。

这是实际第三方网关上的压缩成功证据；未额外验收压缩后的续聊。桌面正常续聊由上一节独立取证。

## 发布回归与最近优化

所有以下结果来自最终固定发布 191a4caf5965；SDK、CLI 和组件契约中的上游替身与上述真实 Grok 实测分开记录。

| 检查 | 结果与覆盖 |
| --- | --- |
| `npm test` | **954/954 PASS**；包括主控输入持久化、恢复代次、答复/投递分段及并发故障回归 |
| `npm run build`、`npm run test:copy` | 类型检查、构建、文案 PASS |
| 六项安装 SDK 契约 | plugin、controller、channel、image、memory、credentials 全部 PASS；通道实际三路定时器及卸载清理通过 |
| `tests/codex-native-runtime-contract.mjs` | 原生工具目录不变、shell/文件/skills、MCP 图片/表单/会话授权、跨轮终端、resume/fork、effort 恢复 PASS |
| `tests/dsh-codex-contract.mjs` | 实际 SDK driver 的原生执行、Steer/ACK、文件/图片、审批取消、辅助旁路及派发快照 PASS |
| `tests/dsh-interaction-contract.ts` | resolved、completed 两种模式分别 PASS；最终消息保留、误 interrupt 为零 |
| `tests/codex-background-contract.mjs` | 父线程切换路由后子线程提供方快照保持 PASS |
| 三个实际组件浏览器入口 | native-chat-only、native-chat-audit-only、project-harness-only 全部 PASS；1920×1080 CSS，pageErrors=[] |

浏览器再次覆盖 P2 的 isOther 省略/false/true、秘密输入和任意 JSON schema 的报错后修正提交，普通 MCP 类型化表单保持；计划增量、计划更新、MCP 图片、MCP 进度四项 gaps 均为 false。该证据使用本地合成事件和安装 SDK 的真实组件，并非声称 Grok 实际触发了全部交互类型。

## 保留、回滚与证据

正常退出并确认旧后端退出后保存完整 **3,599,769,600 字节**停机备份。核对原 **7 项目、214 待办、4031 消息、81 执行、43 回复**的全部 ID；其中 7 条自然到期消息在归档中保留完整原文。**2398 个原生日志前缀逐字节一致**，九份配置核对通过，模型、Bot 绑定及无关凭据保留。只新增一个专属验收项目及其会话。

主克隆的 `.runtime/environment-operations/codex-grok-20261115/` 保存 acceptance.json、api-acceptance.json、grok-native-compaction.json、preservation.json、release.json、artifacts.json、backup.json 和 stopped-backup.tar。原始记录仅位于忽略目录，目录 0700、文件 0600；其中可能含本机数据，不进入 Git。

最终发布目录的 `.runtime/grok-deployment/` 保存测试及 SDK/CLI/浏览器日志；截图和浏览器结构化结果在该发布的 `.runtime/verification/work-surface/`。通用环境命令的 deployment-record 仅记录 preflight，实际生效结论以上述桌面、进程、制品、真实 API 和 acceptance.json 为准。

旧发布 **38abd2e1e14a74fccf111c3146a564d9ee7d23ca**、全部其他发布及备份保留；未使用回滚。限定范围清理 dry-run 和 execute 均为零候选、零删除，未删除会话、缓存或业务数据。只停止本次拥有的浏览器 fixture，真实桌面 Codex 进程保留；最终验收通过后释放本任务部署锁。

本次没有主动派发真实业务 worker 或发送联系人验收消息，也未进行主控真实投递的故障注入、长期自然中断窗口及跨平台实机验收。这些边界不由本次 Grok 两轮对话或合成回归替代。
