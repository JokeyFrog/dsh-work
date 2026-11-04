---
status: evidence
updated: 2026-11-04
---
# 主控消息回合实现与本机装载验证

结论：PARTIAL PASS。实现、242 项本地测试、构建、安装及本机重载通过；旧活动会话已完成总结归档并切换。截至 21:14，真实新消息处理仍受到模型连接错误影响，尚未完成新回合成功提交后的连续轮换验收。不能据此宣称全部超时已经消失。

基线 develop / 715b581bdf1e64c2f5fb7e3de3739f835d892f3b。用户明确要求实现并装载本地 DSH，补充综合取证和连续私聊一轮输入。GitLab 没有开放关联 Issue，以本次直接要求与[消息回合契约](../controller-message-turn.md)作为范围。集成标准和 local-checks 的已登记原文缺口仍在，未据其推断额外要求。

## 实现和回归范围

- 群入口逐条；私聊同一对方连续发言按 20 秒间隔、3 秒静默、最多 8 条和 6000 tokens 软额度切分，传输合并不定义同一事项。逐条 messageDecisions 防止漏处理。
- 初始上下文只带入口及偏好。主控通过 schema 约束的只读查询读取消息前后文、历史、待办、项目、执行回执、工作记忆和回合摘要。保留已有事项的 updateTodoIds 提示，待办更新前必须读完整版本。
- 强制八方面 coverage、有效证据引用、待澄清/延后结论；来源校验失败最多一次具体反馈纠正，未经验证的结果不提交。总共最多 5 次调用、4 次取证扩展、24000 tokens、3 分钟；图片额度跨请求共享。
- 每轮单独保存原文、查询、结果和 handoff；直接写进展记录并复用本轮摘要，逐段归档，新轮不继承无关历史。持久交接意图和目标支持故障重试。
- 单消息退避和每次最多 8 回合 drain；三个新入口后照顾一个最老入口，避免积压饥饿。维护故障与消息失败分离。

重点回归覆盖空初始证据、显式前后文/待办读取、多方面覆盖及伪造来源、纠正前不提交、检索循环上限、更新版本冲突、输入权限变化、单消息失败隔离、积压公平调度、独立归档与摘要复用、私聊切分边界与遗漏拒绝；原生交互、群消息准入、图片失败、工作习惯与风格学习保持回归。

## 本地命令

| 命令 | 结果 |
|---|---|
| `npm test` | 最终 242/242 PASS；此前 241 项通过后，根据真实模型错误补充一次纠正与回归 |
| `pnpm build` | PASS，含 `tsc --noEmit` 与宿主/客户端/页面构建 |
| `pnpm run install:dsh` | PASS，desktop 链接指向当前仓库；安装配置与停机备份逐字一致 |
| `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-controller-contract.mjs` | PASS，安装 SDK 合成契约 |
| 同一 Electron 入口运行 `tests/dsh-channel-contract.mjs`、`tests/dsh-plugin-contract.mjs` | PASS，通道及插件 bundle 契约；不是远端模型验收 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all` / `export` / `node scripts/codegraph/bootstrap.mjs` | PASS；严格审计 blocking=[]，导出与代码索引刷新通过 |
| `git diff --check` | PASS |

日志：`.runtime/single-message-all-tests.log`、`single-message-build.log`、`single-message-install.log`、`single-message-sdk-{controller,channel,plugin}.log`、`single-message-knowledge-*.log`。全部本地执行，无远端 CI 工作流。

## 本机装载证据

环境 macOS arm64 / DeepSeek Harness 0.2.1-rc.5 / 插件 0.2.0。原应用/后端 PID 22441/22471，第一次重载 6262/6445；补充来源纠正后再次重载 28077/28101；合入远端 7336b40 的概览/Windows 修复后，重新通过 242 项测试、构建安装，最终重载为 40357/40381。模型保持 gemini-3.8-flash-high，账号与 desktop 配置保持不变。

构建前备份 lib/dist 和基线 agent；正常退出后备份 hikwork、sessions、desktop profile。完整清单、原文件摘要、构建源码与产物摘要及运行核对存于 `.runtime/environment-operations/single-message-20261104/`，备份权限受限；不复制凭据到报告。installer 自身备份另存 `.runtime/install-backups/`。需要回滚时退出 DSH 后恢复旧产物，保留新增业务数据。

已核对原 4 个项目、128 条待办、4 条执行记录 ID 全部保留；40 个原会话数据文件存在且原字节前缀 SHA256 一致。原活动 session-abf6d188 已有 archivedAt 和独立 checkpoint，活动指针切至 session-9b121517，原文可追溯。原主控约 77046 tokens 的输入已切为单入口，已观测估算约 239–1900 tokens，实际总预算 24000；该数是宿主估算，不是供应商计费 usage。

通过原生桌面检查 Work 页面正常显示、正在整理数为 1、执行中 worker 为 0；DSH 的“已安装插件”仅一个 dsh-amr-test-work 卡片且启用为 on。profile 的 bundle 配置与停机备份一致，合成安装契约也验证唯一实例。未改 UI 源码，无新增页面视觉设计验收。

## 未完成与风险

真实模型曾返回 TRANSPORT / Connection error；另一次模型输出因引用未读取来源被正确拒绝，已补充有预算的一次纠正。失败消息保留待处理，不冒充成功。新回合成功提交、直接记录、再次切换，以及真实连续私聊多条结果的语义完整性仍待运行验收；这些机制已有本地合成回归。没有注入真实联系人消息、主动交办 worker 或对外发信。

八方面检查能强制说明证据与缺口，不能证明模型语义判断绝无遗漏。关键词检索无命中不等于不存在；容量限制时保留待处理。旧原生直接交流和首次长会话总结仍由宿主模型执行，不受新消息 3 分钟取证预算替代；现有界面通用“单次请求 20 分钟”提示仍描述宿主上限。长期吞吐与模型连接稳定性未作压力结论。
