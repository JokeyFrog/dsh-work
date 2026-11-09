---
status: evidence
updated: 2026-11-09
---
# 消息展示、分类与像素动静验收

结论：PASS（实现与本地验收）。适用工作台 0.2.0。需求来自用户截图及本对话：优化左侧四个分类与整个聊天区域，提高所有像素角色精度，并且仅在真实工作时运动；追加明确包含消息展示区。GitLab 查询无开放关联 Issue，以本次用户需求为验收依据。开始时基线 cba8cb0，工作区已有并行修改；本轮验证时其独立提交 995d0a2 已进入当前分支，本次只提交消息展示相关改动。

## 实现范围

- 四个分类保持 14px 字号和 32px 总高，精简“@我/所有人”的空格，取消换行；极窄分栏允许分类条内部横向滚动，不撑开页面。会话名称与摘要统一两行，时间与待回复标记上下排列，保留独立的全部会话入口。
- 聊天标题和项目说明分行，聊天区域不足 520px 时将按钮移至下一行。消息记录增加日期分隔；气泡最大宽 680px、1.8 行高、12px 圆角，消息间距 24px，完整保留原文换行并允许长路径折行。本人消息仍靠右，发送人、时间、提及与复制操作位于气泡外；定位消息只变更边框颜色。
- 输入区以单一容器组合文字编辑、附件预览和操作栏，聚焦提示围绕整体，发送快捷键简化为辅助提示；附件发送顺序、未知回执拦截和回复草稿采用规则沿用原行为。
- 五种 SVG 像素角色从 36×40 网格提升为 96×104，显示 48×52px、点击区域 52×56px。补充外壳分层、高光、关节、面板与各阶段工具；删除无引用的旧 CSS 像素形象。眨眼、跳动、信号和手臂动作全部限于实际同步、整理或执行的活动阶段。排队、等待用户确认、待回复、完成和错误状态完全静止，减少动态效果偏好关闭所有动画。

## 本地命令及结果

| 命令 | 结果 |
|---|---|
| `pnpm run build` | PASS：类型检查、宿主与页面构建 |
| `pnpm run test` | PASS：451 项，0 失败 |
| `tests/work_surface_browser.py --message-polish-only` | PASS：五档宽度、四分类切换、正文完整性、日期分隔、长路径、主题、动作开始/结束/错误、减少动态效果、键盘悬停卡；0 页面异常 |
| `tests/work_surface_browser.py --reply-suggestions-only` | PASS：6 组回复草稿流程，0 页面异常 |
| `tests/work_surface_browser.py --composer-only` | PASS：图片、文件、文字及队列失败/重试回归，0 页面异常 |
| `tests/work_surface_browser.py --message-experience-only` | PASS：7 组消息复制、实际运行进展、配置、悬停与宿主导航回归，0 页面异常 |
| `tests/work_surface_browser.py` | PASS：79 组整体界面回归，0 页面异常 |
| `tests/work_surface_browser.py --styles-only` | PASS：30 组跨页面样式、响应式和主题同步检查，0 页面异常；nativeCssCompared=false |
| `node scripts/codegraph/bootstrap.mjs` | PASS：代码索引刷新 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export` | PASS：本地引用缺口与阻断均为 0，文档图已导出 |

所有浏览器命令通过现有 `.agents/skills/webapp-testing/scripts/with_server.py` 和 `.runtime/ui-venv/bin/python` 运行，服务固定为 `node --import tsx tests/browser-fixture.ts`，测试入口固定为 `tests/work_surface_browser.py`。新增检查作为同一入口的 `--message-polish-only` 分支，没有临时浏览器入口。

新界面检查使用 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4378`；回复草稿使用 `FIXTURE_REPLY_SUGGESTIONS=1 FIXTURE_PORT=4379`（不启用 controller fixture，其模型替身不支持草稿润色提示）；附件发送使用 `FIXTURE_PORT=4380`。既有消息体验检查使用 `FIXTURE_CONTROLLER=1 FIXTURE_MESSAGE_EXPERIENCE=1 FIXTURE_PORT=4381`；完整界面回归使用 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4382`；跨页面样式回归使用 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4383`。新界面检查动态拦截隔离状态，确认闲置、排队和错误不产生精灵动画，以及实际活动停止时已有 DOM 的动画同步停止。

现有消息体验检查原来通过 CSS `active` 类判断待处理按钮，现调整为当前真实 `aria-pressed` 状态；嵌入页显式点击“消息”后再验证工作概览，兼容已生效的 Work 默认进入待办契约。完整回归的提醒断言也同步该契约：重载或重新进入 Work 会进入待办并清除新事项提醒，其他页面仍累积提醒。首次运行发现这些旧入口/类名断言不符当前契约后仅调整测试，不修改业务行为。

## 证据与边界

构建、测试和服务日志位于 Git 忽略的 `.runtime/message-polish/`；专项截图和结果位于 `.runtime/verification/message-polish/`，覆盖 1920×1080、1280×900、900×900、620×900、390×844 及深色主题。已人工复核消息正文、分类条、窄窗口标题、输入区及像素细节。

未重启或部署真实 DSH，未调用真实模型或向真实联系人发送消息；浏览器服务使用合成账号、合成消息和隔离存储。本地通过不表示真实宿主已加载本次版本。

## 修改文件

- 展示与样式：`web/messages.tsx`、`web/composer.tsx`、`web/work-overview.tsx`、`web/style.css`、`web/theme.css`。
- 浏览器回归：`tests/message_polish_browser.py`、`tests/work_surface_browser.py`。
- 契约与验证：`docs/ui-style.md`、本报告。
- 知识与图：`codegraph/knowledge/current/work-surface.md`、`codegraph/knowledge/sources/project-source-map.md`、`codegraph/knowledge/history/20261109-message-presentation.md`、`codegraph/snapshots/documents.jsonl`。
