---
status: evidence
updated: 2026-11-09
---
# 待办列表易用性验收

基线为 `codex/controller-closure` 的 `e5cd86d`。本次需求是收紧按钮、统一普通事项和主控事项的布局，并让用户容易找到下一步。GitLab 查询没有开放的关联 Issue。

## 页面与交互

- 标题下先显示推进状态和需要处理的问题，再显示项目、交办情况、来源和事项时间。两类事项共用同一摘要和来源时间。超过一周的时间使用主题警示色和文字；收起时最多显示两行标题，展开后显示全文。
- 用分隔线区分事项，勾选后整行着色。页面只在选择后显示批量处理，选中数和当前结果总数集中展示。筛选没有结果时可用键盘或鼠标查看全部，恢复状态和时间筛选，焦点回到“全部”。
- 当前步骤直接提供关联项目、回答澄清、继续调查或确认合入。已有归属的“改项目”、失败事项的暂停和关闭集中到“更多”。行菜单和批量菜单有不同的无障碍名称。
- 桌面状态筛选、时间选择、行操作和待办确认按钮使用 28px 紧凑尺度，粗指针设备最小高度 36px。操作行随待办区域宽度换行，390px 下六个状态筛选可排在一行。

## 本地检查

使用项目 Python 环境和现有 with_server.py 运行 tests/work_surface_browser.py。服务命令为 `env FIXTURE_CONTROLLER=1 FIXTURE_PORT=<端口> pnpm test:browser`，每个场景使用独立的模拟数据。修改前先运行行操作专项并保留桌面和手机宽度的截图。

| 检查入口 | 结果 |
| --- | --- |
| `pnpm run build`、`pnpm test` | 类型检查、宿主与页面构建通过。428 项自动化测试通过，0 跳过。 |
| `--todo-actions-only`（4441） | 在 1920、1280、900、390px 宽度检查行操作、选择上限、编辑和重试；实际测量按钮尺寸，检查键盘展开长标题、菜单 Escape 和粗指针模式下点击菜单。 |
| 普通浏览器回归（4442）、`--styles-only`（4443） | 普通流程 79 项、样式 31 项通过，两个报告均为 0 页面错误。样式回归传入本机 DSH 原生主题和按钮 CSS，比对结果为 true。 |
| `--todo-age-only`（4444）、`--review-blockers-only`（4445）、`--closure-only`（4446） | 时间筛选、未知时间、超期提示、空结果恢复、失败事项澄清和关闭后重开通过。复核专项额外设置 `FIXTURE_REVIEW_BLOCKERS=1`。 |
| `--auto-progress-only`（4447）、`--merge-confirmation-only`（4448） | 智能跟进、上线通知、合入确认和原事项验收通过。合入专项额外设置 `FIXTURE_MERGE=1`。 |
| CodeGraph bootstrap、knowledge audit --strict-all、knowledge export、`git diff --check` | 索引与差异检查通过，本地文档引用缺口为 0。 |

首轮时间专项发现主控行遗留的时间样式会覆盖超期颜色，且测试中的固定 RGB 已与当前主题不同。移除旧规则后，对普通及主控超期时间逐项比对当前主题的警示色。

实现涉及 [待办页](../../web/main.tsx)、[行操作](../../web/todo-row.tsx)、[摘要](../../web/todo-summary.tsx)、[布局](../../web/style.css)与[控件样式](../../web/theme.css)。回归入口为 [浏览器场景](../../tests/work_surface_browser.py)及[事项操作测试](../../tests/todo-actions.test.ts)。

截图和命令日志位于本地忽略目录 .runtime/todo-usability-20261109。本次通过本地浏览器与宿主样式对照验收，未重载正在使用的 DSH 或操作真实待办。

## develop 集成验收

以远端 develop 的 `742d944` 为基线，选取界面提交 `c44ff91`，得到 `0d408ff`。全部 web 文件和本轮两个测试文件均与源提交一致。唯一冲突是生成的文档图，已从 develop 合并后的原文重新导出。源分支另有独立的登录修复和测试，因此这里记录目标分支实际运行的测试数。

| 在集成工作副本执行的检查 | 结果 |
| --- | --- |
| `pnpm run build`、`pnpm test` | 构建成功，419 项测试通过，0 失败、0 跳过。 |
| Chromium 普通回归、`--styles-only` | 普通流程 79 项、样式 31 项通过，均为 0 页面错误。本机 DSH 原生样式对照已启用。 |
| `--todo-actions-only`、`--todo-age-only`、`--todo-time-only` | 行操作、100 项批量选择、空结果恢复、键盘与触摸操作、来源时间及超期提示通过。实测桌面按钮高 28px，触屏至少 36px，390px 宽度的六个筛选在同一行。 |
| `--review-blockers-only`、`--closure-only`、`--auto-progress-only`、`--merge-confirmation-only` | 澄清、关闭与重开、自动跟进、合入确认及回执通过。 |
| 已安装 DSH 的 Electron 分别执行 tests/dsh-controller-contract.mjs、tests/dsh-channel-contract.mjs 和 tests/dsh-plugin-contract.mjs | 隔离主控、通道和插件三项检查通过。 |

浏览器按上述本地方式运行独立模拟服务，端口 4451 至 4459。日志位于集成工作副本的 .runtime/integration，截图位于 .runtime/verification。已目视核对桌面列表和深色触屏菜单。本轮没有重载真实桌面插件或变更真实待办。
