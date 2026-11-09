---
status: evidence
updated: 2026-11-09
---
# 已关闭事项的原因展示修复

结论：PASS（本地实现和浏览器验收）。适用于工作台 0.2.0 / DSH 0.2.1-rc.5；基线为 `codex/controller-closure` 的 `d66ae74`。GitLab 无开放关联 Issue，本次按用户“修正已关闭事项部分缺少关闭原因”的直接要求实施。

## 原因与实现

只读核对本机 13 条已关闭事项，closure.reason 和关闭转换记录均完整。旧摘要仅在存在澄清问题或状态为黄色提醒时显示原因；关闭状态没有提醒色，所以没有旧澄清问题的 8 条隐藏了原因，其余 5 条显示。

[事项行](../../web/todo-row.tsx)现在明确决定是否显示原因：已关闭、有澄清问题、黄色提醒三类均显示。[摘要组件](../../web/todo-summary.tsx)接收展示决定并渲染现有原因。历史关闭记录、执行状态和来源数据无需迁移；详情中的关闭与重开记录继续保留。

## 本地验证

所有检查在本地运行。浏览器使用既有隔离夹具，不访问 HikLink 或真实 DSH 服务。

| 命令或入口 | 结果 |
| --- | --- |
| `glab issue list`、`glab issue view 1 --comments` | 无开放 Issue；前序 #1 已关闭，本次范围以用户要求为准。 |
| `pnpm run build` | PASS，类型检查、宿主及页面构建成功。 |
| `pnpm test` | PASS，435 项，0 失败、0 跳过。 |
| `node --import tsx --input-type=module`，只读真实状态并渲染 TodoRow | PASS，13 条已关闭事项的摘要均含可见原因；涵盖保留旧澄清问题和没有澄清问题的既有记录。只读渲染，不写回真实状态。 |
| `tests/work_surface_browser.py --closure-only`，端口 4451 | 修改前新增可见性断言失败，准确复现原因仅存在于悬停提示的问题；修改后通过。1920×1080 和 390×844 下收起事项可读关闭原因、长原因完整换行、刷新保留数据、详情记录和重开均通过，无横向溢出、无页面异常。 |
| `tests/work_surface_browser.py --todo-actions-only`，端口 4452 | PASS，澄清、草稿、关联项目、暂停、交办、选择上限、键盘与触屏操作及桌面/1280/900/390px 布局通过。 |
| `node scripts/codegraph/bootstrap.mjs`、`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`git diff --check` | PASS，代码及文档索引已刷新，本地文档引用缺口为 0，差异无空白错误。 |

浏览器命令使用项目 Python 环境和既有服务管理入口，例如关闭专项：

```sh
.runtime/ui-venv/bin/python .agents/skills/webapp-testing/scripts/with_server.py --server 'env FIXTURE_CONTROLLER=1 FIXTURE_PORT=4451 pnpm test:browser' --port 4451 -- .runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4451 --closure-only
```

长文附加场景曾因响应拦截等待超时、刷新后未重新选择关闭筛选而失败；最终改用隔离服务的真实关闭接口并显式选择筛选，完整专项通过。失败和成功日志均保留在 `.runtime/closure-reason-fix-20261109/`；截图和浏览器 JSON 在 `.runtime/verification/work-surface/`，已目视复核桌面及手机长原因截图。

## 生效边界

未重载真实 DSH、未改写真实待办；本次验证不代表已安装插件已更新。安装目录仍是独立发布 worktree，需要后续本机部署才能在真实插件中生效。
