---
status: evidence
updated: 2026-11-10
---
# 消息界面紧凑优化验收

结论：PASS（实现与本地验证）。适用 amr-test-work 0.2.0，开始基线 `47ab38a`，分支 `codex/controller-closure`，开始时工作区干净。需求来自本次用户截图与说明：移除未关联项目占位行、独立推荐回复栏和采用按钮，Tab 提示跟随推荐正文，缩小气泡空白，将提及分类改为 @ 图标，并整体收紧消息页。GitLab `glab issue list --per-page 40` 无开放关联 Issue，本次以用户请求为验收依据。

## 实现与回归范围

- 未关联会话不渲染项目说明；有实际关联时与标题同排，空间不足自然换行。标题上下内边距 8px，操作按可用宽度换行。
- 提及筛选只显示 16px @ 图标，保留原筛选行为、“@我/所有人”无障碍名称与悬停说明。四项分类仍保持单行、32px 总高。
- 消息正文保留 14px 字号、换行、日期分隔与长路径折行。气泡上下内边距由 12px 缩至 6px、行高由 1.8 调为 1.6、消息间距由 24px 调为 14px；短气泡随正文宽度收紧。复制、提及、本人靠右与定位边框继续沿用。
- 删除独立草稿栏、采用按钮及其无引用样式。浅色建议末尾内联 `Tab 采用草稿`；触屏显示“轻触采用”，直接轻触编辑框采用。未采用建议不能发送；Shift+Tab 保持导航，输入法组合输入不触发采用或发送。已采用草稿仍可切换会话保留编辑；清空正文恢复建议。
- 普通输入从 60px 自动增高至 132px；长建议完整保留并在最多 148px 的区域滚动。来源变化保留用户输入并禁用发送，提示 Tab 替换为最新建议；“改为普通消息”保留在输入区操作栏。
- 附件入口改为有名称、悬停说明的回形针图标。附件逐个确认后再发文字、未知回执停止、显式核对重试的流程保持通过。

风险关联回归限定消息展示、草稿采用及来源更新、附件发送队列、历史阅读位置与共享主题；未执行无关环境部署和真实业务流程。根指引引用的手动检查说明在当前工作树缺失，已由[既有审计](2026-11-10-controller-hour-review.md)登记；本次使用 `package.json` 与已配置的本地浏览器入口。

## 验证命令与结果

使用系统 Node `v24.15.0`、pnpm、本地 Python Playwright 和合成 fixture。所有检查均在本机完成。

| 命令 | 结果 |
|---|---|
| `pnpm run build` | PASS：类型检查、宿主与页面构建 |
| `pnpm run test` | PASS：499 项，0 失败 |
| `tests/work_surface_browser.py --message-polish-only` | PASS：3 组检查，1920×1080、1280×900、900×900、620×900、390×844，@ 图标、无占位标题、紧凑气泡、完整正文、明暗主题、像素状态与键盘入口 |
| `tests/work_surface_browser.py --reply-suggestions-only` | PASS：8 组检查，内联提示、不可直接发送、Tab/Shift+Tab、真实触屏、长建议有界滚动、清空恢复、草稿更新、编辑保留及未知回执，0 页面异常 |
| `tests/work_surface_browser.py --message-scroll-only` | PASS：8 组检查，后台追加与阅读位置、主动发送、延迟响应与窄窗口 |
| `tests/work_surface_browser.py --composer-only` | PASS：图片/文件/文字、追加/粘贴/拖入队列、串行确认、重复提交与失败重试，0 页面异常 |
| `tests/work_surface_browser.py --styles-only` | PASS：30 组跨页面样式、响应式和宿主主题同步检查，0 页面异常；未传入本机原生 CSS 对照 |
| `git diff --check` | PASS |
| `node scripts/codegraph/bootstrap.mjs` | PASS：代码索引刷新 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all` | PASS：本地引用缺口与阻断均为 0；既有缺失说明仍保留登记 |
| `node scripts/codegraph/knowledge.mjs export` | PASS：文档图已刷新 |

浏览器统一通过已有包装器运行，例如：

```sh
.runtime/ui-venv/bin/python .agents/skills/webapp-testing/scripts/with_server.py \
  --server 'FIXTURE_REPLY_SUGGESTIONS=1 FIXTURE_PORT=4391 node --import tsx tests/browser-fixture.ts' --port 4391 \
  -- .runtime/ui-venv/bin/python tests/work_surface_browser.py \
  --base-url http://127.0.0.1:4391 --reply-suggestions-only
```

其余调用沿用同一包装：消息展示为 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4390`；阅读位置为 `FIXTURE_PORT=4392`；附件为 `FIXTURE_PORT=4393`；共享样式为 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4394`。同步替换端口、base URL 与表中对应筛选参数。没有新增临时浏览器入口或远端 Actions。

浏览器回归更新了旧的文字/按钮断言，并增加真实触屏与长建议检查。配置保存检查改为等待实际保存响应并核对持久化值，避免依赖会被状态刷新清除的瞬时提示。

## 证据与边界

日志存放在 Git 忽略的 `.runtime/message-compact/`。截图和结果位于 `.runtime/verification/message-polish/`、`.runtime/verification/message-scroll/`、`.runtime/verification/work-surface/` 和 `.runtime/verification/ui-style/`。已人工复核桌面、390px 窄窗口、深色主题、建议输入框与真实触屏采用截图。复核中发现并修正 placeholder 与建议重影、900px 分栏标题受挤的问题。

未部署、重载或重启真实 DSH，未向真实联系人发信；本地合成服务通过不表示真实桌面已经加载本次代码。未运行全量跨业务浏览器回归，已执行上述风险关联检查。

## 修改文件

- 界面：`web/messages.tsx`、`web/composer.tsx`、`web/style.css`、`web/theme.css`。
- 验证：`tests/message_polish_browser.py`、`tests/reply_suggestions_browser.py`。
- 契约、知识与图：`docs/ui-style.md`、`docs/controller.md`、本报告、`codegraph/knowledge/current/work-surface.md`、`codegraph/knowledge/sources/project-source-map.md`、`codegraph/knowledge/history/20261110-message-compact.md`、`codegraph/snapshots/documents.jsonl`。

## 合入 develop（2026-11-10）

用户随后明确要求合入 develop。以远端 develop `4b75bd4` 为目标基线，在独立本地工作树的 `codex/merge-message-compact-develop-20261110` 分支合入本次提交 `67567d6`；仅该提交尚未进入 develop，不引入源分支的其他未合入工作。主工作树继续保持原分支与干净状态。

三处显式冲突均已解决：项目源映射保留 develop 最新真实重载事实并追加本次消息契约；消息展示测试保留 develop 的多活动、后台状态、排队运行与投递动画检查，同时加入未关联标题及图标筛选检查；文档图从合并后的原文重新生成。另将 develop 自动合并进来的旧推荐栏断言更新为内联建议断言，保留已复核推荐且非自动发送的检查。业务界面实现保持本次提交，develop 现有彩色像素角色及运行状态样式均保留。

合并结果重新通过以下本地检查：

| 命令 | 结果 |
|---|---|
| `pnpm run build` | PASS：类型检查与完整构建 |
| `pnpm run test` | PASS：539 项，0 失败 |
| `tests/work_surface_browser.py --message-polish-only` | PASS：3 组，五档宽度、明暗主题及 develop 既有活动状态 |
| `tests/work_surface_browser.py --reply-suggestions-only` | PASS：8 组，含真实触屏、长建议、编辑保留、来源更新与未知回执 |
| `tests/work_surface_browser.py --message-scroll-only` | PASS：8 组 |
| `tests/work_surface_browser.py --composer-only` | PASS：消息、附件队列与失败重试 |
| `tests/work_surface_browser.py --styles-only` | PASS：30 组，0 页面异常 |

浏览器继续使用上述既有包装器与入口；端口依次为 4400、4401、4402、4403、4404，fixture 参数与各专项相同。日志存于合并工作树的 `.runtime/message-compact-merge/`，截图存于该工作树的 `.runtime/verification/`。已人工复核合并后的桌面浅色界面、彩色角色、紧凑输入区及 390px 窄窗口。CodeGraph 索引、严格文档审计与文档图在合并结果上重新执行。不重载真实 DSH，不向真实联系人发信。

推送前远端 develop 已推进至 `1fa6c17`（主控上下文聚焦）。本地先生成合并提交 `7aff246`，再合入该最新 develop；新增冲突仅为生成文档图，按合并后的文档重新导出。最终候选重新通过 `pnpm run build`、`pnpm run test`（553 项，0 失败）与上表五项浏览器专项；浏览器端口改为 4410–4414，对应日志为各专项 `-latest.log` 及 `test-latest.log`。原 UI 改动与远端新增上下文实现均保留。

独立工作树最初缺少未跟踪的本地 CLI 依赖，导致文档存在性审计报告两处缺口；已从主工作树复制实际安装依赖到 Git 忽略的 vendor 目录，不修改文档引用策略。最终 CodeGraph bootstrap、严格审计与导出通过，本地引用缺口及阻断均为 0。所有依赖与原始证据留在本地，未作为代码提交。
