---
status: evidence
updated: 2026-11-03
---
# 群屏蔽与待办批量操作验证

结论：PASS（实现和本地验证）。适用工作台 0.2.0 / DSH 0.2.1-rc.5；基线 `8eb0792`。范围来自用户本次要求：屏蔽群后不再自动接收处理，批量选择待办执行或忽略。`glab issue list --per-page 40` 未返回开放 Issue，无关联计划或待办；实现以本次需求和 [主控契约](../controller.md) 为准。

## 实现与验收范围

- [工作台](../../src/workbench.ts)、[收件箱](../../src/inbox.ts) 和 [待处理筛选](../../src/work-progress.ts) 共享账号状态中的 blockedChatIds。屏蔽群不再自动读取消息详情、索引提及或进入提取队列；已保存的消息和待办保留，历史入口仅返回本地内容。屏蔽不改变上游群成员关系或原客户端通知。
- [主控](../../src/controller.ts) 与普通助理在模型返回后重验屏蔽状态；整理途中屏蔽再解除也根据恢复时间拒绝旧批结果。跨会话归并待办的全部来源参与屏蔽判断。被屏蔽群的规则自动派发及普通自动反馈停止；已启动任务不撤回，人工确认仍可执行已有事项。
- 解除屏蔽记录 chatResumedAt，随后从解除时刻的新消息恢复；屏蔽期间的消息不作为新事项补处理。消息游标仍按成功读取区间推进，避免失败区间被跳过。旧版本可选字段缺失等同未屏蔽，沿用既有账号隔离与持久化。
- [消息页](../../web/messages.tsx) 在群标题旁提供屏蔽/解除屏蔽，显示状态说明；全部会话提供已屏蔽筛选。私聊没有屏蔽入口，服务端拒绝非群聊设置。
- [待办页](../../web/main.tsx) 为普通及主控事项提供一致的复选框、全选、选择计数、批量执行和批量忽略。沿用接口每批最多 100 项的限制；超出时明示并限制选择。仅待确认可选，轮询排除失效选择，新增已忽略筛选。
- 执行确认逐项展示任务与目标；主控待办优先沿用已关联项目，否则预选有效推荐，允许修改。缺失目标或失效事项禁止提交。服务端整批校验来源状态与当前目标目录后才更新关联，同项目同目标共用一次 Run，不同项目分组。忽略也先验证整批，避免一部分静默失败。

## 验证命令与结果

- `pnpm typecheck`：通过。
- `pnpm test`：110 项通过，0 失败。新增持久化、两条扫描路径、恢复时间、普通/主控整理并发、规则派发、混合批次分组、重复启动与失效状态、HTTP 边界检查。
- `node scripts/build.mjs`：生产宿主、客户端和前端构建通过。
- `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4332 pnpm test:browser` 与 `.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4332`：57 项浏览器检查通过，0 页面异常。使用生产前端与隔离合成服务；新增操作调用真实 Workbench 方法，任务执行由模拟 Host 承接。覆盖 1920×1080 与 900、620、390 宽度，复核群屏蔽、刷新保持、解除、混合批量执行、选择目标、状态变化、批量忽略和移动布局。
- `node scripts/codegraph/bootstrap.mjs`、`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`：通过；文档图 46 篇 / 227 条关系，open_local_gaps=0，local_gap_gate=PASS。
- `git diff --check`：通过。

## 证据、过程修正与未执行项

本地日志 `.runtime/message-batch-tests.log`、`.runtime/message-batch-browser.log`；浏览器结果 `.runtime/verification/work-surface/results.json`。已视觉检查 `blocked-group.png`、`batch-selected.png`、`batch-confirm-mobile.png`；窄屏额外截图 `batch-selection-mobile.png`。

首次单测暴露已有测试清理与后台整理竞争，修正 fixture 在删除目录前停止后台任务并等待保存；HTTP 新测试原误将业务状态冲突预期写为 400，按现有协议改为 409。修正后重跑通过。原根指引的 local-checks 文档不存在，使用 package.json 的本地入口。

未运行真实公司消息写入、真实模型或 worker 派发，未安装或重启 DSH，未部署。运行中的宿主需要重新加载构建产物后验证。以上本地验证不等于真实服务联调验收。

## 真实 DSH 启动生效补验

2026-11-03，用户明确要求“真实dsh启动生效”后，核对已安装 DeepSeek Harness 0.2.1-rc.5，desktop profile 的 `dsh-amr-test-work` 链接及注册项均指向当前仓库。采用已有安装说明作为本次本地生命周期依据；仓库没有 `.environment-operations.json`，未创建测试环境注册来代替真实宿主。

通过原生应用退出菜单正常关闭旧进程，再启动 `com.deepseek.dsh`。主进程由 58808 变为 75565，后端由 58832 变为 75589；实际载入的仓库构建来自 `d6a0ff9`。无需修改安装配置或重新链接。启动后保留已登录状态，Work 侧栏显示主控、消息、待办等菜单。

真实原生窗口的待办页已显示全选、已忽略和事项复选框；勾选两项后显示可用的“批量执行 (2)”及“批量忽略”。群屏蔽前端路由已包含在当前构建中，本次未更改真实群设置。用户随后打开新建项目窗口，保持该窗口，不继续操作业务数据。

结论：PASS（真实宿主重启及新界面加载）。没有手动启动、忽略任何真实任务或发送消息；不将入口可用等同于真实业务写操作验收。此前“未重启 DSH”限制由此补验更新，真实派发、忽略及屏蔽状态变更仍未实际执行。脱敏运行证据和构建校验和保存在 `.runtime/environment-operations/dsh-reload-20261103.json`。
