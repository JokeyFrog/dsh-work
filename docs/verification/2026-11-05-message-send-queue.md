# 消息截图逐个发送验收

日期：2026-11-05。工作台 0.2.0，DSH 0.2.1-rc.5。范围为消息页手动发送，不改变后台反馈或 CLI 图片协议。

## 问题与实现

用户反馈同时回复文字和截图时只有文字成功，要求截图逐个成功后再发文字。原编辑区先发文字、再发单个附件；连续粘贴会替换已有文件。浏览器回归在旧构建上实际失败：期望首个请求为 `first.png`，实际为 `截图说明`。这证明发送顺序不符合要求，不证明真实图片接口的具体失败原因。

- 草稿保留有序附件列表，选择、粘贴、拖入均追加；单项限制仍为非空且不超过 100 MB。
- 每次只发一个请求，等待 `sent` 回执后移除该项并继续。全部附件成功后发送文字；普通文件也沿用此顺序。
- 任一不确定回执、HTTP 或网络错误停止队列并保留未完成内容。已成功项不回填，保留原有核对和手动允许重发入口，禁止自动重发不确定项。
- 发送期间锁定编辑和提交；展示当前附件进度，多附件预览可滚动并逐项移除。

## 本地验证

- `pnpm build`：通过类型检查及构建。
- `node --import tsx --test tests/hiklink-send.test.ts tests/core.test.ts`：40 项通过，覆盖图片/文件/文本协议及工作台发送去重。
- `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4348 pnpm run test:browser` 启动隔离合成服务；`PATH="$PWD/.runtime/ui-venv/bin:$PATH" pnpm run test:ui --base-url http://127.0.0.1:4348 --composer-only`：通过。真实 Chromium 驱动生产组件，控制每项响应以断言前项回执未返回时不会发出后项。覆盖单图与文本、多图与文本、重复提交、多次追加、粘贴与拖入、移除、未知/HTTP/网络错误停止、人工允许后的剩余项续发、文字失败只保留文字、纯文本、纯图及原有真实剪贴板 PNG 和普通文件流程。
- 1920×1080 与 390px 页面截图已视觉复核，无横向溢出、无页面脚本异常。多图列表滚动不挤出桌面发送按钮。
- `git diff --check`：通过。`node scripts/codegraph/bootstrap.mjs`、`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`：通过，open_local_gaps=0、integrity=ok。
- 通过 `git checkout-index --all` 导出仅含本次暂存内容的独立副本，在该副本运行 `node node_modules/typescript/bin/tsc --noEmit`、`node scripts/build.mjs`、上述 40 项协议测试和 4349 端口的同一浏览器入口：全部通过。独立副本知识 audit/export 同样通过，提交的文档图从该副本生成，未混入并行任务文档。

原始日志：`.runtime/message-queue/`；截图：`.runtime/verification/work-surface/message-queue-*.png`。验证使用隔离服务和合成回执，没有给真实联系人发送测试消息，没有重启 DSH。已打开的真实消息页面需要重新加载新前端；真实图片投递结果仍需实际使用确认。

任务跟踪只读查询 `glab issue list --per-page 100` 未发现开放 Issue，本次用户指令为修复范围。根指引引用的集成标准入口和本地检查入口在当前仓库缺失；本轮依据当前源码、图片发送验证与现有本地测试入口实施。

修改文件：web/composer.tsx、web/style.css、tests/composer_queue_browser.py、tests/work_surface_browser.py（仅接入队列验证）、本报告、codegraph/knowledge/current/work-surface.md、codegraph/knowledge/sources/project-source-map.md、对应开发记录及文档图。并行主控历史任务的修改不属于本次提交。
