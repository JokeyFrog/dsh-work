---
status: evidence
updated: 2026-11-04
---
# 统一样式真实 DSH 重启验收

结论：PASS（本机重启与真实界面视觉验收）。不代表主控模型连接问题已恢复。

适用 amr-test-work 0.2.0 / 本机 DSH 0.2.1-rc.5。用户明确授权正常重启，使样式生效并检查按钮、标签与顶部 Tab；随后要求核对远端 `7e80b9e` 是否覆盖了样式优化。

## 提交与生效原因

- 最初本地 HEAD 和 origin/develop 缓存均为样式提交 `1988b54`，运行进程早于构建产物启动。对该提交做隔离构建后，现有 `lib/index.js`、`lib/client.js` 和三项页面产物 SHA256 全部一致，证明样式未从本地产物中丢失。
- 经用户指出后，通过 GitLab API 找到 `7e80b9ebc1a60b2c20c9b04098b38657516e3eca`，其直接父提交为 `1988b547ce774b5a1b9c7287ded98a88`。执行 `git fetch origin` 后，以 `git merge --ff-only origin/develop` 取回；未改写本地未提交的主控工作。
- `7e80b9e` 仅变更 `src/hiklink.ts`、`web/style.css`、`web/work-overview.tsx`，包含 Windows 子进程隐藏窗口、概览紧凑间距和异常悬浮提示，没有撤销公共按钮、标签或顶部模式控件。但新增提示单独写了 11px 和固定深色配色，未遵循[公共规范](../ui-style.md)。本轮将其改为 12px 辅助字号、主题背景/文字/圆角/阴影/箭头，补上键盘聚焦轮廓，保留其提示功能。
- 此前只核对本地缓存就断言“未覆盖”不充分；最终结论来自实际取回的提交差异。未显示新效果的主要原因是旧客户端未重载，新增提示框则有一处独立样式遗漏。

## 重启与保留

环境登记为 `local-desktop-dsh`，使用 environment-operations 项目契约。选定部署为隔离的 **7e80b9e + 本轮提示样式修复**：不从存在其他工作内容的主目录直接构建。后续并行工作提交的 `9591ad8` 主控请求调整未混入本次宿主构建；本报告只验收本次选定的界面发布，不宣称运行中的宿主等同于之后的完整分支 HEAD。

正常退出前没有运行中的 worker。通过应用菜单退出，核对原主进程 `41856` 及后端 `41880` 均退出；停机后备份 profile、hikwork 和 sessions，另保留旧 lib、dist、agent。所有备份位于 `.runtime/environment-operations/ui-style-1988b54-20261104/`，目录 0700、文件 0600；凭据未进入文档。

只替换隔离构建的 lib、dist，安装链接保持指向本仓库，agent、DSH 应用和 SDK 保留。正常启动后主进程为 `22441`、后端为 `22471`。未修改账号配置、主控开关、模型或派发规则，未发送测试消息、交办/执行待办或清理数据。原有自动同步和整理按原配置恢复。

重启后核对：4 个项目、128 项待办、4 条执行记录、94 个会话、5 个 Bot 的原 ID 均在，5 项 profile 文件摘要不变；80 个会话文件均保留，1 个活动日志正常追加。6 条消息在检查期间越过既定 15 天窗口，缺失项全部符合过期条件；没有其他消息缺失。6 项运行产物摘要与部署记录一致。

## 实际检查与结果

| 检查 | 结果 |
|---|---|
| 选定源码隔离运行 TypeScript 编译器 `--noEmit`、`node scripts/build.mjs`、`pnpm test` | PASS，226 项测试 |
| 安装的 Electron 以 `ELECTRON_RUN_AS_NODE=1` 执行 `tests/dsh-plugin-contract.mjs` | PASS，原生插件登记、唯一加载、迁移和配置保留 |
| 同方式执行 `tests/dsh-controller-contract.mjs`、`tests/dsh-channel-contract.mjs` | PASS，隔离会话/合成模型，不操作真实账号 |
| 隔离发布目录运行 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4354 pnpm test:browser`，再运行 `tests/work_surface_browser.py --base-url http://127.0.0.1:4354 --styles-only`，附本机原生主题和控件 CSS 参数 | PASS，31 项，0 页面异常；含新增悬浮提示字号、主题色及键盘聚焦 |
| 真实 DSH 主控设置与待办页面 | PASS，按钮、表单标签、状态文字清晰、层级一致，无明显重叠 |
| 真实 DSH / Work 三次往返 | PASS，顶部切换紧凑、位置稳定；配置为 28px 按钮 + 2px 内边距，总高 32px / 顶距 8px，文字 14px |
| 原生“已安装插件” | PASS，dsh-amr-test-work 卡片存在且启用 |
| 真实概览异常悬浮提示 | PASS，功能保留；新主题样式可见、文字完整换行 |
| 数据、profile 与产物摘要 | PASS，按上述过期和追加边界核对 |

真实视觉验收使用当前实际窗口；原生数值精确对照在隔离生产构建中完成。尝试从 DevTools 读取真实计算样式时遇到浏览器粘贴保护，未绕过，随后关闭工具并以真实截图/交互完成检查；不声称已从真实窗口控制台读取计算样式。原主控的 `TRANSPORT / Connection error` 在重启前已存在，本轮没有修改模型或将自动重试状态当成连接恢复证据。

截图原名：`native-controller.png`、`native-todos.png`、`native-dsh-mode.png`、`native-plugin-enabled.png`、`native-overview-popover.png`，位于上述运行目录；原始本地页面和日志可能包含内部业务数据，不提交。不可变发布输入、副本、摘要及 `record.json` 保留于运行目录。完整 79 项交互回归本轮未重跑；本轮以 31 项样式回归和真实宿主操作验证直接相关范围。
