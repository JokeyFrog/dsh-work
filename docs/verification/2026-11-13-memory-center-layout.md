---
status: evidence
updated: 2026-11-13
---
# 记忆中心紧凑卡片验证

基线 origin/develop `1e459caee83163930084993f9d39712ffad892f6`，任务分支 `codex/memory-center-layout-20261113`。验收按本轮用户要求及[当前契约](../memory-center.md) MC-14–MC-17：压缩顶部、限定安装入口、卡片与按需详情、复用公共控件和宿主主题、技能管理 MCP 置顶。

## 实现与验证

- 移除英文眉题、重复标题和说明，将公共资源页签、连接状态和操作合成一行。模拟宿主页眉实测不超过 50px；知识库和文件服务页无项目安装按钮，跨页资源选择保留。
- 技能/MCP 使用统一卡片网格、公共按钮和 badge；详情与项目安装复用公共 Modal，列表无常驻详情侧栏。技能正文仅在点击详情后请求。MCP 工具说明和参数可展开，不可安装服务显示原因。
- 按追加要求将 `platform-skills` 置顶，显示“推荐先装”及项目内安装其他技能/MCP 的用途。模拟验收核对平台末尾返回时仍排首位、其余服务顺序及搜索过滤；真实资源验收同样检查首卡与标记。
- 公共 Modal 关闭后恢复触发按钮焦点且不滚动列表；文件表头固定，列表滚动到底后翻页按钮仍在视口内。
- `pnpm test`：880/880 通过；`pnpm build`：类型与生产构建通过。
- 隔离模拟服务 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4342 pnpm run test:browser`，通过仓库既有 `tests/work_surface_browser.py --memory-center-only --base-url http://127.0.0.1:4342` 验证菜单、目录展开/搜索、多选、详情、Escape、焦点恢复、禁用原因、模拟安装及对话入口。
- 同服务的 `--styles-only`：21 项通过，0 页面异常，覆盖现有页面控件、弹窗和宿主主题变量同步。本轮未传独立原生 CSS 参照，`nativeCssCompared` 为 false；复用既有公共控件，不重新定义 DSH 主题变量。
- `MEMORY_LIVE_ACCEPTANCE=1 MEMORY_LIVE_PORT=4343 pnpm run test:memory-live` 使用现有 OA 身份读取真实平台资源；隔离宿主拒绝真实对话创建。当前实际读取 6522 条知识树元数据、正文、91 个技能、12 个 MCP、196 个文件。
- `tests/memory_live_browser.py --base-url http://127.0.0.1:4343` 在 1920×1080 Chromium 中检查四类真实只读资源、详情、明暗主题、文件表头与翻页；页面异常与真实安装请求均为 0。所有浏览器交互和截图固定使用共享 1920×1080 视口。
- CodeGraph bootstrap、`audit --strict-all` 与 export；`git diff --check`。新工作区补齐 Git 忽略的官方 Mac 认证制品，摘要与来源清单一致后，既有文件引用缺口清零；保留原有两条已登记但缺少原文的历史证据。

原始日志在忽略目录 `.runtime/verification/memory-layout/`；模拟截图在 `.runtime/verification/work-surface/`，真实资源明暗截图在 `.runtime/verification/memory-native-live/`，公共控件结果在 `.runtime/verification/ui-style/`。本轮通过现有浏览器入口验收，未新增临时页面运行器。

## 边界

真实 DSH 仅在实施前只读观察原布局，本轮未更新或重载正在运行的插件。真实资源检查在独立预览中进行；没有执行真实主控、安装对话、项目资源写入或平台部署。原运行源和真实安装对话的确认要求继续按[上一轮原生验收](2026-11-13-memory-native-resources.md)执行。

随后用户明确要求“合入 develop 并在 DSH 生效”，已从 !68 的合并源 faead7d1404e 完成正常重载与原数据保留检查，见[本机生效验收](2026-11-13-memory-center-layout-deployment.md)。上文保留源码阶段的验证边界。
