---
status: evidence
updated: 2026-11-10
---
# 事项执行中分类与合入阶段验证

适用版本：amr-test-work 0.2.0、DSH 0.2.1-rc.5。本次仅本地实现、浏览器验收及真实持久状态的只读核对；没有重启 DSH、修改真实事项、重新派发或执行真实 MR 合入。

## 现象、取证与修正

用户已对两个分支确认合入，事项却没有出现在执行中。原待办筛选和概览仅识别 Todo.state=running；合入对话与合入后验证保留 tracking，因此即使对话在运行也被归入待处理。

先在已有真实确认路由的隔离浏览器流程中，将确认后的核对入口改为“执行中”：原版本失败，页面显示“暂无符合条件的待办事项”。同时增加双事项计数回归：一个排队、一个原生会话运行；修正前 runningTodos 实际为 0，断言期望为 1 时失败。

已排除确认未保存及单纯刷新问题：真实持久记录中的 Excel 事项已有 sent/running 原生会话，ilr_308 事项已有 queued 确认；二者同属一个项目，原队列会等待当前对话结束再启动下一项。按新规则只读投影，两项分别得到“执行中 / 合入执行中”和“执行中 / 合入排队中”。投影不代表运行宿主已经加载新版本。

[共享分类](../../src/work-progress.ts)将调查/实现、当前已确认合入的排队/启动/等待回执、尚未结束的合入对话、合入后待验证/验证中及自动重试计入执行中；待处理排除这些事项。未确认、拒绝、对话已结束但结果不明、验证失败及仅暂停等待的事项保留待处理。源提交变化不能隐藏原活跃对话；过期且尚未启动的确认不算执行中。暂停不隐藏已启动会话和运行中的验证。终态优先，不沿用历史活跃记录冒充执行中。

[卡片](../../web/todo-status.ts)显示具体阶段，[筛选](../../web/main.tsx)和[概览](../../web/work-overview.tsx)使用同一分类。执行中的业务分类包含排队，但像素角色仅在真实运行或本地验证时播放动作。内部 tracking 阶段与队列授权、精确版本确认及实际合入版本验收保持原契约，无需数据迁移。

## 验证命令与证据

| 命令 | 结果 |
| --- | --- |
| `node --import tsx --test tests/work-progress.test.ts`（修正前） | FAIL：原生合入会话遗漏，实际 runningTodos=0、期望 1。 |
| `node --import tsx --test tests/work-progress.test.ts tests/todo-status.test.ts tests/todo-actions.test.ts` | PASS，23 项；排队、双事项计数、实际确认路由、会话持久化、源提交变化、暂停、未知回执、拒绝、验证重试、失败及终态。 |
| `pnpm build` | PASS，包含类型检查和完整宿主/客户端构建。 |
| `pnpm test` | 首次 PASS，458 项；最终补验及一次并行复跑均为 457 PASS / 1 FAIL，既有 core 测试清理临时目录时报 ENOTEMPTY。保留失败，未改此范围外测试。日志为 `.runtime/todo-execution-tests.log`、`todo-execution-tests-enotempty.log` 和 `todo-execution-tests-enotempty-repeat.log`。 |
| `node --import tsx --test --test-name-pattern='restart resumes the saved message range' tests/core.test.ts` | PASS，1 项，单项无法复现清理失败。 |
| `node --import tsx --test --test-concurrency=1 tests/*.test.ts tests/*.test.mjs` | PASS，458 项，无跳过；串行全量日志 `.runtime/todo-execution-tests-serial.log`。 |
| `FIXTURE_PORT=4324 FIXTURE_CONTROLLER=1 FIXTURE_MERGE=1 .runtime/ui-venv/bin/python .agents/skills/webapp-testing/scripts/with_server.py --server 'pnpm test:browser' --port 4324 -- .runtime/ui-venv/bin/python tests/work_surface_browser.py --merge-confirmation-only` | 修正前 FAIL：确认后执行中列表缺失原事项；修正后 PASS，含桌面/窄屏、确认后进入执行中、待处理排除、刷新后保留及实际验证完成后进入本轮结束。 |
| `FIXTURE_PORT=4324 FIXTURE_CONTROLLER=1 .runtime/ui-venv/bin/python .agents/skills/webapp-testing/scripts/with_server.py --server 'pnpm test:browser' --port 4324 -- .runtime/ui-venv/bin/python tests/work_surface_browser.py --todo-default-only` | PASS，默认需我处理、无决策回退、显式待处理、项目范围、时间筛选、空列表及桌面/窄屏。 |
| `FIXTURE_PORT=4324 FIXTURE_CONTROLLER=1 .runtime/ui-venv/bin/python .agents/skills/webapp-testing/scripts/with_server.py --server 'pnpm test:browser' --port 4324 -- .runtime/ui-venv/bin/python tests/work_surface_browser.py --message-polish-only` | PASS，3 组检查；覆盖合入排队计数与静止、原生对话运行、完成与异常、减少动态效果及五档宽度。 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`node scripts/codegraph/bootstrap.mjs` | PASS，本地引用缺口为 0，代码索引与文档图已刷新。 |

桌面 1920×1080 与手机 390×844 的执行中截图已人工复核，无遮挡或横向溢出。证据：`.runtime/verification/work-surface/merge-execution-desktop.png`、`merge-execution-mobile.png`；只读状态摘要：`.runtime/verification/todo-execution/real-state-projection.json`。原始业务数据与凭据未写入仓库。

## 边界与未执行项

尚未正常重载真实 DSH，未验证两项真实会话的最终合入、实际版本检查或上线；本地检查不代表这些业务结果。并行全量测试的既有临时目录清理竞态仍存在，单项和串行通过不消除该缺口；同类 ENOTEMPTY 已在此前原生合入验收中记录。没有打开的关联 GitLab 规划/待办 Issue，范围以用户反馈为准。仓库指引提及的本地检查和集成规范入口当前缺失，本次沿用已有脚本、原生会话边界和隔离浏览器入口。

## develop 整合与后续授权

按用户要求，将 2e2b4b7 整合到 develop 的 ca2f76f 基线，保留 develop 的 ownerAction、显式 owner 筛选、工作概览职责分区、后台巡检与反馈投递动画。合入状态进入执行中，但合入异常不会绕过 develop 的明确本人动作判据；原生会话仍活跃且源提交已变化时，也不产生重复的合入审查要求。

用户随后明确允许合入对话调整分支和解决冲突，并要求同项目不同合入任务并行。本次一起实现与验证，496 项串行全量检查、构建及合入/默认入口/像素动态浏览器检查通过；详细命令与边界见[后续验收](2026-11-10-native-merge-parallel.md)。旧版“项目队列等待”的观察仅说明当时实现，本轮按事项去重并行。原生合入旧版已由其他部署重载的事实保留，本次分类和并行修复仍未加载真实 DSH。
