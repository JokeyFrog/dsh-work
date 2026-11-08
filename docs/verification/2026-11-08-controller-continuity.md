---
status: evidence
updated: 2026-11-08
---
# 主控接续人工修复与上线通知验收

**PASS（源码与本地插件验收）。** 本轮基于 058d52e，核对引用聊天、其引用的原答复案例、[上轮复盘](../analysis/2026-11-06-controller-autonomy.md)和 [GitLab #1](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/issues/1)。该 Issue 已关闭，项目无开放 Issue。

## 需求复盘与实际调整

| 实际需要 | 上轮之后仍存在的缺口 | 本轮处理 |
| --- | --- | --- |
| 在另一环境人工修复后，主控能自行回答改了什么 | 平台自动绑定依赖任务分支及事项 ID，远端提交摘要只有标题 | 从项目最近的 GitLab MR 取得人工合入线索，补读固定版本的实际差异。合入事实可作答复依据，工作台交付和合入队列仍只接受原关联方式 |
| 已核实的问题先答，上线以后再通知 | 事项阶段与消息队列无法表示原发起人的这项承诺，项目版本计算遗漏了远端部署文件 | 同一事项持久保存上线通知原文，远端部署记录或报告变化触发复核。使用版本包含关系和独立复核，按原请求去重，以真实发送回执判断结果。待办可分别看到代码和通知状态 |
| 网络或模型中断后自主接续 | 取证查询只存在单次调用的内存中，重试需要模型重新找到相同资料；生命周期请求会重复携带同一份项目活动 | 有界保存查询条件，重试重新检查访问范围并取得当前证据。消息或事项事件变化使用独立计划，提交后清除。生命周期只携带一份项目活动 |
| 主控沿用原需求推进 | 前一轮已有调查、任务分支、测试、MR 提交和独立答复权限 | 复用已有交付路径。人工 MR 线索不触发重复实现、替代项目交付或授权合入；跨项目和无关事项的执行证据不能支持本事项答复 |

## 验证结果

- 从真实 Controller 入口运行合成案例。发起人询问权重并要求上线后通知。主控读取无事项 ID 的人工 MR 差异，先答标题权重。部署版本不含该修复时拒绝发送，GitLab 合并基点确认包含后，向原发起人发送上线通知。全程没有启动 worker 或写入平台 MR 状态。
- 仅变更远端部署文件，活动版本改变。重复采样保持稳定。模拟部署回滚、不可用来源、与仓库不匹配的 MR、不可读差异和部署策略文档，分别核对证据边界。GitLab 查证使用只读命令；[提交差异接口说明](https://docs.gitlab.com/api/commits/#retrieve-commit-diff)。
- 发送成功和结果不明分别从磁盘重载，替换另一份部署证据后发送次数均保持 1。真实状态决定已履行或待核对。未履行的通知阻止自动关闭；本人已在原会话通知和发起人明确撤回各有单独用例。
- 取证中断后，以磁盘上的查询条件读到新项目记录。项目关闭后恢复失败，舍弃失效计划。下一轮使用当前可访问资料处理消息。
- 真实公司 GitLab 只读采样在本项目返回 4 条同仓库合入线索，读取 MR !4 固定版本 e2cdfc27 的 6000 字符差异片段。该采样只验证项目读取能力。业务上线和联系人送达仍以各自的真实回执为准。

| 本地命令 | 结果 |
| --- | --- |
| `npm test` | 全量回归，424 项通过 |
| `npm run build` | TypeScript、宿主、客户端及 Work 界面构建通过 |
| 通过已安装 DSH 的 Electron 分别运行 `tests/dsh-controller-contract.mjs`、`tests/dsh-channel-contract.mjs`、`tests/dsh-plugin-contract.mjs`（ELECTRON_RUN_AS_NODE=1） | 三项通过，使用隔离数据与合成模型 |
| `tests/work_surface_browser.py --auto-progress-only`（隔离 Chromium，fixture 端口 4396） | 通过，核对“等待部署证据”、展开原请求及“发送结果待核对”；无横向溢出 |
| `node scripts/codegraph/bootstrap.mjs`、`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`git diff --check` | 通过，索引完整，本地引用缺口 0 |

实际输出保存在 Git 忽略目录 .runtime/controller-continuity-20261108，界面截图保存在 .runtime/verification/work-surface。

## 改动范围

- 主控与插件：src/controller.ts、src/controller-context.ts、src/controller-schema.ts、src/controller-retrieval.ts、src/controller-lifecycle.ts、src/controller-closure.ts、src/deployment-notice.ts、src/automatic-reply.ts、src/project-evidence.ts、src/pull-request-tracking.ts、src/worker-handoff.ts、src/types.ts、src/dsh.ts，及 agent 下的 controller.md 和 controller-lifecycle.md。
- 待办详情与回归：web/todo-progression.tsx、tests/controller.test.ts、tests/project-evidence.test.ts、tests/work_surface_browser.py。
- 契约与知识：本报告、[生命周期契约](../controller-lifecycle.md)、CodeGraph 当前推进摘要、来源映射、带日期的开发记录与文档图。

## 边界

近期 MR 窗口、差异片段和部署报告各有上限。原需求和实际修复的语义对应仍由主控及独立复核判断。每项待办跟踪一项上线通知；其他业务复测承诺继续使用原事项机制。保留完整调查会话、任意历史分支搜索、全局串行调度的拆分均超出本次调整。根指引指向的集成标准入口在本工作树缺失，本轮依据当前生命周期、推进契约和 GitLab Issue 核对。本轮未安装或重启正在使用的 DSH，也未向实际联系人发信或部署业务服务。
