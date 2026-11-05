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

**PASS。** 修复提交 2364243 经 [MR !3](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/3) 合入 develop（db9a0d1），关联 [Issue #2](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/issues/2)。为保留本机已经启用的并行功能，发布分支 codex/dsh-prompt-admission-release 同时包含并行任务原提交 7f0decc；未将该并行分支直接合入 develop。

最终发布选择 d2bcf563e0f6c450b2c0a75b7dc27f2300042cd8。组合时并行任务最后调整了主控指令；32K 合成模型的 Unicode 测试超出预留指令后的真实预算。测试改为一致声明、使用 64K 合成模型预算，继续断言输入按字节超限、按 token 能装入。未修改生产容量门槛。最终提交完整 302/302 通过，类型检查、构建与四组安装 SDK 契约通过。

原生菜单退出并确认主进程、宿主均已停止后，备份 hikwork、sessions、完整 desktop profile 及旧 lib/dist/agent。保留符号链接，备份目录 0700、文件 0600。核对异常运行确实关联 3 条来源、其中 2 张图片；原生会话只有初始配置，没有用户输入、队列或执行事件。仅为该会话新增 failed 回执，保留原历史及请求 ID；没有主动重派。

安装链接从主工作区原子切换至 `.runtime/releases/d2bcf563/`，执行 `pnpm run install:dsh`。宿主、客户端、页面、指令、vendor、锁文件摘要一致。通过原入口重启 DSH，新主进程 62682，宿主 62706。原生插件列表 dsh-amr-test-work 已安装并启用；Work → Algo-Test-Platform → 执行记录明确显示“执行失败”“DSH 未接收该请求……本轮未执行”，不再显示运行中。真实持久 Run 和关联 Todo 均为 failed，错误类别为 execution。

前后均为 4 个项目、142 个待办、7 条执行记录，原 ID 全部保留。570 个既有会话文件均存在且原字节前缀一致；profile 仅插件依赖路径变更，其余已核对文件保持一致。两条并行任务关闭的事项仍为已关闭且保留重开按钮；主工作区仍在 7f0decc 且干净。原始摘要、备份与恢复证据见 `.runtime/environment-operations/prompt-admission-20261105/` 的 acceptance.json、installed-artifacts.json、repair-evidence.json 与 stopped-backup/。未重放真实业务请求、未以本次验收向联系人发信。
