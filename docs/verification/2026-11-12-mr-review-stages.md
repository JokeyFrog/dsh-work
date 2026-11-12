---
status: evidence
updated: 2026-11-12
---
# 合并请求命名与实际交付阶段验收

PASS（源码与本地验证）。适用于 amr-test-work 0.2.0；用户要求按建议优化待合入 MR 的表达，并合入 develop。先核对 GitLab 开放 Issue（空列表）及已关闭的 #1，范围以本次对话和[推进契约](../controller-progression.md#交付名称与审查阶段2026-11-12)为准。实现提交为 `5a2c5dd`；在隔离工作树同步 develop 的 `a24e51b`，整合提交为 `b9a47d6`。

## 实现与验收条件

- GitLab 使用 MR、GitHub 使用 PR，未确定平台时使用“合并请求”。交付正文写明目标分支、待审查及实际合入版本验证的完成条件。主控进展、卡片链接、确认窗口及 worker 提示移除固定 PR 表述，存储字段和原授权保持不变。
- 卡片与详情共用 `mergeProgress`：平台状态待核对、待审查、合入排队/执行、待合入验证、验证中、失败及通过保持一致。打开确认窗口显示“待确认合入”，仍只需原有一次“同意合入”。
- 创建请求及取得合入提交均不展示事项完成；空检查、检查失败、旧提交验证不展示“合入验证通过”。暂停、版本失效和在途去重沿用现有实现。未新增审批、合入 API、部署或对外发送路径。

## 本地命令与结果

| 命令 | 结果 |
| --- | --- |
| `glab issue list --per-page 50 --output json`；`glab issue view 1 --comments` | PASS；无开放 Issue，已读原交付范围及人工合入边界。 |
| `pnpm run build` | PASS；整合树的类型检查、宿主、客户端和界面构建完成。 |
| `node --import tsx --test --test-reporter=tap tests/*.test.ts tests/*.test.mjs` | PASS，整合树 744/744；覆盖 GitLab/GitHub 实际 Git 交付、原事项接续、暂停、合入确认、去重和版本验证。 |
| `FIXTURE_PORT=4362 FIXTURE_CONTROLLER=1 FIXTURE_MERGE=1 pnpm run test:browser` 配合既有 UI 入口的 `--base-url http://127.0.0.1:4362 --merge-confirmation-only` | PASS；MR 待审查、待确认合入、取消、版本失效、原生合入执行、刷新及原事项验证完成，1920×1080 与 390×844，无页面异常或横向溢出。 |
| `FIXTURE_PORT=4363 FIXTURE_CONTROLLER=1 pnpm run test:browser` 配合既有 UI 入口的 `--base-url http://127.0.0.1:4363 --auto-progress-only` | PASS；MR/PR 链接与确认窗口按平台命名，平台状态未知、待审查、待验证、验证中、失败的卡片与详情一致；覆盖暗色和窄屏。 |
| `git diff --check` | PASS。 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`node scripts/codegraph/bootstrap.mjs` | PASS；文档引用无本地缺口，代码与文档图刷新。 |

UI 入口为 `tests/work_surface_browser.py`，使用仓库已有 `.runtime/ui-venv/bin/python`；系统 Python 缺少 Playwright，未安装或更改全局环境。截图在任务工作树的 `.runtime/verification/work-surface/`，原始日志在 `.runtime/verification/mr-review/`。桌面确认窗口、暗色待验证卡片和窄屏详情已经视觉核对。

首次定向检查 535 项中一项新增断言失败，原因是原测试替身使用缺少 `/-/` 的 GitLab 链接；已修正替身为真实 URL 格式，最终全量通过。浏览器初次缺少既有 fixture 开关、扩展场景未设置已启用的匹配项目，分别补齐隔离测试配置后通过；未绕过生产准入或启用真实项目。文档索引首次因隔离工作树缺少 Git 忽略的本地认证组件而报告引用缺口，复用已安装文件后检查通过。代码同步 develop 后重新构建、运行全量测试和上述两条浏览器流程。

## 验证边界

真实 DSH 未重载，未对其他业务项目新建请求、合入、部署或发送消息。本次用户授权的是本仓库 develop 合入；运行环境生效不在此验收范围。

仓库路由所述的集成规范入口和本地检查文档当前缺失，与既有原生合入验收记录一致。本次复用现有契约、包脚本和隔离浏览器入口，未新增集成能力。
