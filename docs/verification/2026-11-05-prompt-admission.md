---
status: current
updated: 2026-11-05
---
# 请求接收拒绝与运行状态修复

## 范围与取证

用户授权继续排查 prompt rejected、修复运行状态并升级本地 DSH；保留并行改动。在基于 ab1f3c2 的独立 worktree codex/fix-prompt-admission 实施。本次修复独立提交；主工作区并行的事项关闭能力由原任务完成提交后组合到独立发布目录，保留其代码、指令和已关闭状态，不覆盖原工作区。编码前没有打开的 GitLab 计划或 Issue；随后建立 Issue #2 并由 MR !3 关联关闭。验收依据为当前用户指令、持续推进与本机部署契约。AGENTS 引用的 docs/integration-standard/README.md 在此仓库不存在，使用当前 docs/environments/local-dsh.md 与实际安装 SDK 契约取证。

真实异常运行 a9f0bd06-07c8-40f9-b415-61be1324a38d 的会话只有创建、权限及模型选择事件，没有任务输入或工具执行。旧版先报告 prompt rejected 后仍被缓存 running，重载后为 unknown。旧日志未保存 SDK 内层 reason，因此不能恢复该次原始异常详情。

隔离测试直接调用已安装 DSH 0.2.1-rc.5 的 LocalAttachmentStore.admitPromptContent：旧代码传入内部 attachment 引用，SDK 从不存在的 data 字段解码，稳定抛 ERR_INVALID_ARG_TYPE / Received undefined。宿主 SessionCommandController.prompt 将该 TypeError 包装为 session/agent-busy / prompt rejected。模型不是接收失败的原因；此调用尚未进入模型。

## 修复

- 图片在创建会话前完成额度、能力与内容校验；提交公开会话接口时携带原图 Base64、mediaType、name 及来源 ID，SDK 转换为持久附件。
- 接收前为 queued；接收成功才进入 running，不能覆盖接收期间已经完成的终态。
- 拒绝和交接取消清除活动跟踪、持久化 failed 回执，保存 RemoteError 的 code/reason。存盘失败时保留失败缓存，不伪造运行；旧请求不自动重发。
- 独立发布 worktree 完整部署宿主、客户端、页面与 agent 指令，避免并行未提交指令污染运行版本。

## 本地验证

| 命令 | 结果 |
|---|---|
| node --import tsx --test tests/dsh-admission.test.ts（修复前） | RED：拒绝后错误返回 running |
| 已安装 Electron 执行 tests/dsh-image-contract.mjs（增加接收边界校验，修复前） | RED：Received undefined |
| node --import tsx --test tests/*.test.ts tests/*.test.mjs | PASS：285/285 |
| node node_modules/typescript/bin/tsc --noEmit && node scripts/build.mjs | PASS |
| ELECTRON_RUN_AS_NODE=1 已安装 Electron，tests/dsh-image-contract.mjs | PASS：原图真实接收/解码/持久化；旧格式仍按预期拒绝 |
| 同入口 tests/dsh-controller-contract.mjs | PASS |
| 同入口 tests/dsh-channel-contract.mjs | PASS |
| 同入口 tests/dsh-plugin-contract.mjs | PASS |

模型和通道使用隔离合成数据，无真实业务重放或联系人试发。新状态测试涵盖拒绝、重启、后续无关事件、接收等待、交接取消、快速完成。原始测试日志在独立 worktree 的 .runtime/；部署证据在主工作区 .runtime/environment-operations/prompt-admission-20261105/。

## 组合发布验证

并行任务已经将关闭/重开能力部署到本地；不能用旧基线构建回退这些行为。组合源码的 302/302 本地测试、类型检查、构建和四组已安装 SDK 契约均通过。已有异常状态的副本恢复演练通过：仅给已证实未接收的会话提供 failed 回执，现有 observeRuns/finishProgression 将 Run 和关联 Todo 准确收敛至失败，没有外部调用。

## 部署

待停机备份、选定提交部署和真实界面验收后补充。旧异常只在确认其原生会话没有任务输入且宿主退出后补写明确失败回执，依现有观察流程更新状态，不改写原会话或重派任务。
