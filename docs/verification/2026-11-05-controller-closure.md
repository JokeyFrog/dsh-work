---
status: evidence
updated: 2026-11-05
---
# 主控事项关闭与重开验证

范围：amr-test-work 0.2.0 / 本机 DSH 0.2.1-rc.5。用户要求已本人回复修复、长期无后续的事项自动关闭，必要时重开，不逐项询问。关联前序 Issue #1 已关闭，本次范围来自当前用户请求。源码位于 `codex/controller-closure`。

## 实现与本地验证

新增独立 closed 状态和可追溯转换记录。结构化主控输出支持 todoTransitions，生命周期、消息及原生输入共用校验；关闭与执行验收分开，不把旧 finish 建议升级为执行成功。默认观察期 7 天，最近成功同步不得超过 5 分钟，完整检查回复后的会话及图片；运行不确定、交付进行中、暂停、屏蔽、证据缺口及并发变化阻止自动关闭。原发起人新反馈可重开原 ID，清除旧调查就绪结果，保留范围、项目和暂停。消息是否明确解决及是否同一问题由模型判断，程序不按关键词直接关单。

| 命令/验证 | 结果 |
|---|---|
| `pnpm run typecheck` | PASS |
| `pnpm test` | PASS，298/298；`.runtime/controller-closure/tests.log` |
| `pnpm exec tsx --test --test-name-pattern 'close\|closed work\|manual close' tests/controller.test.ts` | PASS，16 项（含子场景） |
| 隔离构建 `node node_modules/typescript/bin/tsc --noEmit && node scripts/build.mjs` | PASS |
| 实际插件 `pnpm run build` | PASS，宿主、客户端和页面 |
| 安装 Electron 执行 `tests/dsh-controller-contract.mjs` | PASS，SDK 契约，合成模型回执 |
| 同入口 `tests/dsh-plugin-contract.mjs` | PASS，插件发现、唯一加载、配置保留 |
| 既有 with_server.py + `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4346 node --import tsx tests/browser-fixture.ts` + `tests/work_surface_browser.py --base-url http://127.0.0.1:4346 --closure-only` | PASS，真实关闭/重开 API、刷新持久化、记录展示、1920×1080 与 390×844、零页面异常/横向溢出 |

知识检查：`node scripts/codegraph/knowledge.mjs audit --strict-all` 与 `node scripts/codegraph/bootstrap.mjs` 均 PASS，文档引用缺口 0，代码索引 complete；`node scripts/codegraph/knowledge.mjs export` 刷新文档快照。`git diff --check` 通过。

控制测试覆盖：原会话的旧解决回复、关闭后停止复核和持久化、缺少本人来源、未满观察期、同步过期、后续证据超过已读范围、未读图、unknown 执行、暂停、coverage 缺口、判断中到达新反馈，以及无 @ 群消息重开/历史补扫拒绝。运行状态和语义输出使用合成回执，不宣称模型线上判断准确率。

浏览器发现新增筛选在窄屏溢出，已改为自然换行并复验。首次测试夹具未转发新 API，已补入现有 fixture 路由，正式 HTTP 服务原本统一转发 projectRoute。隔离树的 pnpm shim 相对路径无法解析，改用已安装 TypeScript 的直接 Node 入口成功；实际仓库 pnpm build 正常。截图在 `.runtime/controller-closure/build/.runtime/verification/work-surface/closed-todo-{desktop,mobile}.png`，已目视检查。

## 本机生效与真实收尾

按环境技能先备份原 lib/dist/agent、desktop profile、持久状态和会话清单；首次通过原生插件页面停用、构建、启用工作台后，发现旧后台请求仍能覆盖新状态；已补上 Store.dispose，插件停止时禁止迟到及排队写入，并等待在途保存结束。新增真实临时文件回归覆盖此竞争。随后正常退出 DSH，核对主进程和宿主均退出，生成 final-stopped-backup 后正常启动新版，清除旧实例。原 profile 文件字节一致，原项目/事项/运行 ID 全保留，273 个原会话文件无丢失。证据与受限备份位于 `.runtime/environment-operations/controller-closure-20261105/`，包含 plan、installed-artifacts、acceptance。

只读核对确认：用户在 10 月 28 日明确回复复制功能已恢复，后续为确认反应，无新业务问题。根据当前请求，首次通过真实页面关闭复制修复事项及同组截图重复事项；页面曾显示 2 项，但持久化复核发现被旧实例覆盖，未据此判定通过。最终在宿主已停止且状态文件未变化的条件下，调用生产 assertTodoTransition/applyTodoTransition/Store.save 重做两条已确认业务操作，写入本人解决消息和具体关闭依据，再以真实启动后的页面与持续持久化复核验收。操作保存为用户指令的手动转换；真实自动语义闭环没有冒充已执行。原始消息、账号标识和截图留在忽略目录，不写入知识库。

最终验收 PASS：原生页面显示 2 条已关闭事项及各自重开入口；连续 70 秒共 15 次读盘，跨越后台同步更新，关闭状态和解决来源始终保留。随后再次核对原 273 个会话文件、项目/事项/运行 ID 全保留，profile 文件字节一致。持续检查见 `persistence.json`，最终汇总见 `acceptance.json`。

## 剩余边界

此前一条执行记录已有 prompt rejected，重载时沿用既有 Store 恢复规则从 running 转为 unknown，原 run/session ID 保留，没有人工重发或伪造终态；它与本次关闭功能无关，仍需单独核对宿主回执。关闭的两条事项没有在途运行。关闭功能本身未给联系人发信，未部署远端、合并分支或启动业务 worker。

状态文件仅有原子替换不能防止不同插件实例保存旧快照；此次一并修复卸载后的迟到写入。现有运行的 session 文件经只读解压核对只有创建头，没有任务输入，因此正常重启没有中断实际 worker。

自动关闭及自动重开的控制逻辑已验证并加载；未以真实联系人新反馈做复现试验，长期语义判断与所有积压事项的完整清扫不列为已验收。
