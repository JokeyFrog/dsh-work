---
status: evidence
updated: 2026-11-10
---
# 群推荐遗漏连续图片的诊断与验收

用户提供 AI专项-iwms5.0自动化 群的最新提及作为检查场景。本轮在 codex/controller-evidence-review 的 add89f0 上定位与修复，GitLab 开放 Issue 查询为空，以用户要求和现行主控契约为验收依据。

## 现场与根因

2026-11-10 16:52（上海）通过实际 HikLink 只读接口读取 701–702。701 是 16:43:35 李红红5 的本人提及文字，702 是一秒后由同一人发送的图片。规范化后的附件类型为 image、大小 120884 字节、存在 fileId。持久同步进度已经到 706，消息表有 701、没有 702。脱敏元数据保存在 .runtime/group-reply-images/live-metadata.json。安装链接仍指向 18ea163dc401。

工作台同步在群消息未提及本人/所有人且不属于既有澄清反馈时跳过该条，然后正常推进页游标。独立推荐通道原先只读取本地消息，没有远端背景补读及主动读图。因此附件在下载和模型识别之前就被遗漏。主控消息回合已有按需 around 取证，独立推荐此前缺少相同入口。

本地集成回放仅保留提及文字和一秒后的未提及图片，通过真实 UnansweredReplies 入口运行。修复前远端补读次数为 0，测试失败；日志为 .runtime/group-reply-images/repro.log。

## 修复与回归

- 推荐生成前复用 Workbench.history 读取入口前 30、后 15 个序号，限制同群、七天、解除屏蔽时间和序号边界。背景保存为消息证据，待办、处理标记和记忆由各自流程决定。
- 连续附件发言以同一发起人、相邻时间至多 20 秒、最多八条和结构化提及为准。纯文字继续以最新一条为来源。本人后续已回复时跳过推荐，已发送来源保持去重。
- 复用 readControllerImages 的下载、大小、重试和视觉识别。构建接收图片摘要，独立复核接收原图。实测大小和视觉摘要属于读取结果，来源比较排除这两项，文字、附件身份、事项和投递变化仍会撤销本轮。
- 群最新序号和活跃时间参与推荐上下文版本。后到图片使已检查记录及旧推荐失效，下一轮补读。旧群草稿需要新复核，旧私聊版本迁移继续保留原观察的有效性。

## 实际验证

- `node --import tsx --test --test-name-pattern='group recommendation fetches and reads' tests/controller.test.ts` 修复前失败一项，修复后通过。生成输入同时包含文字与已读图片，独立复核收到带来源的原图，只产生一条可展示草稿。
- 定向回归另覆盖后到图片、原文在读图时被修改、群在补读期间被屏蔽、取证失败、远端本人已回答，以及新旧群/私聊草稿的版本迁移。
- `pnpm test` 577 项通过，失败 0 项。`pnpm build` 通过类型检查及宿主、客户端和界面构建。
- 使用现有 with_server.py 包装器及 FIXTURE_REPLY_SUGGESTIONS=1 运行 `tests/work_surface_browser.py --base-url http://127.0.0.1:4487 --reply-suggestions-only`，八组 Chromium 检查通过，页面异常为零。
- `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-image-contract.mjs` 通过。安装 DSH/SDK 为 0.2.2-rc.1，模型使用隔离响应，未调用真实模型或联系人。
- `node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`node scripts/codegraph/bootstrap.mjs` 和 `git diff --check` 用于收尾核对。日志集中于 .runtime/group-reply-images。

## 适用范围

本轮完成原因定位及本地修复。现场操作仅查询群消息和持久状态，真实桌面仍运行原发布。修复未部署，未通过真实业务模型验证该图片语义，未发送回复或追问。超过连续发言范围的附件作为背景，是否支持当前请求仍由证据复核判断。
