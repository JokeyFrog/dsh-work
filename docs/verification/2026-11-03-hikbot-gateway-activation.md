---
status: evidence
updated: 2026-11-03
---
# HikBot 原环境接入、同步和恢复验收

结论：PASS。用户授权在已升级的原环境继续配置凭证、插件网关、主控关联并验证双端同步；联调中补充明确了普通监听排除 Bot、所有新关联不补历史、首次在线发送一次介绍。实现以[当前契约](../hikbot-platform-gateway.md)为准。本轮未派发 worker。

## 环境与配置

- 平台入口 `http://10.43.104.178:32083`；SSH 端口 55555 仅用于运维。Helm release/namespace 为 amr-intellitest-platform，revision 216。
- 后端/前端镜像 `0.1.0-20261103-e7a9f14f-latest-upgrade`。后端 alembic current 返回 `20261103_01 (head)`，没有重复执行迁移或重发部署包。
- DSH 0.2.1-rc.5；原插件基线 adbd93e。安装链接保持本仓库，最终宿主 PID 19909；构建摘要保存在本地证据中。
- chenzhijie5 的“DSH 本机主控”专用凭证已配置，2027-02-01 到期。平台加密保存并支持重复查看；本地 cloud-credential.json 权限 0600，凭据不进入仓库。
- 原“小陈1号”从云对话转移到 DSH 主控，旧云绑定为 unbound；主控会话保持原 ID，平台上游网关在线。其他通道和项目未改动。

## 实际验收

| 检查 | 实际结果 |
|---|---|
| 无 SSO 接入 | DSH 专用凭证请求 auth/me 返回 200，账号一致；管理凭证、导出 Bot 密钥及 all_users 请求返回 403 |
| 可重复查看 | 同一所属用户两次 reveal 得到相同凭证，摘要匹配，均 Cache-Control: no-store；未输出明文 |
| DSH → HikLink | 原生主控输入 DSH-20261103-A2 并产生实际回复；对应出站记录 sent |
| HikLink → DSH | 用户发送 HIK-20261103-B，进入同一主控原生会话并实际回复；入站 acknowledged，原输入没有回流为第二条用户消息 |
| 双端可见 | 用户在本会话明确确认 A2、OFFLINE、B 三条回复在 HikLink 均已看到 |
| 断线恢复 | 仅本机临时转发入口注入 90 秒 HTTP 503，超过 30 秒租约；原生 OFFLINE 输入及回复处于 pending，恢复后变 queued，最终 sent；原平台地址已恢复 |
| 进程恢复 | 正常退出并备份后重启 DSH，新 instance 接管，generation 不变，网关自动 online；原会话/待办保留，模型 profile 摘要一致；恢复原未暂停状态 |
| 插件独占 | 另一 instance 的 polls 请求返回 HIKBOT_CLIENT_BUSY / 409 |
| 上游独占 | 独立数据库进程竞争同一 App ID 锁被拒绝，没有打开第二个上游 socket |
| 出站去重 | 重复提交同一已有消息返回相同记录 ID；更换正文返回 HIKBOT_MESSAGE_CONFLICT / 409，旧代次返回 HIKBOT_BINDING_CHANGED / 409 |
| 入站确认去重 | 同一已处理消息连续确认两次均成功，入站记录仍只有一条；本地处理回执保存 processed |
| 首次介绍 | 上游 online 后入队并发送一条介绍；同一代次再连接后数据库仍只有一个介绍记录 |

`sent` 只表示上游传输结束；客户端可见结论来自用户的明确确认。此次未中断真实平台 Pod 或上游 MOA 服务；这两类故障的受控本地覆盖见原[实现验证](2026-11-03-hikbot-platform-gateway.md)及配套平台报告。

## 现场纠正和实现

最初沿用旧实现的历史补齐，在首次关联时造成大量推送。用户指出后立即停止 87 条尚未发送的历史记录，标为 cancelled，保留原 DSH 历史和受限加密正文，已送达消息无法由当前接口撤回。

最终规则：首次、换绑、解绑后重新关联都从本次关联时刻开始。所有现有分段末尾游标一次保存，基线读取失败不会部分提交；已有代次的断线继续未送新消息。Bot 服务会话、已登记机器人身份及机器人发送内容从普通扫描、待处理队列和主控归档检索排除。网关收到的用户输入仍正常处理。首次连接介绍使用稳定幂等键，持久状态防止重连刷屏。

修改源码：src/workbench.ts、src/message-context.ts、src/work-progress.ts、src/inbox.ts、src/controller.ts、src/controller-sessions.ts、src/types.ts；测试为 tests/core.test.ts、tests/controller.test.ts。本仓库缺少 AGENTS 指向的 docs/integration-standard/README.md 与 docs/development/local-checks.md，定向使用已有主控/网关契约、配套平台集成标准及 package.json 本地检查入口；未借用缺失文档作通过证据。GitLab HikBot Issue 查询没有未关闭关联项，验收范围来自当前用户指令。

## 本地命令

- `pnpm test`：168 passed。
- `pnpm run build`、`pnpm run typecheck`：PASS。
- `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-channel-contract.mjs`：PASS。
- `pnpm run install:dsh`：PASS，原数据保留，已正常重启生效。
- `git diff --check`：PASS。

新增回归覆盖 Bot 回环隔离、同名人类会话保留、缓存机器人消息排除、网关输入保留、初次/换绑不补历史、多个历史分段原子起点、断线增量、介绍离线不发/新关联一次/重连不重复及持久保存。

受限原始证据在 Git 忽略的 .runtime/hikbot-activation/，含 reconnect-evidence.json、protocol-evidence.json、delivery-evidence.json、final-evidence.json、构建和测试日志。旧构建、profile、原生会话及插件数据均已备份。没有将密码、Token 或业务正文写入本报告。

CodeGraph bootstrap、audit --strict-all、export 均通过，blocking 为空。配套平台文档图 96 项测试及严格引用检查通过；其旧知识保全脚本固定于 2026-09-05 迁移基线，因既有 test-record-structured-index.json 摘要差异失败。本轮未修改该索引，已确认与已提交 HEAD 字节一致，未为使检查通过而重写历史基线。
