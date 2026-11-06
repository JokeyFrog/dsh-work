---
status: evidence
updated: 2026-11-06
---
# 失败事项持续跟进与澄清入口验证

范围：amr-test-work 0.2.0 / `codex/controller-closure`。验收来源是用户提供的待办截图和本轮要求：两个需核对事项不能停留在只有暂停/关闭的状态；需要本人确认时必须有澄清入口。实施前核对了既有 Issue #1（已关闭，无开放待办 Issue），以当前生命周期和推进契约为准。

## 原因与修复

- 仓位编码事项的真实报告以数组填写 checks.evidence，sourceQuestions 使用 questionItems.sourceText，且 ready 同时含问题。旧解析拒绝报告，一次模型修复又因 503 失败，问题没有显示。现在在外部报告边界保留引用并归一格式，ready 带问题转为 needs_info；无需再次调用模型即可恢复具体问题。不会把这种报告标为验收通过，原报告不改写。
- Excel 重导事项曾被宿主拒绝接收，已落 failed 且没有 delivery。旧条件只允许调查阶段继续，新版本允许这一已结束执行先启动新的只读调查，保留失败记录及原 requestAction。unknown 继续禁止重派。
- 主控 clarify 在 failed 分支提前返回，前后端补充入口又只接受 pending。现在失败卡支持结构化问题及回答，原问题、回答及请求编号持久保存。验证/发布中的代码交付和在途执行不能通过回答绕过。主控指令明确要求需要业务决定时提交 clarify/questions/needsAttention，避免仅输出等待文案。

## 本地验证

- 红灯命令：`node --import tsx --test --test-name-pattern='failed execution exposes|report format variants' tests/todo-actions.test.ts`。修复前 0/2 通过：failed 丢弃问题，格式修复失败后仍为 failed；修复后通过。
- `pnpm test`：333/333 PASS，日志 `.runtime/clarification-all-tests.log`。包含原问题复现、回答后单次只读调查、原失败回执保留、来源措辞、报告恢复、旧问题拒绝、unknown 及交付状态屏障，既有合入与发布回归通过。
- `pnpm run typecheck`、`pnpm build`：PASS，构建日志 `.runtime/clarification-build.log`。
- 真实记录隔离重放：只读获取截图中两项 Todo/Run，克隆到内存；真实 Schema 报告转为 pending/waiting 并保留一个具体问题，真实 Excel 失败记录允许回答及只读调查，把克隆 run 改为 unknown 后两入口均被阻止。未写真实状态、未调用真实 worker 或外部消息。
- 浏览器使用既有 `tests/browser-fixture.ts`、`tests/work_surface_browser.py` 和 `.agents/skills/webapp-testing/scripts/with_server.py`，由 `.runtime/ui-venv/bin/python` 执行。新场景启动 `FIXTURE_CONTROLLER=1 FIXTURE_REVIEW_BLOCKERS=1 FIXTURE_PORT=4356 node --import tsx tests/browser-fixture.ts`，运行 `--base-url http://127.0.0.1:4356 --review-blockers-only`：PASS；真实 fixture API 提交失败事项回答，弹窗关闭，重载后原问题/回答仍在；1920×1080 与 390×844 无横向溢出、无页面错误。
- 同一入口另运行 `--todo-actions-only`（4357）及 `--lifecycle-review-only`（4358）：PASS。覆盖原卡片补充、失败重试保留草稿、状态变化禁提交、项目关联、交办/暂停、批量处理、键盘交互和 1920/1280/900/390 布局。日志 `.runtime/clarification-browser.log`、`.runtime/clarification-actions-browser.log`、`.runtime/clarification-lifecycle-browser.log`。
- 目视核对 `.runtime/verification/work-surface/review-blockers-desktop.png` 和 `review-blockers-mobile.png`：主卡显示回答澄清，另一卡显示继续调查/补充信息；窄屏问题和提交按钮完整。

## 边界

本轮未升级/重启真实 DSH，真实待办仍使用原安装版本；升级需按本机部署契约单独授权。模型是否每次都提出准确问题未作线上语义验收；已验证结构化问题的保存、显示和安全接续。未替用户批准协议发布、执行真实业务修复、合入或向联系人发信。

## 修改文件与知识检查

- 推进及报告：`src/controller-followup.ts`、`src/controller-progression.ts`、`src/todo-tracking.ts`。
- 回答接口及持久化：`src/project-http.ts`、`src/todo-answers.ts`。
- 界面：`web/todo-row.tsx`、`web/todo-status.ts`；指令：`agent/controller-lifecycle.md`。
- 回归：`tests/todo-actions.test.ts`、`tests/controller.test.ts`、`tests/browser-fixture.ts`、`tests/work_surface_browser.py`。
- 契约与证据：`docs/controller-lifecycle.md`、本验证文档、`codegraph/knowledge/current/controller-progression.md`、`codegraph/knowledge/sources/project-source-map.md`、`codegraph/knowledge/history/20261106-review-clarification.md`、`codegraph/snapshots/documents.jsonl`。

`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`node scripts/codegraph/bootstrap.mjs`、`git diff --check`：PASS，本地文档引用无阻断。审计、导出与重建日志保存在 `.runtime/clarification-knowledge-audit.log`、`.runtime/clarification-knowledge-export.log`、`.runtime/clarification-codegraph.log`。

## 合入 develop 的集成验证（2026-11-06）

用户明确要求合入 develop。在隔离 worktree 的 `codex/merge-review-clarification-develop` 分支，将修复提交 `83fa33c`（含前置登录证据提交 `7ab65b2`）合入远端 develop 基线 `d6b7f49`。保留 develop 新增的投屏实现和验证记录；部署文档冲突合并保留 Windows 投屏边界与 macOS 认证补齐要求，文档图重新导出。没有修改投屏代码或依赖声明。

- `pnpm test`：364/364 PASS，包含 develop 新增投屏回归。日志 `.runtime/clarification-merge-tests.log`。
- `pnpm build`：PASS，包含 TypeScript 检查。日志 `.runtime/clarification-merge-build.log`。
- 既有浏览器入口分别运行 `--review-blockers-only`（4360）及 `--todo-actions-only`（4361）：PASS，失败卡澄清/回答重载、继续调查、普通事项操作、批量处理及多宽度布局均通过。日志 `.runtime/clarification-merge-browser.log`、`.runtime/clarification-merge-actions-browser.log`；截图在隔离 worktree 的 `.runtime/verification/work-surface/`。
- 文档审计初次发现隔离 worktree 缺少 Git 忽略的认证二进制。只从本机现有来源复制两份文件，逐一核对 `vendor/PROVENANCE.md` 的 SHA256 后，`node scripts/codegraph/knowledge.mjs audit --strict-all` 通过；未执行认证、安装或变更真实运行版本。随后刷新文档图与 CodeGraph 索引。

本次授权与操作仅为合入 develop；没有部署或重启本机 DSH。
