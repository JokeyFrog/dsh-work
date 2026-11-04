---
status: evidence
updated: 2026-11-04
---
# 主控生命周期补齐验证

结论：PASS（实现、本地回归及真实事项复核核心闭环）；本机完整插件管理页复验仍有下述未执行项。基线 develop / e50eb9c，GitLab 无开放关联 Issue。授权来自用户“按计划补齐缺口”，承接本轮已确认的新消息、事项变化、执行回执、用户补充、到期检查计划及先前本地装载授权。当前契约为[生命周期调度](../controller-lifecycle.md)。集成标准与 local-checks 原文仍缺失，沿用现有本地契约与检查入口。

## 修改与验收条件

1. 独立检查周期不等待消息模型；已具备交办、验收与项目条件的事项可继续下一阶段。
2. 事项变化、运行回执及到期检查进入持久事件队列，每 3 个消息回合保留 1 次事项复核机会；每事项合并最新快照，失败单独退避。
3. 同一只读取证循环支持 lifecycle-event，初始只读目标事项、最多 5 条运行回执与 8 条原始来源。保留八方面覆盖、来源校验、3 分钟、24000 tokens、调用次数限制。
4. 复核结果只写独立建议和受校验的项目推荐，不创建工作、不修改完成状态或授权；提交前校验事项/回执版本。结果独立归档和原生会话轮换，不重新确认来源消息。
5. 运行中默认 30 分钟、待补充 24 小时、其他未结束事项 1 小时复核；到期不是自动执行或发信授权。
6. 回执读取隔离失败、复用在途读取，unknown 只读恢复而不重复派发。已完成历史不批量回放，暂停/屏蔽/忽略事项不再入队。
7. 待办详情显示主控复核摘要、下一步、时间和需要关注提示；展示与实际执行阶段分开。

实现文件：`src/controller-lifecycle.ts`、`src/controller.ts`、`src/controller-retrieval.ts`、`src/controller-context.ts`、`src/controller-schema.ts`、`src/types.ts`、`src/workbench.ts`、`agent/controller.md`、`web/todo-progression.tsx`。回归与文档同步见以下结果。

## 本地验证

| 命令 | 结果 |
|---|---|
| `npm test` | 249/249 PASS，新增 7 项有风险关联的回归 |
| `pnpm build` | PASS，含 `tsc --noEmit` 与宿主/客户端/页面构建 |
| 安装 Electron 运行 `tests/dsh-controller-contract.mjs` | PASS；原生持久记录、token 与模型输出参数等合成契约 |
| 同一入口运行 `tests/dsh-channel-contract.mjs`、`tests/dsh-plugin-contract.mjs` | PASS；通道幂等、插件唯一加载与配置保留 |
| `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4327 pnpm run test:browser` + `.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4327 --lifecycle-review-only` | PASS；实际浏览器在 1920×1080 与 390×844 展开复核，内容可见、无横向溢出、无页面异常，截图人工复核通过 |
| `git diff --check` | PASS |
| `node scripts/codegraph/knowledge.mjs audit --strict-all` / `export` / `node scripts/codegraph/bootstrap.mjs` | PASS；blocking=[]，文档图和代码索引已刷新 |

新增回归：消息模型连续失败时事项仍获得第 4 个入口；提交后的复核重启不重放；到期与变更合并/退避/暂停；旧版本或夹带新事项的输出拒绝；消息模型悬挂时独立启动下一阶段且不重复派发；一个回执失败/慢读不挡其他回执；unknown 恢复只读；事件归档复用摘要并切换会话，不再次确认业务来源。

最初一项合成测试错误地直接重选仍在退避的事件，修正为模拟真实暂停再恢复。浏览器首次断言用了不匹配带标签段落的精确文本，改为包含文本后通过；实际 UI 已正确展开。系统 Python 未安装 Playwright，使用项目已有 `.runtime/ui-venv`，未添加系统依赖。

日志 `.runtime/lifecycle-{tests,typecheck,build,browser,sdk-controller,sdk-channel,sdk-plugin,install}.log`；截图 `.runtime/verification/work-surface/lifecycle-review-{desktop,mobile}.png`。未生成远端 CI 工作流。

## 本机升级

目标 macOS arm64 / DeepSeek Harness 0.2.1-rc.5 / 插件 0.2.0。构建前备份原 lib/dist 和基线 agent；正常退出后备份 hikwork、sessions 与 desktop profile，共 711 个记录文件。原 4 个项目、130 条待办、4 条执行记录，无 active worker；退出前原消息链正常新增事项，因此以停机副本而非更早预检数字为保留基准。

组件清单、基线摘要、产物与源码 SHA256、原始状态核对仅放 `.runtime/environment-operations/lifecycle-20261104/`；备份目录 0700、文件 0600，凭据不写入文档。`pnpm run install:dsh` 通过，安装记录 `.runtime/install-backups/2026-11-04T13-34-23.978Z`。desktop package.json 与 cordis.patch.yml 和停机副本逐字一致；模型、账号保留。新应用/后端 PID 96436/96460，插件通过当前仓库 symlink 加载。只读核对 4 项目、130 待办、4 执行记录 ID 全保留，49 个原会话文件存在且原字节前缀 SHA256 一致。启动后持久登记 115 个事项快照、114 个待复核事件，未启动真实 worker；旧活动会话 d449a6f1 已切换至 760e639b，消息链仍在运行。当前 Work 消息/待办页面正常。原生插件页在读取时用户切换了界面，因此停止自动导航；本次没有取得最终卡片启用截图，唯一加载由配置保持、安装 SDK 契约和新进程实际工作台运行共同核对。

21:40 真实第一条事项事件成功提交：目标事项数 1、新消息数 0、查询回执数 1（初始完整待办读取）、八方面 coverage 齐全。Todo.review 已落库，完成事件标识存在，待复核事件从 114 降至 113。复核原生记录已存在于独立分段归档，completedRound 清除，活动会话切至 41b40090（较停机前增加 2 个分段），随后继续消息回合。对照停机副本，该事项原来源、state、autoAdvance、action、followupAction、confirmedProject、acceptance 均保持一致。详见运行目录 runtime-verification.json 和 live-event-checks.json。此项使用已有真实业务只读复核，没有额外发送测试联系人消息或手动派发 worker。

本次没有经历真实 30 分钟/24 小时到期，未主动制造生产失败、未知回执或重跑业务 worker；这些由本地合成回归覆盖。未取得最终插件管理页卡片快照，因此完整桌面插件清单验收保留此缺口，不把核心闭环 PASS 表述为所有部署检查已完成。

## 边界

模型质量和连接仍影响语义复核；固定检查间隔是内部复核周期，不是外部业务截止日期。事项变化可合并，原始回执保留；没有引入跨事项业务依赖图。状态写队列仍可能等待外部同步/发送，不承诺硬实时。新输入对运行中 worker 的修改继续保持现有边界。真实业务执行、联系人澄清发送及长时间周期未通过本次主动操作验证，相关路径使用隔离测试；不会用合成结果冒充真实业务验收。
