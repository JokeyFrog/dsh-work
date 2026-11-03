# 两周内 @ 所有人准入纠正

结论：PASS（源码、本地回归、隔离浏览器）。工作台 0.2.0 / DSH 0.2.1-rc.5，基线 d64615b，分支 develop。用户明确纠正：时间范围内 @ 所有人也必须分析。本轮取代个人提及限定，保留 14 天、普通消息不独立排队及按入口展开背景。`glab issue list` 无开放关联 Issue。

## 修改

统一 isGroupMention 接受 mentions 精确包含当前账号或 all。本人发送、正文“@所有人”、其他账号以及两周之外的记录仍不准入。同步入库、收件箱、普通助理队列、主控与原生上下文共用这条规则。UI 恢复“@ 我 / 所有人”，主控指令明确广播进入分析不等于派给本人。

收件箱升级 v4，重扫 v3 已完成的群索引。同步增加持久 groupMentionIntakeVersion，一次重置已发现群的同步游标，分批找回原游标跳过的两周内广播；消息 ID、triaged 和待办保留去重，群屏蔽和恢复时间继续生效，不重放已处理来源。补扫受原每会话每轮分页上限约束，不承诺一次扫描完成全部积压。

## 验证

- 修复前 `node --import tsx --test --test-name-pattern='structured mentions admit|two-week personal and|inbox includes personal and' tests/controller.test.ts tests/workspace.test.ts`：3 项失败，复现广播被漏掉。
- `pnpm test`：180/180 通过，含个人/广播入队、两类过期提及排除、已推进游标的广播恢复与重复同步去重。
- `node --import tsx --test --test-name-pattern='restored broadcast' tests/workspace.test.ts`：1/1，通过 v3 已完成群索引补扫广播及保存/重载后不重复扫描。
- `pnpm build`：通过，含类型检查。日志 `.runtime/broadcast-tests.log`、`.runtime/broadcast-build.log`。
- `.runtime/ui-venv/bin/python .agents/skills/webapp-testing/scripts/with_server.py --server 'FIXTURE_CONTROLLER=1 FIXTURE_PORT=4338 pnpm run test:browser' --port 4338 -- .runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4338 --mentions-only`：通过，1920×1080 Chromium 验证个人群与广播群同时出现在筛选中，点击广播群展示 @ 所有人及原文，无页面错误或溢出。截图 `.runtime/verification/work-surface/broadcast-mention-desktop.png` 已目视检查。

- `git diff --check`、CodeGraph `audit --strict-all`、`export` 与 `bootstrap` 通过，local_gap_gate=PASS。

## 边界

未重启真实 DSH，未对真实状态手动改写、未执行真实群消息整理或派发。运行实例需重载插件后才执行新准入和补扫。较早个人限定验证记录保留为历史，本记录及当前契约为最新规则。
