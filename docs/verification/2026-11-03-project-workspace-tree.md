---
status: evidence
updated: 2026-11-03
---
# 项目工作区层级与助理命名验证

结论：PASS。适用工作台 0.2.0 / DSH 0.2.1-rc.5，基线 `f83c5ca`，分支 `develop`。需求来自用户：每个项目只显示一个工作区入口，助理与执行目标在项目内部区分，并修复助理名称；沿用此前真实 DSH 启动生效授权。当前没有关联开放 Issue 或计划，以本次用户要求和 [当前契约](../controller.md) 为实施范围。

## 原因与实现

真实状态仅有一个新业务项目；新建的是独立助理工作区，所选执行目标是既有工作区。旧侧栏把 assistant.workspaceId 与 target.workspaceId 平铺为两个入口，全新客户端也可复现，未发现缓存残留或重复创建业务项目。旧改名逻辑还会覆盖自定义助理名，且只改工作台状态、不更新宿主标题。

- [客户端](../../src/client.js) 按业务项目 ID 建立一个入口，内部显示项目助理、执行目标及各自对话。读取真实工作区与会话快照，打开/新建使用原生 ID 和动作；不创建合成工作区、复制会话或删除既有目录。主控保持独立入口，云端目标进入执行记录。项目设置、待办、执行记录及助理设置通过项目 ID 定位。
- Work 搜索涵盖项目、助理、目标名称和对话标题；仅以实际显示的角色会话匹配。DSH 模式恢复原控件及全部工作区。原生高级工作区管理继续在 DSH 模式提供。
- [命名规则](../../src/project-names.ts) 统一默认名称为“项目名 · 助理”。[状态迁移](../../src/store.ts) 识别与当前项目名称完全匹配的旧默认名，标记 followProjectName；自定义名保留，主控不迁移。新项目默认跟随，用户改为自定义名后不再被项目改名覆盖。
- [工作台](../../src/workbench.ts) 在改名时先通过 [DSH 适配器](../../src/dsh.ts) 更新既有工作区标题，成功后保存项目配置。启动/登录时只对 ID 与助理路径均匹配的工作区补同步。执行目标名称、路径、ID 不变。
- [项目设置](../../web/projects.tsx) 显示助理名称、模型、记忆目录与执行目标实际路径；[助理表单](../../web/main.tsx) 跟随已保存配置更新。长路径可换行，名称标签保持完整。

## 本地验证

- `node --import tsx --test --test-name-pattern='Work renders one|assistant naming follows' tests/client.test.mjs tests/workspace.test.ts`：修改前两项失败，分别复现平铺组件与旧助理默认名。
- `pnpm typecheck`：通过。
- `pnpm test`：116 项通过，0 失败。覆盖单项目双角色、DSH 控件恢复、默认/自定义名称、旧状态迁移、ID/路径匹配、宿主改名失败不提交项目新名，以及原生已有工作区改名。
- `node scripts/build.mjs`：宿主、客户端及前端构建通过。
- `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4334 pnpm test:browser` 与 `.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4334`：63 项浏览器检查通过，0 页面异常。新增覆盖项目展开、角色区分、原会话跳转、项目设置定位、保存自定义助理名、项目改名后保留自定义名、搜索及 DSH/Work 切换；项目树 900 宽度及项目设置长路径 390 宽度无横向溢出。既有 1920×1080 和 900、620、390 宽度的消息、待办与主控回归一起执行。
- `node scripts/codegraph/bootstrap.mjs`、`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`：通过，49 篇文档 / 250 条关系，open_local_gaps=0，local_gap_gate=PASS。
- `git diff --check`：通过。

首次全量测试发现导航不应增加目录路径，保留轻量边界，侧栏从原生快照读取路径。浏览器首次运行发现主控隐藏的 target 参与搜索，已限定为实际展示角色后通过。模拟服务移除已被真实项目路由替代的重复改名/助理处理分支。

原始日志位于 `.runtime/project-tree-red.log`、`.runtime/project-tree-tests.log`、`.runtime/project-tree-browser.log`；结果和截图位于 `.runtime/verification/work-surface/`。已复核 `project-roles-desktop.png`、`project-settings-mobile.png` 和真实 DSH 截图。

## 真实 DSH 验收

正常退出并重新启动 DeepSeek Harness，首次验收主进程 75565 → 42068，后端 75589 → 42092。最终样式构建后再次完整启动，最终主进程为 56230、后端 56256，并确认 Work 菜单和项目树加载。现有 desktop profile 插件链接指向本仓库，无需重复安装。仓库缺少环境 profile，依据已登记安装路径和 README 本地生命周期操作，不涉及远端部署。

真实 Work 工作区显示一个业务项目根入口和既有主控；展开业务项目后显示项目助理与执行目标，项目设置正确定位该项目。默认助理名已迁移为“项目名 · 助理”，DSH 持久化标题同步成功；原助理 ID、目标 ID 和目标路径均保持。既有执行目录的创建时间和更新时间保持不变。真实截图及脱敏运行记录保存在 `.runtime/verification/work-surface/dsh-project-roles.png` 和 `.runtime/environment-operations/dsh-project-tree-20261103.json`。

未新建或执行真实业务任务，未忽略待办、发送消息、改 Bot 名称或更换执行目标。真实已有项目的入口与默认名称迁移已验收；自定义名称保存及项目改名在隔离模拟服务中使用真实 Workbench 方法回归。原生目录高级操作、真实云端执行不在本次回归范围。无阻断问题。
