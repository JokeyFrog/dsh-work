---
status: evidence
updated: 2026-11-05
---
# 主控连续对话历史

结论：PASS。用户要求主控入口持续展示完整历史，后台按独立回合处理；追加要求限制页面累积、解决输入框重叠，并保持原生字体与布局。已完成实现、本地验证、本机 DSH 安装重启和实际界面验收。

初始基线 develop / 898d920；最终部署基于已提交的 884e9181bb708ae6002dae764f6d2fbab973821f 加本次变更，保留期间已提交的附件顺序发送和调查能力。`glab issue list` 无开放 Issue，本次直接要求为范围。项目已登记的 integration-standard/local-checks 原文缺口仍存在。

## 实现与验收范围

通过主控登记分段读取原生 append 消息，保留用户、助手、工作记录原文及附件原始分段入口；不将 compaction 摘要或内部上下文重复展示。后台注入提示折叠标注，不冒充用户发言。读取观察及时释放，宿主事件使缓存失效，支持晚到回复。账号/项目变更拒绝迟到响应，单段失败显式提示。

历史按稳定游标分页：每页最多 40 条消息、64000 字符软额度，单条超长消息仍保留完整内容。翻页替换当前页，不持续追加 DOM；宿主缓存最多 32 段，超过 256000 字符的分段不缓存。250 条消息分页测试覆盖无缺漏、无重复、新分段到达后游标稳定。以上是页面与缓存容量控制；原始会话、归档仍完整保留，不自动清理。

客户端装饰原生 `main.conversation` 与 `conversation.session`，沿用输入框、实时答复、附件、取消及分段日志。用户气泡复用 `conversation.chat.user.content`，助手回复复用 `MarkdownText`；字体、行距、正文宽度使用 DSH 原生变量。空分段禁用欢迎布局，历史与当前原生会话共用滚动区域；按输入框高度保留底部空间。轮换期间保护草稿、附件、排队输入及进行中的回复；空闲后跟随新分段。业务会话和显式历史入口保持原生行为。

后台回合、模型上下文、调度及权限未改变。附件从原始分段查看；未执行真实 worker 或对外发信测试。

## 修改文件

- 展示与接口：`src/controller-transcript.ts`、`src/dsh.ts`、`src/types.ts`、`src/project-http.ts`、`src/client.js`、`web/controller.tsx`、`package.json`。
- 回归：`tests/controller-transcript.test.ts`、`tests/client.test.mjs`、`tests/dsh-controller-contract.mjs`、`tests/browser-fixture.ts`、`tests/browser-shell.tsx`、`tests/work_surface_browser.py`。
- 契约与证据：`docs/controller-context.md`、本文、`codegraph/knowledge/current/controller-context.md`、`codegraph/knowledge/history/20261105-controller-history.md`、`codegraph/knowledge/sources/project-source-map.md`、文档图快照。

## 本地验证

| 命令 | 结果 |
|---|---|
| `pnpm test` | PASS，257/257；隔离发布目录亦通过 257 项 |
| `pnpm build` | 主工作区 PASS，含类型检查与插件产物 |
| 隔离发布目录运行 `node /Users/czj/Documents/hikdev/amr-test-work/node_modules/typescript/bin/tsc --noEmit`、`node scripts/build.mjs` | PASS；该目录使用依赖软链接，直接 `pnpm build` 的 tsc 包装器相对路径失败，改为明确编译器入口后通过 |
| `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4324 pnpm test:browser`，`.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4324 --controller-history-only` | PASS，最终 11 项流程、0 页面异常；包含分页、初始最新位置、阅读滚动保留、原生组件、输入框不遮挡、草稿保护、空闲轮换、重载、附件入口及窄屏 |
| 同一浏览器入口 `--sidebar-init-only` | PASS，6 项、0 页面异常 |
| 同一浏览器入口完整回归 | PASS，79 项、0 页面异常；运行于分页样式最后调整前，调整后重跑上面的 11 项针对性检查 |
| `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-controller-contract.mjs` | PASS，安装 SDK 实际压缩前 8 条用户/8 条助手原文可读，投影不修改事件；模型为合成服务 |
| 同一 Electron 执行 `tests/dsh-channel-contract.mjs`、`tests/dsh-plugin-contract.mjs` | PASS，通道、唯一插件实例与安装契约 |

原始日志位于 `.runtime/controller-timeline/`，截图位于 `.runtime/verification/work-surface/controller-history-{initial,rotated,narrow}.png`。系统 Python 无 Playwright，使用仓库已有 `.runtime/ui-venv/bin/python`。`node scripts/codegraph/knowledge.mjs audit`、`export` 与 `git diff --check` 均通过；文档图 149 篇、774 条关系，无阻断引用。

## 本机部署与数据保留

部署前从只读状态检查开始，等待执行中的 worker 完成后正常退出 DSH。最终从 `.runtime/controller-timeline/release` 隔离目录构建，复制 lib/dist 到安装链接目标，`pnpm run install:dsh` 成功；原有 agent 内容保留。DSH 已正常重启，主进程 PID 94147，宿主 PID 94171。安装目标仍为本仓库，无新增插件实例。

本机通过真实桌面界面打开主控：空活动分段仍显示历史；Markdown 标题、列表、代码及链接按原生组件呈现，最新历史与输入框无重叠；实际点击“加载较早记录”后可见较早日期，再点击“回到最新”成功。最终保留最新记录页面，未提交测试消息。

备份与证据目录 `.runtime/environment-operations/controller-history-20261105/`：`final-stopped-backup` 保存停止时 hikwork/sessions/profile，`final-session-manifest.json` 记录原会话校验，`final-artifacts.json` 记录安装产物 SHA-256。`final-retention.json` 确认 238 个会话已有字节完全保留，profile 未变，4 个项目、138 个待办、6 个执行记录 ID 保留。允许正常运行后追加新事件；不把文件增长误判为历史被改写。

剩余边界：原文与归档磁盘容量未引入自动清理；单条超长消息可超过页面软额度。实际外发、worker 执行及长期模型语义质量不属于本次界面变更验收。
