---
status: evidence
updated: 2026-11-03
---
# Work 卡片、导航与工作统计验证

结论：PASS（实现及本地验证）。适用工作台 0.2.0 / DSH 0.2.1-rc.5。运行中的真实 DSH 未重启，不将宿主接口模拟当作真实业务验收。

## 范围与依据

用户要求统一插件卡片、删除左侧重复图标、默认折叠待办并显示创建时间、修复模式切换位置、在像素动画区展示真实工作数据，完成后建立 develop 开发主分支。GitLab 项目 9123 没有开放关联 Issue，以本轮明确请求作为验收标准。

定位依据为当前源码、工作界面摘要、已安装 DSH 侧栏的 PanelRow/renderSlot 接口。AGENTS 引用的 docs/development/local-checks.md 和 docs/integration-standard/README.md 在本仓库缺失；本轮使用 package.json 现有本地检查入口及实际宿主接口核对，未创建远端检查流程。

## 实现

- 设置卡片共享间距、圆角与内边距，同排等宽等高；待办、运行、Bot、日历及附件卡片共用视觉尺度。窄屏设置区自动切列。嵌入界面不再把独立工作动态侧栏排到页面底部。
- Work 菜单仅显示文字。原先包装 renderSlot 丢失第三个 {only:id} 参数，导致宿主返回多枚图标；现保留该参数，Work 的菜单图标槽返回空，收起侧栏显示文字简称。
- DSH / Work 只使用 shell overlay 中的固定锚点；旧实现分别在面板和窗口中渲染，位置基准不同。保留原会话与面板恢复、原生对话入口。
- 两种待办共享摘要，默认折叠；创建时间始终可见，包含年月日和时分。展开状态在三秒轮询后保持，关联项目不会执行任务。
- 顶部工作概览：已同步消息、本轮新增、正在整理、等待整理、待确认任务、执行中任务。下方像素流程显示同步、整理、确认、执行、反馈状态；失败任务、整理错误、同步时间及不完整覆盖单独提示。
- 总量为本地保留的去重消息，不伪装为账号全量历史；本轮新增按实际新入库数统计，空轮次归零，部分失败保留成功入库数量。待处理资格与真实整理共用筛选；处理中按实际模型调用跟踪，失败释放回等待数。任务数量以 Todo 为单位，不把合并执行次数当任务数。

## 实际验证命令与结果

1. `node --import tsx --test --test-name-pattern='same visible anchor' tests/client.test.mjs`：修改前失败，指出 Work 面板没有持久 shell 控件；修改后通过。
2. `node --import tsx --test tests/client.test.mjs tests/controller.test.ts tests/core.test.ts`：61 项通过。覆盖原生槽筛选参数与恢复、真实 40 条整理批次/剩余 5 条、失败回到等待、登出计数清空、项目助理批次、重复同步和空轮新增归零。
3. `pnpm build`：通过，包含类型检查、服务端、客户端、前端及本地登录程序构建。
4. `pnpm test`：87 项通过；`pnpm run test:copy`：1 项通过。
5. `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4324 pnpm run test:browser`，再运行 `PATH="$PWD/.runtime/ui-venv/bin:$PATH" pnpm run test:ui`：37 项检查通过，pageErrors 为空。使用生产前端和当前客户端适配器，所有服务均为本地模拟。
6. 浏览器覆盖 1920×1080、900×900、620×900、390×844；九个页面无横向溢出，主控通道卡片等宽等高；两类待办折叠、时间可见、展开跨轮询保留；关联未产生 Run；消息编辑区在桌面视口内。模式切换连续三次、侧栏展开/收缩前后控件坐标不变。24 万条消息、1.2 万条积压、处理中和异常状态在 390 宽度下仍完整可见。
7. `git diff --check`、CodeGraph bootstrap、文档 `audit --strict-all` 与 `export`：作为本轮收尾入口执行，原始日志保留在运行目录。

截图和结构化结果：`.runtime/verification/work-surface/`；构建和测试日志：`.runtime/ui-build.log`、`.runtime/ui-tests.log`、`.runtime/ui-targeted.log`。未提交原始运行证据。

## 边界与分支

没有修改真实消息、任务或远端部署，也没有重启 DSH。已运行进程需退出并重新打开，才能同时加载新的客户端和服务端；真实模型通道健康不在本轮验收内。浏览器宿主页是根据已安装接口建立的隔离模拟，真实 DSH 的标题栏和系统窗口交互仍待重启后核对。

完成实现后，按用户要求创建并推送 develop，设为 GitLab 默认开发分支，保留 main。具体提交哈希与远端结果由本次 Git 收尾记录提供。
