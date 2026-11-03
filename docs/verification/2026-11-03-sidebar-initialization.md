---
status: evidence
updated: 2026-11-03
---
# Work 侧栏初始化修复

结论：PASS（侧栏初始化、模式往返、本地浏览器回归与两次真实 DSH 重启）。适用于 amr-test-work 0.2.0、DSH 0.2.1-rc.5；基线 develop / f430cd3。用户要求彻底修复并重启本地验证；`glab issue list` 无开放 Issue。

## 根因与实现

原生侧栏先挂载时，插件只修改注册条目的 `component`，没有发布渲染更新。宿主缓存侧栏出口，主面板和 Work 标签改变不会重新取组件，直到折叠或宽度变化。旧浏览器夹具每次切面板重绘整棵侧栏，掩盖了实际启动顺序。

[客户端](../../src/client.js)保留原条目及子插槽归属，接管后通过 DSH 公开的 `slots.provideRoot({})` 生命周期发布新的根绑定，使已经挂载的出口读取新组件。空贡献不增加 props、hooks 或子区域所有者；恢复原组件后释放绑定，再发布恢复结果。DSH 此版本没有公开的组件更新通知接口，此适配不调用私有 core、不改应用包、不靠定时重试或折叠侧栏。注册条目替换时恢复旧条目并接管新条目，卸载时取消订阅、恢复组件和释放绑定。

## 验证

- `node --import tsx --test tests/client.test.mjs`：新测试修复前失败；修复后 13/13 通过，覆盖已挂载出口、迟注册、替换注册及卸载恢复。
- `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4341 pnpm test:browser`：使用隔离测试服务，无真实 HikLink 或模型调用。
- `.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4341 --sidebar-init-only`：修复前复现 Work 选中而侧栏为插件；修复后 3 次冷挂载、9 次模式往返、消息导航通过，0 页面异常。夹具先同步挂载原生侧栏，再加载插件；缓存出口独立订阅根绑定，不因切面板自动刷新。
- 同脚本不带 `--sidebar-init-only`：79 项界面检查通过，0 页面异常，覆盖消息、待办、更多菜单、项目树与窄屏；截图已视觉复核。
- `pnpm test`：136/136 通过；`pnpm typecheck`、`pnpm build` 通过。以上是本任务构建时的源码状态；随后出现的其他任务工作区修改未混入本次提交或重新构建。
- 两次正常退出/启动：旧主进程 77737 → 32050 → 36551。两次启动均直接出现“消息 / 待办事项 / 更多”、OA 入口及 Work 主控页，未操作折叠、缩放或调整侧栏。第一次启动后 3 次 DSH/Work 往返、消息/待办/主控设置导航通过。第二次启动截图再次确认菜单完整。
- 构建摘要：只有 `lib/client.js` 相对备份变化；宿主服务、页面和认证窗口产物摘要一致。profile 的 package.json 与 cordis.patch.yml 摘要前后一致。未派发任务、修改模型/账号或发送测试消息。

## 证据与范围

原始日志与构建回滚备份位于 Git 忽略目录 `.runtime/sidebar-init/`，环境清单位于 `activation.json`。浏览器截图与结果位于 `.runtime/verification/work-surface/`。真实原生界面由 CUA 核验和截图复核。没有新增远端 CI。

仓库缺少 `.environment-operations.json` 和集成标准入口；按用户明确授权的本机重启范围、现有安装入口与核实的桌面 profile 链接执行。当前验证限定于上述 DSH 版本，宿主升级后需重新验证接口和挂载顺序。真实插件热卸载/宿主热替换未执行，相关生命周期由本地测试覆盖。
