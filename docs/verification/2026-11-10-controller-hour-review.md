---
status: evidence
updated: 2026-11-10
---
# 主控小时复盘与 DSH 接口修复验收

## 实现

针对[近一小时审计](../analysis/2026-11-10-controller-hour-review.md)确认的问题：

- [独立回复通道](../../src/unanswered-replies.ts)绑定真实宿主方法，恢复 this。
- [DSH 边界](../../src/dsh.ts)统一使用 0.2.2-rc.1 的 Agent.model.select/current，删除旧模型选择接口调用；模型选择只作用于当前会话，不写桌面默认配置。
- control 明确 JSON 输出形状。已解析 JSON 未通过结果 schema 时，携带原输入、候选、错误和由实际 Zod schema 生成的协议，最多进行一次无工具格式纠正；第二次仍严格校验，复用调用方取消/截止信号，每次仍检查 token 上限。格式纠正不跳过来源、权限或独立答复校验。JSON 语法损坏、连接失败和业务证据错误仍按原流程失败退避，不自动补证。
- [事项复核](../../src/controller.ts)先在副本应用并校验后续判断，再替换已接纳复核与路由；被拒绝的参与者证据不会污染旧摘要或产生成功归档。
- [主控指令](../../agent/controller.md)区分图片可见内容、本人陈述和推断；对旧检出/当前部署差异保留版本不确定性；只索取最小脱敏证据。

## 本地检查

日志统一位于 Git 忽略的 `.runtime/controller-hour-review/`。

| 命令 | 结果 |
|---|---|
| `node --import tsx --test --test-name-pattern='preserves the real DSH host receiver\|selects the current Agent model' tests/controller.test.ts` | 修复前 2 失败，修复后 2 通过；真实宿主扫描与新接口选择，原会话 ID 保留 |
| `node --import tsx --test --test-name-pattern='rejected lifecycle follow-up\|investigation handoff' tests/controller.test.ts` | 污染用例修复前失败；修复后 3 项通过，包含拒绝后内存/磁盘一致及原图调查交接 |
| `node --import tsx --test tests/dsh-result.test.ts` | 修复前 2 失败/1 通过；修复后 3 通过，覆盖纠正成功、持续无效只调用两次、取消后不重试 |
| `pnpm test` | PASS：499 项，0 失败 |
| `pnpm build` | PASS：TypeScript、宿主、客户端和页面构建 |
| `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-controller-contract.mjs` | PASS：安装的 0.2.2-rc.1 AgentModel 实际选择事件、原生上下文、压缩/续接、token、模型目录和 Responses 输出参数；模型和网络为合成 |
| 同上 Electron 入口执行 `tests/dsh-image-contract.mjs` | PASS：真实附件入站、解码、持久化、重启读取及原图调查交接；模型为合成 |
| 同上 Electron 入口执行 `tests/dsh-channel-contract.mjs` | PASS：真实 Cordis 恢复、会话记录、去重与隐私边界；不连接真实通道 |
| 同上 Electron 入口执行 `tests/dsh-plugin-contract.mjs` | PASS：隔离 profile 的 bundle 登记、单实例、重复安装/卸载与配置数据保留 |
| `git diff --check` | PASS |
| `node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`node scripts/codegraph/bootstrap.mjs` | PASS：本地引用缺口 0；根指引的两份缺失文件已如实登记 unavailable，不作为恢复的证据 |

安装 SDK 复核同时发现旧测试假定 buildModelCatalog 为公开导出、忽略新请求头 waterfall，且假定重复图片入站必然报错；测试已改用当前公开模型目录方法、同步请求头钩子和幂等图片入站行为，保留原始上传字节和重放断言。

## 边界

没有界面代码变化，本次不重复页面截图测试。真实桌面仍运行 `5f059bc`，本次未安装、重载、发送主控验收输入、向联系人发信或调度真实 worker。没有修改 DSH 应用本身。未回写旧事项或修复游标。

指令改进仅完成内容核对，未用真实模型验证其语义效果；单元与 SDK 测试不能证明推断质量已达某准确率。近一小时完整失败率受原记录保留方式限制，详见审计报告。结论 **PARTIAL PASS** 指真实恢复未验收；本地实现与回归通过。

## 修改文件

实现：`src/dsh.ts`、`src/unanswered-replies.ts`、`src/controller.ts`、`agent/controller.md`。
回归：`tests/controller.test.ts`、`tests/core.test.ts`、`tests/dsh-admission.test.ts`、`tests/dsh-result.test.ts`、`tests/dsh-controller-contract.mjs`、`tests/dsh-image-contract.mjs`。
记录：本报告、审计报告、`docs/controller.md`、`docs/environments/local-dsh.md`、CodeGraph 开发工具摘要、项目源映射、开发记录、引用策略及文档图。
