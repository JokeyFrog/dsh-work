---
status: evidence
updated: 2026-11-03
---
# 本人消息布局与群组广播提及

结论：PASS（实现与本地回归）；正在运行的 DSH 需重新打开加载服务端构建，真实宿主更新后的索引尚未验收。

需求：当前用户发送的消息靠右；消息收件箱同时获取群内 @ 所有人。无开放关联 Issue；指引中的 docs/integration-standard/README.md 不存在，本轮依照现有消息契约实施。

## 诊断与实现

- 原 CSS 只为 own 消息着色，未改变 flex 方向；浏览器断言复现本人头像仍在左侧。修复后本人头像在右、正文与附件在其左侧，元信息靠右，其他人的消息保留左侧布局。
- 本机已有消息包含精确的 `all` 提及标记；normalizeMessages 原本已将 atWho 逗号列表保留在 mentions 中。attention 之前只匹配当前账号，新增 `all` 精确匹配，不以正文、账号子串或无依据别名猜测提及。自己的消息、系统和文件助手会话继续排除。
- 已完成的旧扫描不会自动重新读取未变化群聊，因此同步前通过持久化 inboxScanVersion=2 清除旧群扫描进度一次；保留私聊进度及已有收件箱，按原每轮 20 会话、每页 100 消息及近 30 天边界补扫。重启后不重复清除已完成扫描。
- 提及筛选更名为“@ 我 / 所有人”；详情用独立“@ 所有人”标记。每会话仍只展示最近一条相关消息。

## 验证命令与结果

- `node --import tsx --test --test-name-pattern='inbox includes exact all|inbox rescans completed' tests/workspace.test.ts`：修复前 2 项失败，分别复现 all 未进入收件箱和旧完整扫描遗漏广播。
- `node --import tsx --test --test-name-pattern='inbox' tests/workspace.test.ts`：修复后 4 项通过，覆盖精确匹配、排除本人/纯正文/账号子串、历史分页、旧扫描恢复、持久化后不重复扫描。
- `pnpm test`：89 项通过，0 失败。
- `pnpm build`：类型检查及前后端构建通过。
- `.runtime/ui-venv/bin/python .agents/skills/webapp-testing/scripts/with_server.py --server 'FIXTURE_CONTROLLER=1 FIXTURE_PORT=4325 pnpm run test:browser' --port 4325 -- .runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4325`：修复前本人头像横坐标断言失败；修复后 42 项检查通过，无页面错误。1920×1080 及 900/620/390 宽度覆盖本人长文本和文件卡片右排、他人左排、广播筛选及历史定位，保留现有 Work 页面回归。
- 人工检查宽屏、390 宽度及广播详情截图；截图与结果位于 `.runtime/verification/work-surface/`，测试日志位于 `.runtime/message-layout-tests.log`。
- `git diff --check`、`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`node scripts/codegraph/bootstrap.mjs`：通过，无阻断本地引用，代码与文档索引已刷新。

## 边界

浏览器使用生产构建和隔离模拟接口。未向真实联系人发送消息，未重启运行中的 DSH；已确认本机插件链接指向当前源码目录。重启后旧群聊会随正常同步逐批补扫，不保证第一轮即完成全部会话。
