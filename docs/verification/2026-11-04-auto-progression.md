---
status: evidence
updated: 2026-11-04
---
# 自动推进与项目记忆本地验证

范围：用户要求匹配当前已在插件打开的项目，高匹配度后进入项目深入分析、澄清与行动；新增项目自动构建用途/职责/关键词记忆，移除项目清理对应记忆。实现契约见[自动推进](../controller-progression.md)。

## 验收与回归

- `pnpm test`：189 个测试通过，0 失败。新增高匹配度自动进入、低分/候选接近不派发、关闭目标不进入、调查→提问→原事项回答→调查→执行→验收闭环、无验收结果转人工核对、项目资料变化与删除清理、职责提炼复用、普通群回复只能更新等待事项、原请求与补充证据分离、DSH 调查工具白名单测试。
- `pnpm run typecheck`、`pnpm run build`：通过。构建使用项目已有脚本；未部署插件。
- `.runtime/ui-venv/bin/python .agents/skills/webapp-testing/scripts/with_server.py --server 'FIXTURE_CONTROLLER=1 FIXTURE_PORT=4344 pnpm run test:browser' --port 4344 -- .runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4344 --auto-progress-only`：1920×1080 Chromium 验证匹配评分/理由、具体问题、回答提交、推进范围选择、项目职责记忆及移除确认。截图在 `.runtime/verification/work-surface/`，包含 auto-progress-desktop.png、auto-progress-settings.png、project-memory-lifecycle.png；无脚本错误和横向溢出。
- `git diff --check`：通过；仅含本次修改的隔离索引树另行运行 typecheck 与 189 项测试，均通过。
- `node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`：文档引用检查及导出，通过，open_local_gaps=0；bootstrap 代码与文档索引刷新通过。

图片上限旧用例的合成模型容量调为 65536，以容纳新增路由说明；固定该用例图片时间戳以消除跨毫秒排序的不确定性；仍断言单轮最多读 8 张、其余延后及文本正常处理。初次浏览器调用发现系统 Python 无 Playwright，改用项目现有 `.runtime/ui-venv`；初版静态浏览器快照没有同步已查看标记导致循环确认，测试夹具已明确设置 seenTodoIds。

## 验证边界

模型执行、文件读写和 HTTP 边界使用隔离合成宿主。工具白名单名字额外核对本机 DSH 0.2.1-rc.5 安装包的 read/glob/grep 注册定义。未启动真实 worker，未对外发信，未部署、重载真实 DSH 或修改真实账号的自动推进设置。语义匹配质量和真实业务验收需在真实使用中评估；模型评分不代表统计准确率，结构化报告不代表独立复核了每条命令。

仓库引用的 docs/integration-standard/README.md 与 docs/development/local-checks.md 仍不存在，本轮按当前主控契约、package scripts 和本地验证入口执行。GitLab 只读查询未发现开放任务；范围以本次用户指令为准。
