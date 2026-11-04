---
status: evidence
updated: 2026-11-04
---
# 统一 token 预算验证

用户直接要求后台统一 token 计量、取消项目调查 85KB 限制，主控按模型容量及问题复杂度自动分配，并部署验证；禁止向真实联系人发消息。无开放关联 GitLab Issue。范围不包含并行进行的界面修改。

## 实现

- DSH tokenMeter 统一后台完整请求、上下文装配、项目说明裁剪、摘要分批和轮换；请求前估算不冒充供应商最终 usage。
- 模型硬上限为 `floor(capacity × .7) - output - 2048`；simple / standard / deep 从 35% / 60% / 85% 起步，按证据需求的 120% 扩容至硬上限。模型可建议复杂度，规则和证据增长可提升，无需用户设置。
- 原生业务资料根据当前模型及压缩后剩余额度重装配。必需来源与关联事项保持完整；超出硬容量明确失败，不静默处理残缺输入。
- 调查每步（含工具结果之后）检查选中模型、会话及待追加消息；策略与测量结果原子持久化，支持重启和模型切换。read/glob/grep、交办、暂停、发信边界保持原逻辑。
- 取消固定 40 条短回复轮换及摘要批次固定字节上限；总结的 1200 字符限制仍作为简短交接输出要求保留。

## 本地命令与结果

| 命令/入口 | 结果 |
|---|---|
| `pnpm test` | 203/203 通过，包含来源隔离、自动调查、批量交办、暂停及新增预算回归 |
| `pnpm run typecheck` | 通过 |
| 隔离源码副本运行 TypeScript `--noEmit`、`node scripts/build.mjs` | 通过，宿主、客户端、界面和原生登录组件完整构建 |
| 隔离副本 `node --import tsx --test tests/*.test.ts tests/*.test.mjs` | 203/203 通过 |
| `ELECTRON_RUN_AS_NODE=1 <DSH executable> tests/dsh-controller-contract.mjs` | 已安装 SDK 的 tokenMeter、真实 Session/压缩、后台及调查 >85KB 证据准入通过；模型为合成响应 |
| 同上执行 `tests/dsh-channel-contract.mjs` | 原生可见记录、去重及恢复契约通过；未发送真实消息 |
| `pnpm run install:dsh` | 已安装，现有数据保留 |

新增覆盖：中文证据 UTF-8 超过 84940 字节但 token 额度内可以进入后台；500K/1M 自适应；复杂度和证据增长；工具结果空输入步骤；重启后恢复调查策略；切换到 131072 窗口自动压缩；压缩后仍超限拒绝；60 条短回复不提前轮换。

隔离副本采用基线 5df064281da1d4aa7f8e0e2c6caf2df6b355c25b 加本次明确文件，避免带入其他界面工作。副本的 pnpm shim 对依赖目录符号链接解析失败，改用已安装 TypeScript 的绝对入口执行同一检查，随后构建、203 项测试通过。构建脚本本身未修改。

## 本机部署证据

证据及备份：`.runtime/environment-operations/token-context-20261104/`；普通测试日志：`.runtime/token-context/`。旧 lib/dist/agent、停机后的 hikwork/sessions/profile 均有权限受限备份。正常退出旧 DSH 进程后安装，重新从应用入口启动；未修改账号凭据或清理 Cookie。

部署前 127 项待办、2 条已结束运行、4 个项目、0 条回复；没有执行中的 worker，也没有交办中的事项。重启后原 ID 全部保留，最初配置摘要一致。后台实际持久状态已为 unit=tokens，Grok 本轮自动分配约 28.8 万 tokens、估算使用约 7.4 万。随后用户因 Grok 额度耗尽切到 Gemini；主控重新按 100 万容量计算，后台复杂问题分配 585043 tokens、估算 74370。隔离验收项目的执行模型同步切到 gemini-3.8-flash-high。

部署后观察到另一个工作流程更新了 dist/app.js；本次后台 lib/index.js 摘要保持一致，界面变更不纳入本次提交或验收结论。

## 真实验收结果与边界

结论：**PARTIAL PASS**。实现、本地回归、SDK 和安装生效通过；真实 Gemini 长文件调查尚未完成。

原生主控已提交 TOKEN-1104，只针对既有隔离项目中新建的 141715 字节合成文件（1200 行数据），要求完整分段读取、比对 expected/observed 并停在人工审阅。该输入已持久保存，真实后台连续两次返回 `TRANSPORT: Connection error.`，自动重试仍保留来源；截至本次记录没有新调查 worker。不能据此宣称 142KB 文件已由真实模型调查通过。超 85KB 的后台与 worker 准入由已安装 SDK 的合成模型契约测试覆盖，重启和切换小窗口由本地测试覆盖。

最终核对：原 127 项待办、2 条运行、4 个项目 ID 全部保留；FOLLOWUP-1104-A/B 仍为暂停；交办中的事项为 0；回复为 0，持久发信回执摘要与停机备份完全一致。未向真实联系人发消息。新主进程 41599、宿主 41623；宿主构建 SHA256 为 `a106b059e4f1ce190556928f304f15ac570e95677354d620e7ddcfe646d7311f`。

进展通知另有宿主服务注入错误（界面显示 `cannot get property "sessions" without inject`；部署前状态也存在 sessionController inactive 错误）；未将通知当成发信成功，本次未修改通知模块。原生页面已核对连接错误及 Gemini 选择，已将界面交还用户。当前未完成的验收输入仍可由既有重试流程处理，权限仍仅限只读调查，不授权后续修改或联系人消息。

知识文档 `audit --strict-all`、`export` 和 CodeGraph bootstrap 通过，当前权威链接无本地缺口。并行界面改动和其验证文件不纳入本次提交。
