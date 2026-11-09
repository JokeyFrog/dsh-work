---
status: evidence
updated: 2026-11-09
---
# 已关闭事项原因显示：合入与本机部署

用户要求合入 develop、部署新版插件并重载本机 DSH。将关闭原因修复 `82e238c` 合入当时的 `origin/develop`（`e34b197`），发布源码为合并提交 `778de9110dcb7545cd69ed712e0c5e954da3ea35`。本记录后续文档提交不属于已发布的插件源码。合并仅在独立工作区中处理生成的文档图冲突，重新导出并检查，无本地业务代码覆盖。

## 合并与发布检查

| 检查 | 结果 |
| --- | --- |
| 合并后 `pnpm test`、`pnpm run build` | PASS：435 项测试通过；类型检查及插件构建通过。 |
| 安装的 DSH Electron 运行 `tests/dsh-controller-contract.mjs`、`tests/dsh-channel-contract.mjs`、`tests/dsh-plugin-contract.mjs` | PASS：隔离环境中的主控、通道及插件登记契约通过。 |
| 独立发布目录构建、`npm ls --depth=0 --offline`、锁文件摘要 | PASS：依赖从上一安装目录复制，锁文件摘要一致，独立构建的宿主和网页产物与合并验证产物摘要一致。 |
| 官方 HikLink 文件摘要、可执行权限、`getVendorBinaryPath()` 和 `execVendor(['login', '--help'])` | PASS：Mac、Windows 文件均与来源摘要一致，帮助命令退出码为 0；未运行登录或读取凭据。 |
| 发布目录 `tests/work_surface_browser.py --closure-only` | PASS：关闭、重开、刷新、长原因和桌面/手机宽度显示均通过，无页面异常与横向溢出。 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all`、`export` | PASS：补齐被 Git 忽略的官方组件后重新生成文档图，本地引用缺口为 0。 |

## 真实 DSH 验收

升级前没有 queued/running/unknown worker、发送中的消息或待发送通道通知；主控正在持续后台整理。按用户的重载授权正常退出，确认旧主进程和后端退出后，在受限目录备份原构建、desktop profile、`~/.dsh/hikwork` 和 `~/.dsh/sessions`。从旧发布目录 `fa3f42b0fa47` 原子切换到独立发布目录 `778de9110dcb` 并运行安装脚本；旧目录保留作为回滚来源。

原生插件列表中的 `dsh-amr-test-work` 显示启用；Work 的已关闭筛选展示 13 项，13 项收起摘要均可见关闭原因。新旧进程不同，安装路径与 26 项发布文件摘要一致；profile 除预期插件路径外未变化。重启后通道在线、主控恢复后台运行且无控制器或通知错误。

停机备份与重启后按 ID 对照：6 个项目、156 项待办、4,786 条消息、31 条运行记录和 8 条回复均无缺失；1,494 个原会话文件、673 个主控会话分段、1,503 个已整理消息 ID 和 75 个同步游标键均保留，已整理 ID 无重复。账号、暂停设置、主控 ID、当前会话、助理配置和已有工作记忆均保留。重启后主控已完成一个后台回合并进入下一回合，未报告控制器错误；后台同步和主控继续运行，上述数量为验收时的快照。

本次真实界面验证为只读检查，没有关闭、重开或修改真实事项，也未对外发送验收消息。验收关注插件重启、原生登记、关闭原因与数据保留，不将隔离模型契约或界面检查视为真实业务执行验收。备份、计划、发布摘要与脱敏结果位于 Git 忽略的 `.runtime/environment-operations/closure-reason-20261109/`。
