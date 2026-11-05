---
status: evidence
updated: 2026-11-05
---
# 原待办上的人工合入确认

之前工作台在 MR 提交后仅提供外部链接，事项收尾依赖生产部署成功。现在卡片展示项目、MR、源分支、目标分支和待批准提交。用户确认后，目标项目接收一次合入命令，并在原卡记录确认人、平台回执和合入后验证。待办通过实际合入版本的本地检查后结束，后续部署结果继续关联。

| 本地验证 | 实际覆盖 |
|---|---|
| `pnpm build`、`pnpm test` | 发布入口编译和全量回归。覆盖 GitLab、GitHub 的合入 API 路径和提交条件、错误项目、旧提交、目标分支变更、保护拒绝、重复请求、重启恢复、响应丢失及自动复核。托管平台响应在测试中模拟。 |
| 真实隔离 Git 仓库与本地进程 | 确认合入提交属于目标分支。即使目标分支又有新提交，仍在实际合入版本运行检查。无关提交、失败检查或缺少验证均保持待处理。 |
| Chromium `--merge-confirmation-only` | 打开、取消、审查期间更新、重新确认、请求持久化、刷新后没有重复按钮、合入后自动验收和原事项结束。在窄屏核对确认窗口。 |

真实 Excel MR 仍留给用户确认。隔离测试只在本机模拟托管平台的写入与回执，没有对业务 MR 发出合入命令。

已完成的项目调查继续观察近期同事项 MR。对仍要跟进的调查，“跟踪关联修复”能在原 ID 上进入待处理，并按完整事项标识查找历史 MR。只读跟踪保留原调查结论和运行记录，不另行派发 worker。

## 本机 DSH 验收

2026-11-05，本机安装源码 `66cad85888f9`，发布目录独立执行 `npm ci --offline`、`pnpm build` 和 `pnpm test`，328 项通过。安装的 DSH Electron 分别运行 controller、channel、image 和 plugin 四项契约，全部通过。Chromium 的 `--merge-confirmation-only` 和 `--answer-submit-only` 回归均通过。

实际升级等到其他项目调查取得 done 回执后再正常退出。停机备份 profile、工作台、会话、附件和存储，重启后恢复原同步状态。原项目、待办、运行 ID 和 profile 配置已核对。

- Excel 原事项 `f2ed315e45122920a70a31fe` 在“待处理”显示“待确认合入”。真实确认窗口展示源分支 `codex/work-f2ed315e4512-excel-drafts`、目标 `develop`、待批准提交 `22eb1e456d57690771d92009a062e918428ad659`。核对后选择“取消”，保存的合入确认数为零，原答案和两次调查保留。GitLab 只读复核为 opened / mergeable，部署回执尚待后续采样。[业务 MR !1](https://iris.hikvision.com.cn/chenzhijie5/algo-test-platform/-/merge_requests/1)
- ilr_308 原事项 `b8301de2e7a67e882da4259c` 通过真实卡片进入“跟踪关联修复”，保留原调查结论和原运行 ID。主控成功采样两条事项，项目接口均可读，尚无关联 ilr_308 的 MR。
- 限制在本机的证据目录为 `.runtime/environment-operations/merge-confirmation-followup-20261105/`，包含停机备份、构建摘要、实际卡片截图与核对记录。合入后验证的成功与失败路径在隔离仓库验证，真实 Excel 合入留给用户决定。
