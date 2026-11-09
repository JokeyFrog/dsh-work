---
status: evidence
updated: 2026-11-09
---
# 本人动作与待处理分流验收

用户在本机重载 develop 的 b0f586b 后指出，“需我处理”突然超过一百项，和待处理基本相同。截图同时显示概览本人 6 项、悬停需要补充 75 项及全待处理 116 项。任务在独立分支 codex/owner-attention-scope 完成；GitLab 无开放关联 Issue。

## 复现与原因

运行中 state 只读快照固定于主工作区 .runtime/owner-attention-20261109/snapshot.json（目录 0700、文件 0600），不提交业务内容。使用实际 todoStatus、ownerAction、isPendingTodo 运行同一份快照，得到待处理 116、列表本人 115、概览本人 6、旧卡片待补充 75。列表与概览相等的断言明确失败 115 !== 6；已排除两次刷新读到不同数据的解释。

超额列表中，69 项来自“待补充信息”、38 项来自“待确认项目”、另外两项分别为“需要你确认”和“澄清待核对”。旧列表将这些状态直接置为 needsOwnerAction，却没有证据说明必须本人介入；概览使用明确 ownerAttention 和开放 MR 的 ownerAction；悬停卡再次使用全量问题标记，且入口打开所有待处理，形成三套口径。

最小回归将一条未复核、仅带 questions 的历史事项传入真实 todoStatus，断言不属本人动作，修复前 true !== false，修复后通过。再覆盖未确认项目、明确复核本人动作及回答后的清除。

## 修正

- todoStatus.needsOwnerAction 仅由 ownerAction 计算，删除各状态分支的额外本人布尔参数。缺上下文、缺项目、旧失败等仍保留其状态和操作，但不自动成为本人义务。
- 本人列表继续仅展示当前复核明确交给本人的动作，以及已核实开放 MR 的审查；已回答、被动跟踪、暂停和终态排除。
- 概览悬停卡只对本人事项分类为“补充与确认”和“审查合入”，总和与顶部及列表一致；按钮显式打开 owner 筛选，零项保持空清单。完整待处理数字入口保留 pending 筛选。
- 嵌入页新增 open-owner-todos 事件，沿用同源及实际插件 iframe 来源校验。未修改、删除或迁移任何真实待办、问题、回答和项目归属。

## 本地验证

- `node --import tsx --test tests/todo-status.test.ts tests/client.test.mjs`：22 项通过，包括新回归、本人/来源区分、已回答与被动复测、开放 MR，以及嵌入事件的信任边界。
- 真实快照回放：待处理仍为 116，本人列表和概览均为 6，其余 110 保留在待处理。
- `pnpm build`、`pnpm test`：通过，475/475。
- 现有 `tests/work_surface_browser.py --todo-default-only`：通过；加入 109 项历史问题、未确认项目及旧失败干扰后，本人仍是 3 项明确动作，分类 2+1、跳转、默认和回退、回答后移除、项目范围和桌面/窄屏均核对。

浏览器沿用 test:browser 与 with_server 入口，本人分流用端口 4396、消息体验用 4397；截图在本工作树 .runtime/verification/todo-default/。原始快照仅用于本机回放，报告只记录脱敏数量。

- `tests/work_surface_browser.py --message-experience-only`：通过，9 组；包括独立/嵌入本人清单入口、原待处理统计入口、配置保存与下一任务生效、消息复制、悬停、主题及窄屏。
- CodeGraph bootstrap、`knowledge.mjs audit --strict-all` 及 `knowledge.mjs export`：通过，阻断引用及本地引用缺口均为零。
