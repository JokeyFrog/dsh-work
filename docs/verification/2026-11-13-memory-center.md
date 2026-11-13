---
status: evidence
updated: 2026-11-13
---
# 记忆中心接入验证

本文保留初始嵌入页面及主控交接的历史验证。用户后续修订需求后的实现及当前结果见[原生资源与项目安装验收](2026-11-13-memory-native-resources.md)。

开发基线 origin/develop `bd23f2870f929cc48a28aa3c1e9f150deaddab6b`，任务分支 `codex/memory-center-integration-20261113`。完整验收定义见[当前契约](../memory-center.md)。

- 完整 Node 回归：867/867 通过，包含新安装边界、身份隔离及完整页面代理 13 项。
- `npm run build`：类型检查、前后端构建及原生登录组件通过。
- 既有真实 DSH SDK 的 controller contract，以及新增的真实 scoped registry contract：通过。主控全局工具限制、项目隔离、自动 worker 不扩权、目录复核和释放均验证，无真实账户写入。
- `test:ui --memory-center-only`：1920×1080 真实 Chromium 中通过菜单顺序、四页签、项目/资源多选、不可安装状态、单击后台交接（不切页、不展示发送指令）、平台连接及横向布局检查；21 项既有样式及主题检查也通过；外部中心页面和接口使用明确的模拟数据。
- 本机既有云端 DSH 凭据的真实 `/auth/me`：真实 robot-sso、active、与 OA 用户一致。

模拟界面截图与原始输出保存在忽略的 `.runtime/verification/work-surface/` 和 `.runtime/memory-center/`。上述结果不表示已加载本机新插件，也不替代远端中心页面、SSO 交换、MCP 查询和真实项目安装验收；部署结果在完成后补充。

补充会话兼容回归：真实 SDK 的有状态 Streamable HTTP 服务先拒绝裸工具请求，再验证客户端初始化、会话头、实际工具调用、会话释放；最终连接使用官方 SDK 1.32.2，依赖锁同步。

## MCP 客户端依赖修复

最终客户端锁定官方 SDK 1.32.2，覆盖其公开的凭据重定向修复；原会话兼容回归、867 项完整测试和构建再次通过。`npm audit` 为 0 项。中心既有服务端依赖未在本次接口接入中作全局升级。

## 已安装本机版本

本机已正常退出 DSH，在停止状态备份 desktop profile、业务状态和已有凭据，切换插件至 develop 合并提交 `9ecc23becc5a79cf5ae8ef4526a5faebc38499f0` 后正常启动。原有项目 ID、待办 ID 及消息数量复核保留。原生 Work 侧栏已观察到“记忆中心”紧跟“待办事项”。真实主控规则文件已刷新，未创建新的业务会话或更换模型。使用新增且不关联任何联系人/Bot 的隔离项目验收安装。

补充：真实页面验收检查各页实际路由组件，避免仅因全局菜单含有同名文字而误判页面已加载。
