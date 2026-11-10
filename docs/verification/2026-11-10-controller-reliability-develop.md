---
status: evidence
updated: 2026-11-10
---
# 主控可靠性修复合入 develop 与本机重载

结论：PASS（分支合入、发布重载、数据保留及原澄清事项成功进入下一步调查）。业务修改、验收及 PR 交付尚在主控后续流程内，本记录不将调查启动写成业务完成。

## 授权与版本

用户明确要求“分支合入develop并重载dsh”，随后要求“触发那条澄清事项继续推进到下一步”。本次使用原待办、原答案及平台“继续调查”操作，不重填答案、不创建替代事项、不手动发送外部消息。

- 修复分支：`codex/controller-closure` / `47ab38a7b08e667595e5692d2f03004eb53c572d`。
- 合入前远端 develop：`6abc0d40a32aed1e9507b8a5102ed83ed58e0d85`。
- 集成分支：`codex/merge-controller-reliability-develop-20261110`。
- 合并提交及真实发布源：`4122430ccaec1c242fe15ab3c401195bda236643`，已推送 origin/develop。
- 安装目录：`.runtime/releases/4122430ccaec/`，干净的 detached 发布 worktree；DSH / SDK 保留 0.2.2-rc.1，插件版本仍为 0.2.0。

合并时保留 develop 现有独立消息/复核并发、30 分钟截止时间、通知与并行合入流程。在 publish/serial 边界内接入事项副本校验，失败后保留原 review 的回归通过；文档事实保留已部署版本记录，文档图重新生成。没有以旧功能分支覆盖 develop。

## 构建与隔离检查

| 命令 | 结果 |
|---|---|
| 合并工作树 `pnpm test` | PASS：539 项，0 失败 |
| 合并工作树及选定发布 worktree `pnpm build` | PASS：类型检查、宿主和客户端构建 |
| 安装 Electron 以 `ELECTRON_RUN_AS_NODE=1` 执行 `tests/dsh-controller-contract.mjs` | PASS：真实 AgentModel、压缩/续接、上下文、模型目录和 Responses 参数，模型为合成 |
| 同一入口执行 `tests/dsh-channel-contract.mjs`、`tests/dsh-image-contract.mjs`、`tests/dsh-plugin-contract.mjs` | PASS：会话、原图、bundle 注册/单实例及保留边界；不调用真实联系人 |
| 在发布目录实际调用 `getVendorBinaryPath()`、`execVendor(['login','--help'])` | PASS：官方 macOS 程序存在、可执行、退出码 0；SHA256 与来源记录一致 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all`、`export`、`node scripts/codegraph/bootstrap.mjs`，`git diff --check` | PASS |

官方认证二进制由原安装目录补齐；Git 忽略文件不会随 worktree 自动出现。45 个运行文件的摘要与源提交绑定，涵盖 lib、dist、agent、assets、CLI、包声明、锁文件及 bundle 补丁。详见 Git 忽略的 `.runtime/environment-operations/controller-reliability-20261110/artifacts.json`。

## 真实重载与保留

确认没有 queued/running/unknown worker 后正常退出 DSH，旧主/宿主 PID 6052/6232 均退出。停机备份 hikwork、sessions 和 desktop profile，保留符号链接及原发布目录；旧 lib/dist/agent 在发布构建前单独备份。证据目录 0700，敏感副本文件 0600；未清理备份或重置数据。

核对原安装链接精确指向 `.runtime/releases/5f059bc/` 后原子切换，再运行 `pnpm run install:dsh`。从官方应用入口启动后，新主/宿主 PID 为 61078/61103，启动时间约 15:10:43/44。真实原生插件详情显示启用、来源指向新发布目录，**共 1 个组件、1 个运行中**。Work 页面与 OA 登录状态可用。

| 保留对象 | 停机前 | 重载核对 |
|---|---:|---|
| 项目 | 6 | 原 ID 全部存在 |
| 待办 | 163 | 原 ID 全部存在 |
| 执行记录 | 41 | 全部存在，接续后新增 1 次调查 |
| 消息 | 4674 | 原 ID 全部存在 |
| 回复记录 | 37 | 原 ID 全部存在，后台新增已复核推荐 |
| 原生会话持久文件 | 1037 | 1035 份字节不变，2 份保留原字节前缀追加；无缺失或重写 |
| 工作/表达记忆 | 5 | 原 ID 全部保留 |

profile 的 package.json 除预期插件依赖路径外一致，cordis.patch.yml 逐字一致；模型、认证和其他配置未调整。启动后原 maintenanceError 清除，模型接口旧错误未再阻塞初始化；背景整理已恢复，新产生 1 条已独立复核的推荐回复。未手动给真实联系人发送验收消息。

## 原澄清事项接续

目标为“复制的参数输入报文按每个对象一行输出”。此前 14:39:08.650 的答案保留，原失败任务也保留；没有覆盖历史回执。

15:12:00.085，通过原卡片“继续调查”创建新执行 `6dd006c8-5d31-47bd-9dd3-82d60307a20d`，对应原生会话 `session-e902a0c1-95bf-445c-9002-50bb9de9ce5f`。状态从 failed 进入 running/investigating，sessionId 已落盘、run.error 为空。实际界面显示已读取文件并搜索代码、1 轮 6 步；可见回复明确先核对用户答复指向的代码路径，工具范围为 read/glob/grep。此为真实模型调查，不是只创建空会话或合成状态。

## 边界与回滚

本次未手动派发其他事项、未更换模型/凭据、未合入原业务事项 PR、未部署业务服务。原任务仍在调查，其实现、业务复测和 PR 结果不属于已通过项。后台另有一次“关闭或重开缺少已读取的消息证据”的模型结果被安全拒绝；该项仍按原来源校验退避，不属于 SDK 旧接口故障，也未阻止目标调查。不得据本次验收声称所有积压或语义问题已解决。

旧版本 `.runtime/releases/5f059bc/`、旧构建和停机备份均保留；未执行回滚。需要回滚时先正常退出并保留新增记录，不能用停机备份覆盖此次接续产生的业务数据。原始清单、授权、摘要、启动与保留核对存于上述忽略的证据目录。
