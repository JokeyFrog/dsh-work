---
status: evidence
updated: 2026-11-10
---
# 主控历史消息、推荐回复与事项复核验收

本次复核覆盖引用会话中的 47ab38a、a502ec3 和 develop 合入后的实际调用入口。初始检出为 67567d6，缺少第二项优化，因此按 develop 的 18ea163 开展复核。收尾纳入仅更新部署文档的 f72e138。GitLab 开放 Issue 查询为空，范围取自用户请求、[上下文聚焦验收](2026-11-10-context-focus.md)和[小时复盘](2026-11-10-controller-hour-review.md)。

## 发现与回归

| 路径 | 原行为 | 本地验证结果 |
|---|---|---|
| 历史整理与同题归并 | 省略 todoId 时可以按标题或主题覆盖未读待办。原消息在模型读取期间被修订后仍可能确认处理 | 命中后在原额度内补读，第二次判断能读取本人澄清。重读后的并发修改、消息原地修订或替换都会撤销候选 |
| 证据与原生上下文 | 预览 ID 可充当已读引用；仅在目录出现的事项也能把其会话的发送记录和项目记忆带入 | 目录只提供导航。七个相关候选中只载入六个，第七项的发送正文和项目习惯不进入提示 |
| 回合纠正及归档 | 持续返回错误结构时，DSH 和取证循环叠加重试，复现为四次调用。写入回合归档失败时，新建待办可能已落盘 | 取证回合内错误结构共调用两次。归档故障后重开仍无新待办和处理标记，恢复后重试只建一项 |
| 事项复核 | 补读到的远端消息先写入真实历史，使当前复核自己过期。等待步骤还可能继承上轮文字 | 成功回合同时记录远端来源、本轮步骤和按等待状态计算的下次复核时间。故障回合的原事项及消息数在重开后保持一致 |
| 关闭专项 | 无关项目文档可以挤占完整后文的容量 | 保留完整后文、最近五份执行回执、当前部署结果及资料目录。需要长正文时可转入普通复核 |
| 推荐回复 | 近七天有 41 条短消息时固定只读 40 条，随后跳过核对。当前运行失败时可能只选中上一次成功报告 | 可容纳时两轮均读取全部 41 条及当前执行，真实超预算时零模型调用。已投递回复只传实际正文等字段，核对输入不再夹带旧草稿和整份状态快照 |
| 展示和人工采用 | 项目回执撤销后草稿仍可展示和发送。独立通道重评可能把普通手动建议升为自动发送 | 项目撤回后列表和计数即时失效，发送与绑定采用两个入口均拒绝，模拟传输为零。后台评分上升保持手动，显式即时回合的同源接管仍通过既有回归 |
| 旧数据 | 草稿版本字段包含全会话消息、待办和报告的 JSON 副本 | 以原有序列化内容计算固定长度指纹。有效普通建议保留，过期观察仍失效。原生人工进展建议缺少可核对的数值评分时，先重新复核 |

## 验证记录

- 在 f72e138 的隔离副本运行 14 个针对原行为的回归，14 个失败。相同场景在修复后的全量测试中通过。基线日志为 .runtime/controller-evidence-review/baseline-repro.log。
- `pnpm test` 通过 570 项，失败 0 项。覆盖上述场景及已有的权限、图片处理、历史回补、并发、实际发送状态和重启恢复。全量检查曾发现图片下载更新实测大小会使本轮误判来源被编辑，修正后原有损坏图片和伪造大小场景均通过。
- `pnpm build` 通过类型检查、插件宿主与 Work 界面构建。
- `tests/work_surface_browser.py --reply-suggestions-only` 通过八组 Chromium 检查，页面异常为零，包括待回复筛选、采纳、失效、编辑、触屏和刷新。使用已有测试包装器及 `FIXTURE_REPLY_SUGGESTIONS=1`。旧测试数据缺少人工进展评分时，界面正确隐藏了该建议，补齐合成样例评分后完成全套检查。
- 在安装的 DSH 0.2.2-rc.1 的 Electron Node 入口运行 `tests/dsh-controller-contract.mjs` 和 `tests/dsh-image-contract.mjs`，两项通过。宿主会话及附件实现来自安装包，模型和联系人传输使用隔离数据。
- 知识维护执行 `node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`node scripts/codegraph/bootstrap.mjs` 及 `git diff --check`。本地日志集中于 .runtime/controller-evidence-review。

## 修改范围与边界

- 消息、事项与原生上下文涉及 src/controller.ts、src/controller-retrieval.ts、src/controller-followup.ts、src/controller-closure-review.ts、src/controller-context.ts、src/controller-schema.ts、src/dsh.ts。
- 推荐与展示涉及 src/automatic-reply.ts、src/unanswered-replies.ts、src/reply-feedback.ts、src/digest.ts、src/store.ts、src/types.ts、src/workbench.ts、src/work-progress.ts、src/todo-tracking.ts，以及 web/messages.tsx、web/main.tsx、web/work-overview.tsx。
- 本地验证涉及 tests/controller.test.ts、tests/context-focus.test.ts 和 tests/browser-fixture.ts。同步更新主控、消息与生命周期契约、知识摘要、来源映射、开发记录和文档图。

本轮范围是本地审查、实现与验证。真实 DSH 未加载本分支，未触发真实业务事项，也未向联系人发信。七天完整材料超过实际容量时仍可出现没有建议的会话。模型能否在真实业务中正确判断证据含义，需发布后观察。仓库根指引引用的集成标准和本地检查入口在本次基线仍缺失，检查依据取自现行主控契约、package.json 和安装 SDK。
