---
status: evidence
updated: 2026-11-04
---
# 待办来源消息时间

范围：用户要求待办显示对话消息对应的时间，不再显示主控创建事项的时间。基线 `0535557`，工作台 0.2.0；`glab issue list` 未返回开放 Issue。验收为普通与主控待办、已有事项、多个来源及后续补充均使用真实关联消息时间。

## 实现

[摘要组件](../../web/todo-summary.tsx) 从 messageIds 关联的同会话消息中选取最早的有效正数时间，标为“事项时间”；消息排列和创建时间不影响结果。较新的补充不会刷新起点；若后来补入更早证据，则按该证据修正时间。已有待办直接使用保留来源，超过消息接收窗口的来源仍可显示。缺失、零值、负数及无法解析的日期不会回退到 createdAt，统一显示“来源时间未知”。

[普通待办](../../web/main.tsx) 与 [主控待办](../../web/controller.tsx) 传入已有消息快照；[样式](../../web/style.css) 为日期和未知状态保留相同对齐及窄屏换行。无需修改持久化状态或让模型重新整理。列表顺序及内部 createdAt 不变。

## 验证

- `pnpm build`：通过，含 TypeScript 检查。
- 使用既有 `with_server.py` 管理 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4341 pnpm run test:browser`，运行 `.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4341 --todo-time-only`：通过。覆盖普通/主控、旧消息、乱序来源、无关消息、较新补充、创建时间变化、无效及错误会话来源，页面控制台无异常。
- 宽屏 1920×1080 与窄屏 390×844 截图已视觉检查，文字及布局正常。证据位于 `.runtime/verification/work-surface/todo-source-time-desktop.png`、`todo-source-time-unknown-mobile.png`；日志 `.runtime/todo-time-browser.log`、`.runtime/todo-time-build.log`。
- 同一既有浏览器入口在端口 4342 执行完整 `tests/work_surface_browser.py`：79 项通过、0 页面异常，覆盖展开保持、选择框对齐、批量操作及相关页面；日志 `.runtime/todo-time-ui-regression.log`。
- `node scripts/codegraph/bootstrap.mjs`、`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`：通过，本地引用缺口为 0。
- `git diff --check`：通过。

## 边界

浏览器使用本地合成服务，不改真实待办、不触发真实派发。首次测试的静态状态拦截未确认已查看 ID，导致重复请求，修正测试夹具后通过；超出 JavaScript 日期范围的消息会触发现有页面其他区域的日期格式化异常，本次未扩展该数据校验范围，回归使用零值和负数验证无效来源。

本次构建已更新本机链接目录的前端产物，已打开的 DSH 页面仍需重新加载；未重启真实宿主，未验证真实页面加载新产物。仅前端展示变更，不运行服务端全量单测与 SDK 合约测试。
