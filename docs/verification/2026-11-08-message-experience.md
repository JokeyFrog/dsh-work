---
status: evidence
updated: 2026-11-08
---
# 消息体验与 Mac 顶部布局验收

适用工作台 0.2.0 / DSH 0.2.1-rc.5。任务来源为用户在本对话直接提出的消息复制、处理中修改主控配置、像素形象与实时悬停、同步信息收起、待处理数量与跳转、Mac 标题遮挡六项要求。GitLab 查询无开放关联 Issue；基线为 c4bf488，本记录与实现同一提交。所有验证在本地完成，没有重启真实 DSH、修改真实模型配置、发送真实消息或派发业务 worker。

## 实现与验收范围

- 每条消息提供复制按钮，完整复制原文（含换行和 Unicode）；附件复制类型与名称。本人消息同样可复制，成功与剪贴板拒绝分别反馈。
- 处理中保存配置立即通过原边界校验并持久保存，保持当前运行状态与原配置，下一次串行任务读取最新配置；刷新后保留待生效模型与工作习惯。旧任务与新任务分别核对实际模型调用，测试同时修改模型、间隔、并发上限及开关。
- 五种像素角色保留原主题，增加工具造型、眨眼与运行轻跳等动作；支持减少动画偏好。同步状态、最近同步与待处理入口收进“消息同步”悬停卡。
- “助理整理”显示当前会话、发起人、消息摘要与输出片段；后端仅采集可见 text 事件并尊重完成块，不暴露 reasoning。输出最多 1000 字符，任务完成、失败、取消、账号变化后不展示旧活动。
- “待处理任务”与“待处理”页共用 pending / failed / tracking 筛选。原实现提示只数 failed，统计 pendingTodos 还漏掉 failed，造成文案和列表不一致。最小用例修复前为预期 3、实际 2，修复后通过；状态关闭后计数同步减少。悬停卡及数字都可点击打开全部项目、全部时间的列表；嵌入页同时更新宿主导航，仍校验同源及真实 iframe 来源。
- Mac 使用安装版宿主确认的 conversation.header 槽位及 html data-platform=darwin，单独预留 48px 顶行；32px 模式按钮与长对话标题分行。Windows 不追加空行，保留现有标题栏布局。

## 命令与结果

| 本地命令 | 结果 |
|---|---|
| `pnpm run build` | PASS；类型检查及宿主、客户端、页面构建通过 |
| `pnpm run test` | PASS；416 项，0 失败 |
| `node --import tsx --test tests/work-progress.test.ts tests/client.test.mjs` | PASS；16 项 |
| `tests/work_surface_browser.py --message-experience-only` | PASS；7 组场景，0 页面错误；通过现有隔离 fixture 与 with_server 入口运行 |
| `tests/work_surface_browser.py` | PASS；79 项，0 页面错误 |
| `tests/work_surface_browser.py --styles-only` | PASS；30 项，0 页面错误；nativeCssCompared=false |
| 安装版 Electron 执行 `tests/dsh-controller-contract.mjs` | PASS；真实 SDK、隔离会话与合成模型，无真实服务请求 |

本次功能浏览器入口使用 `FIXTURE_CONTROLLER=1 FIXTURE_MESSAGE_EXPERIENCE=1 FIXTURE_PORT=4368`，服务命令为 `node --import tsx tests/browser-fixture.ts`，由 `.runtime/ui-venv/bin/python .agents/skills/webapp-testing/scripts/with_server.py` 管理；普通回归使用 4369，样式回归使用 4370。窗口包括 1920×1080、900×900、620×900、390×844；新增场景验证主题、减少动画、悬停/聚焦/Escape、剪贴板错误、真实 fixture API 保存与重载、下一次任务的实际调用、Mac/Windows 长标题及侧栏展开/收起。已复核消息页、运行悬停、窄屏及 Mac 顶部的代表性截图。

样式回归原通用断言只接受所有文字按钮 14px，与现有已生效的 13px 紧凑待办契约不符；已按公共样式中的紧凑操作范围检查 13px，新增可点击统计数字则与相邻统计字号比对，没有改动既有待办样式。

代码图与文档检查：`node scripts/codegraph/bootstrap.mjs`、`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export` 均 PASS；本地引用缺口与阻断引用均为 0。

## 证据与边界

原始日志位于 `.runtime/message-experience/`。新功能截图及 result.json 位于 `.runtime/verification/message-experience/`，普通回归与样式截图分别在 `.runtime/verification/work-surface/` 和 `.runtime/verification/ui-style/`。安装版客户端只读抽取的槽位/CSS 证据也在运行目录；不提交宿主代码、原始响应或敏感数据。

本轮未重载真实宿主，Windows 原生应用、真实模型输出和实际剪贴板权限策略尚未现场联调；浏览器与 SDK 通过不代表这些环境已经加载本次版本。


## 修改文件

- 运行配置与进展：`src/controller.ts`、`src/types.ts`、`src/dsh.ts`、`src/controller-retrieval.ts`、`src/controller-closure-review.ts`、`src/http.ts`。
- 统计与导航：`src/work-progress.ts`、`src/client.js`、`web/main.tsx`、`web/ui.ts`。
- 消息与设置界面：`web/messages.tsx`、`web/work-overview.tsx`、`web/controller.tsx`、`web/style.css`。
- 回归：`tests/controller.test.ts`、`tests/work-progress.test.ts`、`tests/browser-fixture.ts`、`tests/browser-shell.tsx`、`tests/work_surface_browser.py`。
- 文档：`docs/controller.md`、`docs/ui-style.md`、本报告、`codegraph/knowledge/current/work-surface.md`、`codegraph/knowledge/history/20261108-message-experience.md`、`codegraph/knowledge/sources/project-source-map.md`、`codegraph/snapshots/documents.jsonl`。
