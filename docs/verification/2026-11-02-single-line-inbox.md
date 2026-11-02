---
status: evidence
updated: 2026-11-02
---
# 消息列表单行验证

结论：PASS。本次仅调整消息收件箱布局，按用户直接要求实施；GitLab 当前无开放 Issue。原三行名称、摘要、状态改成名称与摘要横排，时间不换行，状态移入原生悬停提示，头像缩至 24 px。长名称和摘要显示省略号。

- `pnpm run build`：通过，包含 TypeScript 检查。
- `pnpm run test:browser`：启动仓库现有模拟服务，通过 Chrome 检查构建页面。
- 1920×1080：两条消息高度均为 41 px，摘要 white-space 为 nowrap，完整预览与状态保留在 title。点击私聊打开对应标题，点击群聊显示对应提及消息。
- 320×800：两条消息高度均为 41 px，页面 scrollWidth 与视口均为 320。窄屏网格使用 minmax(0, 1fr)，两条消息右边界 305 px、时间右边界 295 px，完整落在视口内。
- 截图：`.runtime/verification/single-line-inbox/desktop.png`、`mobile.png`（本地忽略目录）。
- `git diff --check`、CodeGraph bootstrap、文档 audit 与 export：均通过，文档审计无本地引用缺口。

仅样式与展示文案变更，未新增单元测试；未执行真实业务写操作。仓库指引引用的 docs/development/local-checks.md 当前缺失，采用 package.json 现有构建及浏览器入口。
