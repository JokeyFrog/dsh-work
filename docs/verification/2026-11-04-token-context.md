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
| 并行提交 591965f 合入后再次 `pnpm test`、`pnpm run typecheck` | 209/209 及类型检查通过；本次 token 实现源码保持一致 |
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

验收期间另一个工作流程更新了 dist/app.js；调查使用的宿主构建摘要记录如下。调查结束后并行提交 591965f 又更新了工作台交互相关宿主与界面产物，磁盘宿主摘要变为 f94831137c6906bae9cc5e682e20f537a9992061f646ddf72bcc9fd2d0cd366c；已核对本次全部 9 份实现源码与测试副本一致。并行变更不纳入本次提交或独立验收结论，额外构建信息保存在 post-parallel-build.json。

## 真实验收结果与边界

结论：**PASS**。实现、本地回归、SDK、安装生效及真实 Gemini 长文件只读调查均通过。

原生主控提交 TOKEN-1104，只针对既有隔离项目中新建的 141715 字节合成文件（1200 条记录），要求完整分段读取、比对 expected/observed 并停在人工审阅。后台前两次返回 `TRANSPORT: Connection error.`，来源持久保留，后续自动重试成功：事项匹配度 0.95，模型建议复杂度 deep，自动进入指定项目，只读调查完成。

- 待办：0bbc550ff4fec2cbf4e131ab；运行：6c1fc69a-3aea-4184-8691-dcfb29ab4079；原生会话：session-57dacf62-7e4a-433b-ab88-56af1a138f1b。
- Gemini 声明窗口 1000000；调查按当前输出预留算得输入硬上限 633952 tokens，deep 分配 538859 tokens，最后一步估算占用 63021 tokens。后台另有 8192 输出预留，对应 deep 585043 tokens，二者都按各自实际请求预留计算。
- 原生事件只有 1 次 glob、5 次 read。长文件按 1–434、435–867、868–1202 行完整读取。工具文本共 149599 UTF-8 字节，核对原始工具结果覆盖 row=0000 至 row=1199 全部 1200 条，超过旧 85KB 限制。
- 结果正确识别唯一异常 row=0603，文件第 605 行 expected=ALPHA-7319、observed=ALPHA-7391。调查状态 verified，未交办后续执行，报告留给用户审阅。

最终核对：原 127 项待办、2 条运行、4 个项目 ID 全部保留；新增 1 项隔离验收待办和 1 条只读运行。FOLLOWUP-1104-A/B 仍暂停；交办中的事项为 0；回复为 0，状态内 11 条 outgoingMessages 与停机备份完全一致。未向真实联系人发消息。receipts 目录保存的是执行回执，本次新增调查与主控回执，不将其误当发信记录。新主进程 41599、宿主 41623；宿主构建 SHA256 为 `a106b059e4f1ce190556928f304f15ac570e95677354d620e7ddcfe646d7311f`。最终证据为 acceptance-final.json 与 worker-events.jsonl，位于本次 runtime 证据目录。

重启后恢复调查策略及切换小窗口的故障边界由本地测试验证，没有在真实调查进行中再次重启或换小模型。tokenMeter 是请求前估算，非供应商精确 tokenizer；预留空间与宿主 usage 锚点不能证明任意模型输入均绝不超限。真实联系人发信按用户要求未联调。

进展通知另有宿主服务注入错误（界面显示 `cannot get property "sessions" without inject`；部署前状态也存在 sessionController inactive 错误）；未将通知当成发信成功，本次未修改通知模块。它没有阻止本次待办生成、项目调查和结果回收。Gemini 的两次连接错误随后由既有重试恢复，不将其归因为 token 超限。

知识文档 `audit --strict-all`、`export` 和 CodeGraph bootstrap 通过，当前权威链接无本地缺口。并行界面改动和其验证文件不纳入本次提交。
