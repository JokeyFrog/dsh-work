---
status: evidence
updated: 2026-11-05
---
# 新建项目使用所选项目名

基线为 `codex/controller-closure` 的 `dfcb3fe`，适用于 amr-test-work 0.2.0。本次修正 Work 创建项目时切换目标会沿用首次选择名称的问题。

## 验收范围

- Work 项目区的加号直接打开新建表单，先选本地或云端目标，再选执行模型。消息页的会话关联入口仍支持选用已有项目。
- 创建接口用当前账号的目录校验所选目标，从该目录读取项目名。云端功能 Agent 名只计入执行目标。重复提交同一创建请求返回原项目，新请求重复绑定已有目标会被拒绝，包括使用旧别名保存的目标。
- 项目设置展示执行目标与路径，移除了项目改名控件和接口。此次只修改创建行为，旧项目、会话和历史执行记录没有迁移。

## 本地验证

| 命令 | 结果 |
|---|---|
| `pnpm build` | 类型检查与构建通过 |
| `pnpm test` | 319 项通过。覆盖目录名称覆盖过时的请求名称、云端项目与 Agent 分别命名、旧别名目标重复创建被拒、重试返回原项目 |
| `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4657 pnpm test:browser` 配合 `.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4657` | 79 项浏览器检查通过，零页面异常。在 Chromium 的 Work 加号进入新建，核对插件项目下拉框和命名输入框已移除。从云端切回本地、连续选择两个目标后，通过真实创建接口保存并核对最终名称与路径。项目设置验证了只读展示。 |

截图位于 `.runtime/verification/work-surface/existing-project-picker.png` 和 `.runtime/verification/work-surface/platform-project-agent-picker.png`。验证使用隔离账号与合成项目目录，未重启或部署真实 DSH，也未处理既有项目的重复绑定。
