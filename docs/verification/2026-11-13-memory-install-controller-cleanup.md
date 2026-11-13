---
status: evidence
updated: 2026-11-13
---
# 记忆中心主控安装残留清理

基线 origin/develop `000362cab66d384f89cb4c4f1ef853167d740bc0`，任务分支 `codex/memory-install-controller-cleanup-20261113`。用户指出安装已改为在目标项目直接新建安装对话，应清理主控安装路径。验收依据为[当前契约](../memory-center.md) MC-06、MC-08、MC-11。

## 定位与修复

界面安装路由已经直接调用独立项目安装队列，未依赖主控启用或忙闲。但主控仍注册 `amr_memory_catalog`、`amr_memory_plan_install` 和 `amr_memory_install` 三个工具，指令仍引导模型调用它们；原用户输入捕获/消费逻辑和自然语言授权解析也在运行。安装执行器另保留缺少项目安装会话时直接执行旧请求的兼容分支。

本轮移除三个主控安装工具、技能查询中的安装计划方法、自然语言规划与用户输入拦截；主控工具守卫收紧为知识和技能两个查询入口。计划与提交方法仅由界面入队流程内部使用。安装执行必须关联明确的项目安装会话，旧无会话请求保留历史且拒绝执行；项目会话中的逐项安装工具与幂等回执继续保留。运行指令和当前契约同步修正。

安装队列的 `controllerSignal` 实际是工作台生命周期信号，只在退出/登出时取消；它与主控配置无关，本轮保留。手动暂停仍延后安装队列，HikLink 自动认证恢复不阻断已关联的平台身份。

## 验证

- 修改前运行 `node --import tsx --test --test-name-pattern='legacy controller requests|controller exposes only' tests/memory-center.test.ts`：两个回归均失败。实测主控暴露五个工具而非两个；旧无安装会话请求未拒绝且写入资源。
- 修改后 `node --import tsx --test tests/memory-center.test.ts tests/memory-resources.test.ts tests/memory-mcp-session.test.ts`：21/21 通过，覆盖无主控独立安装、每项目会话、幂等、未知交接、旧请求拒绝、账号/目录边界、配置冲突及 MCP 会话。
- `pnpm test`：891/891 通过。`pnpm run build`：类型检查及生产构建通过；已有 macOS Keychain API 弃用提示保留。
- 安装的 DSH / SDK **0.2.2-rc.2**：用应用 Electron 的 Node 模式运行 `tests/dsh-memory-contract.mjs`、`tests/dsh-controller-contract.mjs`、`tests/dsh-channel-contract.mjs`，全部通过。真实工具注册表只向主控暴露两个查询，主控和其他会话均不能调用项目安装工具；隔离安装 Agent 仍可安装，模拟宿主会话保持目标 workspace 和模型。仅使用模拟模型、隔离上下文及临时目录。
- `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4348 pnpm run test:browser` 启动隔离模拟服务；复用既有 Python 环境运行 `tests/work_surface_browser.py --memory-center-only --base-url http://127.0.0.1:4348`，1920×1080 真实 Chromium 通过资源切换、多选、模拟安装提交、独立对话入口和平台连接检查。
- CodeGraph bootstrap、`audit --strict-all` 和 export 通过；阻断及本地缺口为 0。新工作区补齐 Git 忽略的官方 Mac 认证程序，SHA-256 与来源记录一致。保留既有两条未取回原文的历史证据，与本轮验收无关。`git diff --check` 通过。

原始日志位于本任务忽略目录 `.runtime/verification/memory-install-cleanup/`，浏览器截图沿用 `.runtime/verification/work-surface/`。首次用普通 Node 运行 SDK 脚本因不能读取 app.asar 失败，改用应用 Electron 后通过；首次文档审计因新工作区缺少忽略的官方程序失败，补齐并核对摘要后通过。

本轮未重载正在运行的本机插件，未创建真实主控或项目安装对话，未修改真实项目资源或部署平台服务。真实对话验收继续遵循用户此前的确认约定。
