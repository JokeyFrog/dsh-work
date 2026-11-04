---
status: evidence
updated: 2026-11-04
---
# DSH 输入隔离与简洁 Markdown 输出

用户直接要求：DSH 中“我”的主控输入不再同步 HikBot；主控输出适合 HikLink 富文本/Markdown 展示，简洁呈现必要内容。延续本机插件部署授权，禁止向真实联系人发信。没有开放关联 Issue。本变更与[通知注入修复](2026-11-04-notice-injection.md)一起收尾。

## 实现与边界

- DSH 通道投影只返回 assistant/message 和 amr-record 工作记录。用户输入、HikLink 输入、内部上下文和 amr-notice 提示均排除；事件游标仍跨过全部已读取事件。本地历史、用户输入提取和任务整理不变。
- 启动迁移取消旧队列尚未发出的 DSH 输入及其续段；首段已经 queued 也能取消待发续段。已交平台的历史消息不撤回，不改写已发送回执。
- 主控答复与后台 answer 指令采用简洁 Markdown；首句给结论，短标题/段落/列表，默认 150–300 字以内，用户请求详情时展开。展示/改写只使用当前给定材料，重要待确认问题保留。自动进展直接按状态、摘要、问题与下一步生成 Markdown，不展示匹配分数、内部运行 ID、原始执行 JSON。
- 原生对话或 HikLink 已有答复时，后台整理仅在待办/记忆发生变化或缺少图片证据时再通知。纯聊天不重复推送“已整理”。普通外部消息分析、实际变更和异常仍按原流程通知。
- 平台现有 stream/msgJson 原样传输文本，不新增远端协议字段。插件出站在 3000 字符以内按段落/换行拆分，长代码块闭合/重开并保留语言，Unicode 不截断；避免平台 3500 字符切片破坏常规 Markdown。完整长答案不通过硬截断变短。

## 本地验证

| 命令 | 结果 |
|---|---|
| `pnpm test` | 214/214 通过 |
| `pnpm build`（包含 typecheck） | 通过，宿主/客户端/界面全组件构建 |
| `ELECTRON_RUN_AS_NODE=1 <DSH executable> tests/dsh-channel-contract.mjs` | 真实 Cordis 注入、持久化重试、重载、真实 Session 中输入保留但通道投影排除均通过 |
| `ELECTRON_RUN_AS_NODE=1 <DSH executable> tests/dsh-controller-contract.mjs` | 已安装 SDK 的上下文压缩、token 计量和长文件契约通过 |

新增覆盖：只有用户输入也推进游标；旧绑定/旧会话用户输入同样排除；未发输入及续段升级取消；断网重启不丢答复/不重复；换绑取消旧目标；长正文、Unicode、代码围栏；纯聊天只回复一次而待办/记忆变更仍通知。首次测试发现并更新了旧文本格式断言、修正代码块测试的末尾换行期望；所有最终检查通过。测试日志位于 `.runtime/notice-injection/*output-policy.log`。

## 本机部署与验收

部署根目录 `.runtime/environment-operations/controller-output-20261104/` 保存授权组件计划、旧产物、停机数据备份、构建/安装日志、完整产物摘要和前后状态。安装链接保持当前仓库，保留模型、账号凭据、项目、待办和历史；DSH 与 SDK 未更换。

第一轮真实 Gemini 展示回复已使用 Markdown，测试输入标记未进入通道，但回复带出了历史验收事项。进一步收紧当前材料范围后，回复不再列出这些历史事项；随后发现后台整理会重复改写同一回答，增加仅实际变更才补充通知的判断。迭代过程不作为最终验收替代。

最终本机验收 **PASS**，模型为 `gemini/gemini-3.8-flash-high`，主进程 79255、宿主 79279。最终宿主 SHA256 为 `d31a8f8660eee41cefdf9ce5e583ea5f176a3d97b8cd9707ac910d0994af8d3f`，与全组件清单一致。

- 同一原生会话的验收输入 seq=236 完整保留并已被后台整理标记处理；输入标记没有进入任何 channelNotices。
- 只有一条助理回复（seq=240），正文 136 字符，带 Markdown 粗体标题和列表，包含进展、需确认预期值和下一步，没有展开历史测试事项。后台整理完成后没有第二条重复答复。通道只有对应一条 queued 回复，正文与原生答复一致，仅添加 Markdown 来源标题。
- 通过真实 DSH 界面和截图确认粗体、列表、段落正常显示。当前助理 AGENTS 与仓库指令一致。noticeError 和 controller.error 均为空。
- 原 128 项待办、3 条运行和 4 个项目 ID 全部保留，验收没有新增待办或执行。outgoingMessages 仍为 12、replies 仍为 0，内容与基线完全一致；profile 摘要不变，没有向真实联系人发信。
- 中间一次自动整理返回“主控推荐项目无效”，被现有校验拒绝；最终验收轮次整理成功、错误已清空。未放宽推荐项目校验。

精确回执与摘要保存于上述 runtime 目录的 acceptance.json、manifest.json、baseline.json；原生持久日志按完整 zstd 帧解压核对，未只检查内存状态。

HikLink 未在当前可操作应用中出现，因此 **HikLink 客户端视觉效果未实测**，不能把 DSH 渲染或平台 queued 回执当作 HikLink 视觉验收或用户已读。已验证范围为生成格式、平台文字协议、当前插件原生渲染、入队与去重。真实联系人澄清/发信按用户要求不执行。
