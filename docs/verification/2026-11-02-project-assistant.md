---
status: evidence
updated: 2026-11-02
---
# 项目助理与界面调整验证

结论：PASS（本次实现、迁移测试、本地生产构建、模拟浏览器回归和 DSH 展示检查）。真实自动执行、Bot 写入和云端任务不在本次验收范围，不能由模拟结果推断通过。

## 需求与修改

1. 私聊列表、会话抽屉和标题使用来源姓名；不组合当前用户名称，群聊名称保持原样。
2. DSH 模式按钮在窗口顶部居中；工作台模式按钮在主内容区顶部居中。
3. 项目创建时选择助理模型，创建独立目录；取消全局初始化与助理卡片。项目菜单增加“助理与自动处理”，规则只能授权本项目关联会话。全局设置保留账号、同步和云端入口。
4. 工作空间与项目标签调整为 13 px；消息搜索框总高 32 px，云文档搜索区 40 px；取消搜索聚焦粗轮廓和阴影，消息定位使用浅背景。

主要文件：`src/chat-display.ts`、`src/client.js`、`src/types.ts`、`src/store.ts`、`src/workbench.ts`、`src/http.ts`、`src/project-http.ts`；`web/main.tsx`、`web/projects.tsx`、`web/messages.tsx`、`web/style.css`。测试修改见 `tests/core.test.ts`、`tests/workspace.test.ts`、`tests/project-migration.test.ts`、`tests/browser-fixture.ts`、`tests/portal_copy.py`。

## 本地命令

- `pnpm run typecheck`：通过；最终 `pnpm run build` 内再次执行类型检查。
- `pnpm test`：47 项通过，0 失败。覆盖项目创建/模型校验、规则跨项目拒绝、会话重新归属后不自动执行、内部助理工作区过滤、v1 备份与幂等迁移、私聊参与者顺序、旧运行任务回执。
- `pnpm run test:copy`：1 项通过。
- `pnpm run build`：生产界面、宿主模块、客户端和本地认证窗口构建成功。
- `node scripts/codegraph/bootstrap.mjs`：代码图与文档索引重建成功。
- `node scripts/codegraph/knowledge.mjs audit --strict-all`、`export`：通过，17 份文档、86 条关系、本地引用缺口 0。外部出处与模板/非文件字面量单独分类，不视为本地断链。
- `git diff --check`：通过。
- `pnpm run test:browser`：启动本地模拟接口，使用构建后的生产页面，以下交互通过 Chrome 完成。

## 浏览器与截图

在 1920×1080 验证：登录后直接进入工作台；创建“设备回归”项目，选择模型且不绑定 Bot；修改项目助理名称并保存；会话关联项目后新增摘要规则，候选会话限于当前项目；全局设置没有助理或自动规则；页面刷新后项目菜单能展开且打开项目设置。项目规则测试未勾选自动执行或自动发送。

在 320×800 验证项目设置与消息页，页面 scrollWidth 与视口均为 320，无横向溢出。搜索聚焦 outlineStyle 为 none、boxShadow 为 none，消息搜索高度 32 px。桌面文档搜索区高度 40 px，亦无粗轮廓和阴影。

临时截图位于 Git 忽略目录 `.runtime/verification/project-assistant/`：`inbox-desktop.png`、`project-settings-desktop.png`、`project-settings-mobile.png`、`messages-mobile.png`、`dsh-mode.png`。已逐张检查布局。模拟截图包含顶部模拟数据标识，不作为真实业务验证证据。

## 真实 DSH 检查与迁移

本机 DeepSeek Harness 0.2.1-rc.5 重启后加载当前插件构建；原生界面检查两个模式的顶部居中切换、真实私聊列表来源姓名、全局助理卡片消失和设置范围。只进行了读取与界面切换，没有发送消息、修改 Bot 或触发真实任务。

本机持久状态已为 version 2，没有全局 assistant/policies 字段，state-v1-backup.json 存在。原本没有插件项目和规则，因此项目创建及规则隔离通过独立模拟/单元测试验收。历史助理目录及宿主工作区保留以便查看旧对话，不再用于新任务。

## 未覆盖项

实际业务模型执行、Bot 新建/改名/绑定和云端任务仍沿用既有联调边界；本次没有扩大生产写操作范围。其他宿主版本与非 macOS 平台未验证。
