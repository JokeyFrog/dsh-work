---
status: evidence
updated: 2026-11-04
---
# 主控进展通知宿主依赖修复

范围来自用户直接要求：修复 `cannot get property "sessions" without inject`，部署到当前插件并验证；不向真实联系人发消息。GitLab 无开放关联 Issue。适用 DSH 0.2.1-rc.5 / 工作台 0.2.0。

## 根因与实现

主控执行记录由 `DshHost.controllerRecord` 写入原生 Session，再调用 `ctx.sessions.flush` 持久化。生产插件 `src/index.ts` 未声明 sessions 依赖；真实 Cordis 子插件访问时抛错。异常被通知队列记录为 noticeError，记录停在 pending；append 已发生，flush 尚未完成，因此修复后的重试必须沿用稳定 rpcId 去重。

只在生产 inject 中补充 sessions，不绕过宿主依赖检查，不缓存服务来跨越已卸载上下文，不更改发送授权。现有稳定记录标识和队列恢复路径继续使用。

原 SDK 测试用普通对象模拟上下文，无法发现缺失注入。测试改为已安装 Cordis 的 sibling provider/consumer 插件，并读取生产 inject 列表：缺失 sessions 的负对照稳定复现同句错误；完整依赖使原记录重试完成 flush，恢复和重载均不重复。卸载后的旧上下文仍被拒绝，重载使用新上下文。

## 本地验证

| 命令 | 结果 |
|---|---|
| `ELECTRON_RUN_AS_NODE=1 <DSH executable> tests/dsh-channel-contract.mjs`（修复前） | 连续两次复现 `cannot get property "sessions" without inject`，定位至 controllerRecord 的 flush |
| 同一命令（修复后） | 通过；含真实 Cordis 依赖、失败后重试、事件回放、去重、卸载和重载 |
| `pnpm test` | 209/209 通过 |
| `pnpm run typecheck` | 通过 |
| `pnpm build` | 全组件构建通过 |
| `ELECTRON_RUN_AS_NODE=1 <DSH executable> tests/dsh-controller-contract.mjs` | 通过，原生上下文、压缩和 token 预算契约未退化 |

复现与测试日志：`.runtime/notice-injection/`。原命令使用 `/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness`，安装 SDK 版本未替换。合成 SDK 测试没有加载真实 profile、模型或联系人。

## 部署

证据目录 `.runtime/environment-operations/notice-injection-20261104/` 包含组件计划、原产物归档、停机持久数据备份、构建与安装日志、摘要及前后状态。保留模型、账号凭据、历史和所有项目。当前 3 条运行均已结束，无已交办事项；现有 6 条 pending 原生进展通知全部来自 FOLLOWUP-1104-A/B 和 TOKEN-1104 隔离验收，目标是当前用户已绑定的主控 Bot。

## 真实验收结果

结论：**PASS**。当前应用主进程 21622、宿主 21646；安装链接保持指向本仓库。宿主 SHA256 为 `0eb35e42ca393f63bf28817ad9f709180d1d207ed7063425c7eb78a2428d1b32`，已与部署清单一致。未修改 DSH 应用、SDK 或账号凭据，profile 文件摘要一致。

- 重启后 6 条原 pending 原生通知全部变为 queued，全部通知队列 pending=0，noticeError 清空。
- 停机前持久会话里 6 个稳定 rpcId 的计数为 `[1,0,0,0,0,0]`：第一条已 append 但未成功 flush。恢复后解压 DSH 持久日志，计数为 `[1,1,1,1,1,1]`，重复扫描后不增长。
- 实际 DSH 设置页不再显示注入错误；打开原生主控会话，可见 FOLLOWUP-1104-A/B 与 TOKEN-1104 的调查进展和结果。未新增测试输入或工作任务。
- 原 128 项待办、3 条运行、4 个项目 ID 保留；运行列表没有新增。普通联系人 outgoingMessages 仍为原 12 条，回复列表仍为 0，内容与停机前完全一致。未向真实联系人发消息。

当前用户已绑定的本人主控 Bot 沿用既有同步路径处理恢复记录；这不等同向消息来源联系人发信，也不新增发送授权。queued 表示已交给既有同步流程，不能据此承诺上游用户已读。

原始证据为本次 runtime 目录的 baseline.json、acceptance.json、state-before.json、data-before.tar、artifacts-before.tar。测试日志保留精确报错；没有增加调试日志或临时线上入口。服务未就绪/插件卸载仍由宿主拒绝使用旧上下文，未添加绕过校验的兜底。真实联系人澄清与发信按用户要求未联调。
