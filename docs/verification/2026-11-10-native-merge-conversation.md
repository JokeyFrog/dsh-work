---
status: evidence
updated: 2026-11-10
---
# DSH 原生项目合入对话与改动说明

适用版本：amr-test-work 0.2.0，沿用 DSH 0.2.1-rc.5 的项目会话边界。本次为本地实现和验证，没有重载真实宿主或对业务 MR 执行合入。

## 修正与范围

原“同意合入”调用平台合入写 API，绕过了用户期望的项目对话，截图显示该路径收到 HTTP 405。本次完整删除该直接写入路径，保留 origin、URL、分支与源 SHA 的只读校验；改为通过现有 Host.start 在已打开的目标 workspaceId 下创建普通 DSH 对话，使用项目执行模型并传递本次获批版本。

确认记录在提交提示前持久化 sessionId；重复请求和重启只观察同一会话，启动结果不明不自动重发。原对话尚未结束时，即使源分支变化也禁止再次确认；对话结束仍需要平台合入提交和实际版本本地检查。项目关闭、目标变化、暂停和旧版本确认均保留原有阻断。旧确认记录不删除、不自动重放。

确认窗口显示当前 PR/MR 标题与描述的五行、最多 700 字符摘录，标明来源，缺失时明确提示查看 PR/MR，版本更新不展示旧说明。该说明是便于审查的来源摘录，不能替代完整差异审查。

## 本地验证

| 命令 | 结果 |
| --- | --- |
| `node --import tsx --test --test-name-pattern='merge confirmation creates' tests/todo-actions.test.ts`（修正前） | FAIL：预期创建一个 DSH 对话，实际为 0；准确复现原路径绕过会话。 |
| `node --import tsx --test tests/merge-command.test.ts tests/todo-actions.test.ts` | PASS；GitLab/GitHub 只读版本校验、单一会话、精确目标和实际合入版本检查。 |
| `node --import tsx --test tests/pull-request-tracking.test.ts tests/todo-actions.test.ts` | PASS，20 项；新增摘要来源/边界、项目关闭、审查失效、重启不重复派发以及对话完成不冒充合入。 |
| `pnpm build`、`pnpm typecheck` | PASS。 |
| `pnpm test` | PASS，455 项。首次全量运行一项既有 core 测试在清理临时目录时出现 ENOTEMPTY，复跑通过，未修改该测试。 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`node scripts/codegraph/bootstrap.mjs` | PASS，代码与文档索引已刷新，本地引用缺口为 0。 |
| `FIXTURE_PORT=4324 FIXTURE_CONTROLLER=1 FIXTURE_MERGE=1 .runtime/ui-venv/bin/python .agents/skills/webapp-testing/scripts/with_server.py --server "pnpm test:browser" --port 4324 -- .runtime/ui-venv/bin/python tests/work_surface_browser.py --merge-confirmation-only` | PASS；桌面 1920×1080、窄屏 390×844，摘要、取消、失效确认、原生会话 ID、刷新后不重复派发、合入后原事项完成均通过，无页面异常。 |

浏览器入口原先确认后仍在“需我处理”筛选寻找已交办卡片，修正为切到“待处理”核对；属于测试定位更新。默认系统 Python 缺少 Playwright，改用仓库已有 `.runtime/ui-venv`。截图在 `.runtime/verification/work-surface/merge-confirmation-desktop.png` 和 `merge-confirmation-mobile.png`，均已人工视觉核对，无溢出或遮挡。全量测试日志在 `.runtime/merge-tests.log`。

## 验证边界与资料缺口

宿主会话创建/观察和托管平台读回使用隔离替身；真实 Git 工作副本完成实际合入版本验证测试。真实 DSH 未重载，真实业务会话及 MR 合入未执行。

仓库路由所述的集成规范入口（docs/integration-standard 下的 README）和本地检查入口（docs/development 下的 local-checks）当前不存在；本次复用现有 DshHost 会话边界、项目脚本和浏览器入口，未把缺失资料当作新的集成授权。GitLab 核对无打开的关联规划或待办 Issue，本次范围以用户请求为准。
