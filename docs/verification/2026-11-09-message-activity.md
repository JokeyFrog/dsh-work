---
status: evidence
updated: 2026-11-09
---
# 消息并行生效核对与处理中对话悬停信息

结论：PASS（真实配置与并行观测、本地实现与验证）；新增悬停信息尚未部署真实 DSH。

任务来自本对话：检查已改为 2 的消息处理并行上限，补充像素角色悬停卡中的处理中对话数量和简要内容。用户随后明确要求不在悬停框展示并行上限。公司 GitLab `glab issue list --per-page 100` 无开放 Issue。开发基线为 origin/develop 的 `9b4e17b`，独立分支 codex/message-processing-activity。原主工作区有未提交的界面改动并停留在旧分支，未纳入本次提交。

## 真实 DSH 只读检查

本机应用为 DeepSeek Harness 0.2.1-rc.5。desktop profile 安装链接指向独立发布目录 bba0a4d，宿主进程 57800、监听端口 53872。实际 HTTP 返回的 app.js、app.css 摘要与该发布目录一致。

原生配置页、持久状态和运行中 state 接口均确认 messageConcurrency=2，pendingConfiguration 不存在。任务执行 maxWorkers=3，待办复核 reviewConcurrency=3，与消息并行分别控制。

2026-11-09 北京时间 20:19:31—20:22:19，每五秒读取一次运行接口，共 34 个样本。起初只有 1 条消息处于处理阶段；20:22:19 采得 processingMessages=2、waitingMessages=133、backgroundActivity.reviewIds 长度为 3，确认真实两路消息与三路复核同时在途。所选单一活动却为 review，说明旧接口只返回一个活动不能展示所有正在处理的对话。没有发送测试消息、修改真实配置、重启宿主或派发业务任务。

脱敏计数证据保存在主工作区 `.runtime/message-processing-activity/runtime-observation.json`，实际页面资源摘要核对在同目录 artifact-check.json；不提交原始业务消息、账号或凭据。

## 实现

- currentActivities 返回全部通过账号、项目及取消信号校验的在途活动；state 的 controllerActivities 数组替代单一 controllerActivity，清除旧接口及消费点。后台复核编号复用同一有效活动来源。
- 活动消息增加 chatId。像素悬停卡按 chatId 去重显示全部处理中的消息对话和主控对话，复核来源独立统计。同一对话的多条消息不会增加对话数。
- 每个对话显示名称、发起人和最多两条摘要；摘要压缩空白、最多 80 字符，超出部分加省略号。保留当前活动的可见输出，完成或失败后清除对应对话，零活动明确显示零。
- 遵照用户补充，不在悬停框展示并行上限。保持既有卡片尺寸、滚动、主题、键盘操作及动静规则。

## 本地验证

| 命令 | 结果 |
| --- | --- |
| `node --import tsx --test --test-name-pattern='configured message and review concurrency' tests/controller.test.ts` | 补断言后先失败：未提供全部活动数组；实现后通过，实际两路消息、一路复核并存，两个来源 chatId 均可见 |
| `node --import tsx --test --test-name-pattern='configured message and review concurrency\|activity exposes' tests/controller.test.ts` | PASS；2 项，覆盖上限独立、存储重载、跨账号隔离及结束清除 |
| `pnpm build` | PASS；类型检查与宿主、客户端、页面构建通过 |
| `pnpm test` | PASS；470/470，零失败 |
| `tests/work_surface_browser.py --message-activity-only` | PASS；3 组场景，双对话摘要、同会话去重、复核来源排除、截断、零活动、无并行设置、明暗主题及 390px 窄屏，零页面错误 |
| `tests/work_surface_browser.py --message-experience-only` | PASS；8 组原消息体验回归，零页面错误 |
| `git diff --check` | PASS |
| `npm_config_offline=true node scripts/codegraph/bootstrap.mjs`、`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export` | PASS；代码图刷新，阻断引用及本地引用缺口均为零 |

浏览器使用现有 test:browser fixture 和 `.agents/skills/webapp-testing/scripts/with_server.py` 管理隔离服务。新场景运行参数为 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4390 pnpm run test:browser`；既有体验回归另加 `FIXTURE_MESSAGE_EXPERIENCE=1`，端口 4389。Python 为主工作区 `.runtime/ui-venv/bin/python`。截图和 result.json 在本工作树 `.runtime/verification/message-activity/`；桌面为 1920×1080，窄屏为 390×844。窄屏测试首次因读取尺寸早于 resize 布局完成而失败，改为等待卡片进入视口后再断言，未更改产品定位逻辑。去除上限后的断言曾放在 Escape 关闭卡片之后，移至卡片打开时核对后通过。

最初 CodeGraph MCP 指向原工作区旧分支，返回跨 worktree 警告；本次据此定向读取独立工作树源码，没有用旧索引推断当前实现。收尾已为独立工作树建立本地代码图。首次文档审计发现独立工作树未携带被忽略的官方认证文件，以及报告误用路径引用缺失入口；从主工作区复制并逐项核对官方来源摘要后恢复文件，将缺失入口改为明确的文字说明，最终审计和图导出通过。仓库指引引用的开发检查文档及集成规范入口缺失；验证依据为现有 package scripts、当前消息独立调度契约和实际测试。

## 修改文件及边界

实现：src/controller.ts、src/http.ts、web/ui.ts、web/work-overview.tsx。回归：tests/controller.test.ts、tests/browser-fixture.ts、tests/work_surface_browser.py、tests/todo-actions.test.ts、tests/todo-status.test.ts。同步更新主控契约、界面规范、Work 当前能力、项目源映射及开发记录和文档图。

本轮仅核对现有真实运行和完成本地开发，未将新实现安装到 DSH。部署需要明确授权，按本机部署契约进行完整构建、保留数据和备份后正常重启；现有处理中模型回合可能因此中断。

## 合入 develop 验证

用户随后明确要求合入 develop。本次以最新远端 develop 的 `ee457c8` 为基线，合并功能提交 `3d6fa86`。产品代码自动合并；Work 当前能力文档的两个新增段落均保留，浏览器入口保留待办默认页和消息活动两类独立场景并各自正常退出，文档图重新生成。

整合结果在独立工作树通过 `pnpm build`、`pnpm test`（474/474）、`tests/work_surface_browser.py --message-activity-only`（3 组）和 `tests/work_surface_browser.py --todo-default-only`（默认入口、本人动作、回退、重新进入、显式待处理入口、项目范围、空状态及桌面/窄屏），零页面错误；代码图 bootstrap、文档审计与导出通过，阻断引用和本地引用缺口均为零。两类浏览器场景使用现有 with_server 入口与端口 4391/4392，截图和日志保存在该合入工作树的 .runtime 下。

本节与合并提交一起记录；本次授权仅合入 develop，没有部署或重启 DSH。

首次推送时，远端 develop 已新增消息样式合并 `32ed33e`，普通推送被 non-fast-forward 拒绝。继续合并该提交，保留新版消息布局、96×104 像素角色和只在真实活动时播放的动画；文档和三类浏览器入口同时保留，新引入的样式测试快照改用 controllerActivities 数组。重新构建、474 项测试、消息活动浏览器场景（3 组）和消息样式浏览器场景（3 组）均通过；待办默认入口也在最终整合版本复核通过。最终以包含该远端更新的合并结果推送，不覆盖其他提交。

## 本机真实生效补记

用户明确要求重载最新 develop 后，本功能先随 b0f586b 正常重启加载；同次验收修正本人事项分类后，最终功能运行版本为 `2d0afc3`。运行中 controllerActivities 数组、全部对话摘要和两路处理已核对，实际 HTML/JS/CSS 与发布目录摘要一致；插件已安装启用、组合配置单实例，配置和业务记录保留。具体停机备份、SDK 回归及真实界面结果见[本人动作与重载验收](2026-11-09-owner-attention.md#本机重载与实际生效)。
