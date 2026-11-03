# 群提及一周窗口验证

结论：PASS（源码、本地回归与隔离浏览器）。工作台 0.2.0 / DSH 0.2.1-rc.5，基线 70fa482，分支 develop。用户要求将当前群提及时间范围改为近一周；无开放关联 Issue。

统一 groupMessageCutoff 从 14 天改为 7 天，同步入库、收件箱、待处理计数、主控入口背景和原生召回均使用新边界。保留结构化 owner/all 提及，普通群消息仍只作为背景，不独立排队。私聊 15 天规则不变。范围缩小无需重置游标或删除旧来源；缓存中超过 7 天的群消息自动不准入，既有待办和证据保留。

## 验证命令与结果

- 修改预期后运行 `node --import tsx --test --test-name-pattern='seven-day group|one-week personal' tests/controller.test.ts tests/core.test.ts`：修复前 3 项失败，复现超过 7 天的消息仍计入队列和同步。
- `pnpm test`：180/180 通过，包括 7 天精确边界、过期个人/广播提及排除、同步及旧证据保留。
- `pnpm build`：通过，包含类型检查。
- `.runtime/ui-venv/bin/python .agents/skills/webapp-testing/scripts/with_server.py --server 'FIXTURE_CONTROLLER=1 FIXTURE_PORT=4340 pnpm run test:browser' --port 4340 -- .runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4340 --mentions-only`：通过。1920×1080 Chromium 检查个人及广播群筛选、广播历史、搜索空态“一周”文案，无页面错误。
- 日志 `.runtime/weekly-mention-tests.log`、`.runtime/weekly-mention-build.log`、`.runtime/weekly-mention-browser.log`；截图 `.runtime/verification/work-surface/weekly-mention-empty-desktop.png`。

- `git diff --check`、CodeGraph `audit --strict-all`、`export` 和 `bootstrap` 通过，local_gap_gate=PASS。截图已目视复核。

## 边界

未重启真实 DSH，未更改运行态待办或实际处理群消息。运行实例需重载插件后采用一周规则；不能据本地模拟结果声称真实积压数量已经下降。
