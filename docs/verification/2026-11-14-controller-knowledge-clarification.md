---
status: evidence
updated: 2026-11-14
---
# 主控知识 MCP 与主动事实澄清验证

用户要求核对 DSH 主控是否连接记忆中心知识 MCP，并排查主动 HikLink 澄清未发生的问题。开发基线为 origin/develop 的 `02c08dc0bc4c73ebda6a42e2eb2069abb4581738`，独立分支 `codex/controller-knowledge-clarification-20261114`。GitLab 开放 Issue 的“澄清”检索为空，以本次直接要求为验收依据。

## 实际连接

2026-11-14 12:32（上海时间），本机插件链接指向完整版本 `38abd2e1e14a74fccf111c3146a564d9ee7d23ca`。真实 Work 页面显示“已连接”，知识库 amr-platform-wiki 有 6540 篇，技能 91 项、MCP 服务 12 项，并能打开知识正文。

使用该安装版本的原生 MemoryTools 和 MemoryCenter，在安装的 DSH 0.2.2-rc.2 SDK 中创建独立作用域，复用当前主控会话标识及现有本人原生凭据；全局 allow=[]。未向运行中的主控提交提示、创建业务会话、交换新凭据或触发安装。结果：

- 作用域可见两个查询桥：mcp__amr-memory-wiki__query、mcp__amr-memory-skills__query；知识白名单 8 项、技能白名单 6 项。
- 真实调用 tools/list、wiki_get_guide、wiki_catalog、wiki_search、wiki_read、skill_search 均成功，目录确认同一 amr-platform-wiki / 6540 篇。
- 正文路径为 MCS/business/.overview；返回结构的 SHA-256 为 `4429fddbe76673ec825192324e458284d0da06c146ceb6b33515df0043be723c`，内容与真实页面的“MCS 业务速查导航”一致。

这证明当前安装版查询桥的身份、工具作用域及远端读取通路可用；它不证明运行中的主控已自主调用，也不把页面资源接口当作 MCP 调用。当前会话的 Codex 工具列表没有 DSH 原生工具，验证通过安装版 SDK 的独立进程完成。

## 复现与修复

1. 后台消息/事项主控使用无工具 JSON 取证协议，原 contextRequests 没有知识 MCP 入口。原生查询桥存在，但后台不能通过它补读。新增 memory 请求，白名单和本人身份与原生桥共享；真实结果、参数、时间和内容摘要 ID 进入 memoryEvidence。查询失败及超预算有具体反馈，知识证据可送入答复独立复核。
2. 原来源澄清只在匹配项目的调查 worker 返回 needs_info 后产生；普通事项的事实缺口常被留给本人。新增 purpose=clarification，独立模型必须确认 clarificationOnly=true，才免除技术进展所需的项目/执行回执。收件人继续由原来源确定，双 0.99、暂停、屏蔽、当前证据与原投递事务保持生效。
3. 调查生成澄清草稿后，生命周期 clarify 会清空 sourceQuestions，直接造成同一问题无法发送；新证据接纳后草稿版本也未刷新。先运行回归，明确复现发送数 0 而预期 1。修复为保留未消解的原问题子集和礼貌措辞，接纳复核后刷新未发送草稿；新问题不能继承旧 sourceText。

新路径按原来源跨消息/复核去重，保留 sent/sending/unknown 的投递事实；未知状态不能换来源重发。已有事项中七天以前的来源只保存本人可确认的建议。技术进展仍须项目或执行证据，事实澄清不包含业务取舍、部署/合入授权或凭据索取。

## 已执行检查

| 检查 | 实际结果 |
| --- | --- |
| 先复现同题复核及新证据草稿失效 | 两个独立回归均在修复前失败、修复后通过 |
| npm test | 916/916 通过 |
| npm run build | 类型检查及 Host/Client/页面构建通过 |
| 安装 DSH Electron 运行 controller、channel、image、plugin、memory 五项 SDK 契约 | 全部通过；模型及业务发送为模拟，作用域工具和宿主 SDK 为真实 |
| 当前安装版与候选查询桥真实 MCP 只读调用 | 均通过；没有真实联系人消息、模型业务轮次或安装对话 |
| CodeGraph 重建、严格引用审计及导出；Home 工作区绑定检查 | 通过；阻断引用和本地缺口均为 0 |

新增回归覆盖后台检索→正文→独立答复核验、服务失败脱敏、证据超预算、写入及跨服务工具拒绝、账号/暂停/取消后的迟到结果、无项目事实问询、非纯事实拒绝、草稿刷新、跨阶段去重、unknown 以及旧来源人工建议。

新 worktree 初次文档审计缺少旧登录报告引用的公司二进制。该文件已退役，本轮仅从保留发布目录按原来源摘要恢复 Git 忽略的历史证据；SHA-256 与 vendor/PROVENANCE.md 完全一致，未执行、未提交或恢复到运行插件。

原始日志、失败/成功回归输出、真实查询摘要和本地检查报告均放在忽略的 .runtime/controller-knowledge-clarification/。代码及长期文档随本分支提交；最终提交和 MR 以 GitLab 为准。

## 运行边界

本轮未安装、重启或热重载本机 DSH，运行中的主控及其他任务继续原版本。新后台查询和自主澄清尚未由真实主控模型验证；没有向真实联系人发信，没有验收对方收到或回答。后续重载及真实业务验收按本机环境契约执行。
