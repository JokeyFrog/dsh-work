# 两周内 @ 本人入口与群背景展开验证

结论：PASS（实现、本地回归与隔离浏览器）。工作台 0.2.0 / DSH 0.2.1-rc.5，基线 d3ac283，分支 develop。用户本轮明确要求群消息只接收近两周 @ 当前用户记录，整理时再展开群背景。`glab issue list` 无开放关联 Issue；本要求取代之前 @ 所有人及待办关联准入。

## 复现与实现

修复前，已有待办的群里加入普通消息、@ 所有人、14 天前消息及本人提及，概览计为 4 条待处理，预期仅 1 条。另一个测试验证只有入口记录时，主控没有主动获取周边回复。

- 同步入库、主控/普通助理队列和收件箱统一匹配近 14 天结构化 mentions 中的当前账号。本人发言、@ 所有人、正文名字及 pending 待办关联不独立触发处理。旧缓存无需删除便可从等待数排除；私聊沿用 15 天范围。
- Inbox 版本 3 清除旧群入口并重扫，UI 筛选改为“@ 我”，历史中的广播标记继续如实显示。
- 主控处理时复用 history 接口，按入口序号读取前 69、后 30 个序号范围，再过滤两周时间边界；每个窗口最多 100 条，批次去重并按既有预算保留背景。无入口群不展开、不读图。
- 关联待办与入口背景优先于其他可选待办；121 条其他事项存在时仍能将周边本人回复补入原事项。持久保存模型引用的展开证据，保留原 ID 与状态，不使背景消息独立排队。
- 展开失败时原入口保持未处理；禁止以缺失上下文的处理结果消费入口。新建/更新仍必须引用本轮有效入口；旧证据保护、屏蔽、账号和派发规则继续生效。

## 本地验证

- 修复前：`node --import tsx --test --test-name-pattern='two-week personal|mention expands bounded' tests/controller.test.ts` 两项失败，分别为等待数 4≠1、缺少群周边回复。
- 修复后：`pnpm test` 180/180 通过。覆盖 14 天边界、广播和普通群排除、同步仅保存有效入口、展开更新原待办及证据持久化、背景不排队、展开失败重试；原有待办、图像、派发和账号回归通过。
- `pnpm build` 通过，包含 `tsc --noEmit`。日志：`.runtime/mention-full-tests.log`、`.runtime/mention-build.log`。
- `.runtime/ui-venv/bin/python .agents/skills/webapp-testing/scripts/with_server.py --server 'FIXTURE_CONTROLLER=1 FIXTURE_PORT=4337 pnpm run test:browser' --port 4337 -- .runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4337 --mentions-only`：通过。1920×1080 真实 Chromium 渲染、个人提及筛选、广播群排除、无水平溢出、无页面错误；截图 `.runtime/verification/work-surface/personal-mention-desktop.png` 已目视核对。系统 python 没有 playwright，使用仓库已有 ui-venv 后完成验证。

- `git diff --check`、`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`node scripts/codegraph/bootstrap.mjs` 均通过，local_gap_gate=PASS。

## 边界

未重启真实 DSH、未修改真实待办或清空业务消息，未向群发信。运行中进程需重新加载构建后插件才采用新规则。已有已处理 @ 记录不自动重放；其后的普通回复只有在新的 @ 入口展开时才参与整理。历史接口仍读取范围消息以识别 @；本次减少同步保存和模型待处理内容，不宣称上游提供了服务端提及过滤。窗口之外的讨论不自动无限扩展，模型仍负责区分窗口内的相关回复与无关内容。
