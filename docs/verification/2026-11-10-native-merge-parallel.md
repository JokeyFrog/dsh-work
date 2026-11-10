---
status: evidence
updated: 2026-11-10
---
# 原生合入分支调整、并行与 develop 整合

适用于 amr-test-work 0.2.0、DSH 0.2.1-rc.5。本轮将事项执行中修复 2e2b4b7 与用户新增的分支调整/并行要求整合到 origin/develop 的 ca2f76f 基线，在独立开发工作区验证；未重启 DSH、未修改真实事项、未重新派发失败对话或合入真实业务 MR。

## 取证与修改

只读核对失败的 Excel 合入对话最终答复：origin、MR、源提交与权限核对通过，唯一冲突是生成的文档快照；旧提示要求“只允许合入此提交”，所以对话将必要的快照重建与冲突解决提交视为未授权并停止。宿主以普通原生项目会话启动，没有自动代码交付的 Git 工具限制；问题出在提示的任务范围。另一个已确认事项直到该对话结束才启动，与项目级队列互斥一致。

先补实际确认路由回归：旧提示不包含冲突解决授权，测试失败；同项目第一条会话仍运行时确认第二个分支，实际仅启动 1 条、期望 2 条，测试失败。

- [原生合入队列](../../src/project-merge-queue.ts)改为按事项登记活跃任务；同项目不同事项可并行，其他事项的普通执行不阻塞合入。同事项活跃会话、结果不明的执行和重启后的观察继续去重。独立版本验证本来使用独立工作副本，继续保留实际合入提交与检查回执约束。
- 合入提示以获批提交作为审查基线，允许本事项必要的源分支更新、目标分支同步、合并/变基、冲突解决、生成文件重建及相应提交推送。要求独立工作副本，写入前读取最新远端并处理非快进；普通冲突不要求再次确认。身份、权限、审查与需求范围不符时仍停止；不强推、不覆盖其他工作、不部署或发信。
- [确认窗口](../../web/todo-row.tsx)显示审查基线，说明必要分支调整、冲突解决和并行权限。[当前契约](../controller-progression.md#人工确认合入与合入后验证)同步更新，不更改启动前的原始版本复核。
- develop 冲突处理中保留明确本人动作、显式 owner 筛选、五类概览分区、后台检查与反馈投递状态。新增合入阶段行，排队静止、真实运行时播放动作；已启动旧版本会话不触发重复审查。

## 本地验证

以下在 `.runtime/worktrees/todo-execution-develop-20261110` 运行，浏览器使用主仓库已有的 `.runtime/ui-venv/bin/python` 与项目[服务器管理入口](../../.agents/skills/webapp-testing/scripts/with_server.py)。

| 命令 | 结果 |
| --- | --- |
| `node --import tsx --test --test-name-pattern='merge confirmation creates\|different approved merge' tests/todo-actions.test.ts`（修正前） | FAIL：旧提示未允许冲突解决；同项目第二个已确认分支未启动（1 ≠ 2）。 |
| `node --import tsx --test tests/todo-actions.test.ts tests/work-progress.test.ts tests/todo-status.test.ts tests/merge-command.test.ts` | PASS，32 项；原生会话授权、同项目两任务并行、普通其他事项不阻塞、重启及重叠 tick 不重复派发、版本与验收边界。 |
| `pnpm build` | PASS，包含类型检查和完整本地构建。 |
| `node --import tsx --test --test-concurrency=1 tests/*.test.ts tests/*.test.mjs` | PASS，496 项，无跳过；日志 `.runtime/todo-execution-develop-final-tests.log`。整合新增要求前 495 项也通过；未重复执行存在已知临时目录清理竞态的并行全量入口。 |
| `FIXTURE_PORT=4326 FIXTURE_CONTROLLER=1 FIXTURE_MERGE=1 /Users/czj/Documents/hikdev/amr-test-work/.runtime/ui-venv/bin/python .agents/skills/webapp-testing/scripts/with_server.py --server 'pnpm test:browser' --port 4326 -- /Users/czj/Documents/hikdev/amr-test-work/.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4326 --merge-confirmation-only` | PASS；分支调整/并行说明、取消、版本失效、原生会话、执行中分类、刷新与实际验证完成。 |
| 同一浏览器入口，`FIXTURE_PORT=4327 FIXTURE_CONTROLLER=1`、`--port 4327`、`--base-url http://127.0.0.1:4327 --todo-default-only` | PASS；develop 明确本人动作、旧积压不放大、默认入口、显式筛选和项目范围。 |
| 同一浏览器入口，`FIXTURE_PORT=4328 FIXTURE_CONTROLLER=1`、`--port 4328`、`--base-url http://127.0.0.1:4328 --message-polish-only` | PASS，3 组；合入排队计数但静止、普通 worker 与合入会话分别驱动动作、发送中动作保留、结束/错误/减少动态效果停止动画。 |
| 同一浏览器入口，`FIXTURE_PORT=4329 FIXTURE_CONTROLLER=1 FIXTURE_MESSAGE_EXPERIENCE=1`、`--port 4329`、`--base-url http://127.0.0.1:4329 --message-experience-only` | PASS，9 组；保留 develop 的多项后台复核、五类悬停卡职责、本人动作入口及嵌入导航、配置切换和运行状态。 |
| `node scripts/codegraph/bootstrap.mjs`、`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export` | 补齐下述本地官方程序后 PASS，代码索引和文档图已刷新，本地引用缺口为 0。 |

资料索引首次初始化发现独立工作区未带 Git 忽略的官方认证程序，引用审计失败；按[上游摘要](../../vendor/PROVENANCE.md)核对后，从主仓库复制原始 Mac/Windows 程序到同路径并再次校验摘要，仅补齐本地验证工作区，不执行认证、不切换安装或运行配置。

确认窗口与执行中列表的 1920×1080、390×844 截图已人工复核，无溢出、遮挡或无法访问的操作。截图位于该工作区 `.runtime/verification/work-surface/merge-confirmation-desktop.png`、`merge-confirmation-mobile.png`、`merge-execution-desktop.png`、`merge-execution-mobile.png`。

## 验证边界

原生会话启动和托管平台读回在本地使用替身；真实仓库工作副本测试仍核对实际合入版本。提示授权正确、任务可并行，不代表真实模型一定能解决每项业务语义冲突。本轮未重载宿主，不修改已存在对话的原提示，不重试失败 MR；真实生效及业务合入结果待后续授权验收。

合入提交以包含本报告的 Git 合并记录为准，保留 develop 的当前部署事实。资料审计、文档图与代码索引按项目入口刷新。
