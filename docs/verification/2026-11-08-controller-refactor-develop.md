---
status: evidence
updated: 2026-11-08
---
# 主控自动调查与上线通知的 develop 集成验收

以 develop 的 `7a46dfe` 为基线，依次选取本轮两个提交，保留原提交号以供追溯。

| 内容 | 源提交 | develop 上的提交 |
| --- | --- | --- |
| 人工合入调查、查询恢复和上线通知 | `b07fb10` | `3e5f5d0` |
| 项目证据、部署回执和通知判定重构 | `e5cd86d` | `26cd3df` |

两次移植都只在文档图快照发生冲突，分别从合并后的文档重新导出。逐文件比对确认，本轮涉及的 agent、src、web 和 tests 文件与源提交内容一致。源分支另有独立的 HikLink 登录修复，本次保留 develop 原有的登录实现与测试。功能文件清单见[人工合入调查验收](2026-11-08-controller-continuity.md)和[证据与通知重构验收](2026-11-08-controller-refactor.md)。

## 功能验证

验证对象为 `26cd3dfa3ac44b8e442deea45630217342103720`。下列检查均在独立的本地工作副本执行。

| 实际入口 | 结果 |
| --- | --- |
| `npm test` | 419 项通过，0 跳过。覆盖人工 MR 差异答复原请求、上线后通知同一请求人、发送结果不明时去重、撤回通知、部署回执冲突和项目关闭后中止旧调查。 |
| `npm run build` | TypeScript、宿主、客户端和工作台构建通过。 |
| 已安装 DSH 的 Electron 在 `ELECTRON_RUN_AS_NODE=1` 下分别运行 `tests/dsh-controller-contract.mjs`、`tests/dsh-channel-contract.mjs`、`tests/dsh-plugin-contract.mjs` | 隔离主控会话、通道、插件发现与重复安装检查全部通过。 |
| `tests/work_surface_browser.py` 的 `--auto-progress-only`、`--lifecycle-review-only`、`--merge-confirmation-only` | Chromium 通过上线通知待核对、事项复核、确认合入、回执持久化及原事项结束流程；桌面截图可见“上线通知 · 发送结果待核对”。 |
| `tests/work_surface_browser.py` 普通流程 | 79 项通过，0 个页面错误。 |
| `node --import tsx` 调用当前版本的 readProjectActivity、readMergeDiff、mergeIncludedInDeployment | 公司 GitLab 只读返回 4 条已合入 MR。读到 !4 在 `e2cdfc27` 的 6000 字符差异片段，并通过同仓库同版本核对。 |
| `node scripts/codegraph/bootstrap.mjs`、`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`git diff --check` | 索引重建、引用检查、文档图导出和差异检查通过，本地引用缺口为 0。 |

浏览器使用仓库的 with_server.py 运行 browser-fixture.ts，设置 `FIXTURE_CONTROLLER=1`。端口 4427 用于自动跟进，4428 用于普通流程，4429 用于生命周期复核，4430 额外启用 `FIXTURE_MERGE=1` 用于合入确认。普通流程首次启动时漏设模拟主控，等待“通道设置”超时，修正测试配置后重新执行。

原始日志在本工作副本的 .runtime/verification/controller-integration，截图在 .runtime/verification/work-surface。DSH 测试使用隔离数据和合成模型。本次没有重载正在使用的桌面插件、部署业务服务或给真实联系人发信。
