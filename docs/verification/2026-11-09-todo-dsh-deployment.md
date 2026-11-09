---
status: evidence
updated: 2026-11-09
---
# 待办优化在本机 DSH 生效

用户要求部署最新 develop，重启后验证待办界面。选定版本为 `3baa901c64ba77d6feabd901c095abad7e77f471`，待办功能来自 `0d408ff`。独立发布目录为 .runtime/releases/3baa901c64ba，之前安装目录 .runtime/releases/491dbb6 保留。

## 发布组成

宿主 lib/index.js、客户端 lib/client.js、dist 及 agent 按选定版本重新构建。完整依赖树的 package-lock 与已验证副本一致。官方 macOS 认证二进制 SHA256 与来源记录一致，执行权限和 getVendorBinaryPath、execVendor login --help 检查通过。DSH 应用及 SDK 保持 0.2.1-rc.5。

本机此前已授权应用的钥匙串修复尚未进入 develop。为保留后台无凭据弹窗行为，本次仅保留 vendor/hiklink-cli/src/auth.mjs 和 cli.mjs 两份已安装文件，逐字核对其来源为 `c4bf488`。发布以 develop 为主体，并在组件清单中单独记录该修复。两份保留文件通过 Node 和安装 Electron 的各 10 项认证回归。

## 正常重启与真实页面

等待用户在 DSH 执行的其他任务结束后，正常退出旧进程 66038/66071。退出后完整备份 hikwork、sessions 与 desktop profile，原子切换插件链接并运行 `pnpm run install:dsh`。profile 仅插件依赖路径变化，patch 配置和启动前的 state 字节保持一致。

从原应用入口启动后，新进程为 14649/14675，后端监听 127.0.0.1:51789。实际安装链接及 25 份构建和发布文件的摘要均与组件清单匹配。

原生 DSH 中实际核对了下列页面和交互，截图在本次验收工具会话中保留。

- 全局待办列表使用分隔线排布，标题、状态与阻塞、项目与来源时间有清晰层级。按钮已收紧为本次构建的紧凑样式，次要操作使用省略号。
- 未选择事项时批量按钮收起，勾选一项后显示“已选 1 / 122 项”和批量处理，整行高亮。随后取消选择，恢复未选择状态。
- 省略号菜单可展开；项目内事项的改项目、暂停、关闭和忽略位于菜单中。真实澄清窗口可以打开并显示原问题，关闭后回到待办。
- 原生“已安装插件”中有 dsh-amr-test-work，启用开关为 on；DSH 与 Work 可以往返。原待办的确认合入等业务按钮未执行。

## 数据保留与本地检查

停机备份为 .runtime/environment-operations/todo-develop-20261109/stopped-backup。该证据目录、备份、配置和会话均以受限权限保存。

| 核对项 | 结果 |
| --- | --- |
| 项目、待办、执行记录、消息 | 原 6 个项目、156 项待办、31 条执行记录、5179 条消息的全部 ID 保留；每个原待办对象完全一致。 |
| 历史会话与配置 | 1488 份原会话文件按原始长度逐一核对 SHA256；账号配置、工作台暂停状态及 profile 的非插件路径字段保持一致。 |
| `pnpm run build`、`pnpm test` | 发布目录构建通过，419 项测试通过，0 失败、0 跳过。 |
| 安装 Electron 执行 tests/dsh-controller-contract.mjs、tests/dsh-channel-contract.mjs、tests/dsh-plugin-contract.mjs | 三项隔离 SDK 检查通过。 |
| `tests/work_surface_browser.py --todo-actions-only` | 发布目录的行操作、100 项选择、键盘、桌面及触屏检查通过，实测桌面控件高 28px，触屏至少 36px。模拟服务端口 4461，与真实页面验收分别记录。 |
| CodeGraph bootstrap、knowledge audit --strict-all、knowledge export、`git diff --check` | 索引与差异检查通过，本地引用缺口为 0。 |

构建文件摘要、授权范围、回滚副本及逐项结果位于 .runtime/environment-operations/todo-develop-20261109。acceptance.json 的部署状态为 success。

## 当前边界

HikLink 登录在升级前后均已过期，界面继续提示重新登录。工作台原本处于暂停状态；本轮未运行真实模型、发送消息或派发业务任务。该限制不影响本次原生待办页面的显示与交互验收。
