# 群消息准入与关联待办补充验证

结论：PASS（源码与本地合成验证）。工作台 0.2.0 / DSH 0.2.1-rc.5，起始提交 b5736e9，分支 develop。需求来自本轮用户反馈：无 @ 群不应进入处理；已有事项应按最新对话完善。`glab issue list` 无开放关联 Issue。指引中的 docs/integration-standard/README.md、docs/development/local-checks.md 缺失，依据当前主控契约、源码及 package.json 本地入口执行。

## 定位与修复

原 pendingMessages 接收所有群消息，@ 仅在模型指令中是优先级。existingTodos 使用文字评分与 35% 可选配额，关联会话的原事项可能被其他记录挤掉。先复现两项症状：未提及群仍调用模型；121 条其他事项存在时关联原事项不在上下文。

- 队列和概览共用准入：私聊/直接主控输入、结构化 @ 本人或 all 的群消息可进入；没有提及且没有 pending 待办关联的群不处理、不读图。
- 已有 pending 待办的会话后续消息定向维护，仅允许更新其原 todoId；结果提交重验，拒绝新建或写入无关事项。模型判断后续消息是否与事项相关，无关内容略过。群关联本身不证明具体消息相关。
- 本轮关联待办完整内容优先且必需加载，包含步骤；其他事项裁剪不能跳过原事项。单条及其关联待办仍超过容量时报错，消息不标为已处理。
- 后台跨会话召回不引入其他群讨论；原生对话召回检查提及或待办关联。主控指令要求实际更新原事项，区分待验证判断、候选方案和回执。
- 不改变执行状态及派发授权；旧证据不覆盖新结论、终态不重开等已有测试继续通过。

## 本地命令与结果

- `node --import tsx --test --test-name-pattern='unmentioned untracked|tracked group followup receives' tests/controller.test.ts`：修复前失败；缩小第二项夹具后单独执行 `--test-name-pattern='tracked group followup receives'`，稳定复现原待办未加载。
- `pnpm test`：最终 177/177 通过。新增六项覆盖：无 @ 无关联群及图片过滤、121 条其他事项下补充原待办、拒绝无 @ 新建/无关更新、必需上下文超限不消费消息、结构化 @ 本人/所有人与正文称呼的区别、原生归档召回过滤。
- `pnpm typecheck`：通过；`pnpm build`：通过（含再次类型检查）。
- 原始日志：`.runtime/admission-full-tests.log`、`.runtime/admission-build.log`。
- `git diff --check`：通过。
- `node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`node scripts/codegraph/bootstrap.mjs`：通过，local_gap_gate=PASS，代码与文档索引已刷新。
- 无页面变更，未执行浏览器视觉验证。

## 验证边界

未重启 DSH、未调用真实业务模型、未改写真实待办、未启动 worker 或对外发信。关祝晨群原事项的真实补充结果未在本轮验证。已被旧版本标记处理的文字不会自动重放。模型仍负责语义关联；代码保证候选原事项可见和写入边界，不能据合成模型结果宣称真实模型必然补齐。极端单会话关联待办整体超容量会明确失败，当前未实现同一消息跨待办分页。
