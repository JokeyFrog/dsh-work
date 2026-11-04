---
status: evidence
updated: 2026-11-04
---
# 待办行内操作与批量入口简化

范围来自用户本轮要求：缩短按钮文字、合并批量入口、在行上显示项目和跟进条件、把操作与信息补充移出详情，并保持页面简洁。工作台 0.2.0，起始提交 `5df0642`；`glab issue list --per-page 50` 无开放 Issue，以用户要求和[当前推进契约](../controller-progression.md)定界。

## 实现与验收标准

- [待办页](../../web/main.tsx)：筛选与批量操作分行；“批量处理”合并智能跟进与直接执行，默认智能跟进。二者调用原有不同 API，执行权限不混同；暂停、忽略、取消选择放入更多菜单。每批最多 100 项，状态/时间筛选及轮询保持原失效选择处理。
- [共享行](../../web/todo-row.tsx)与[摘要](../../web/todo-summary.tsx)：两类待办统一显示项目/推荐、交办状态、当前推进条件、来源和时间；不重复显示笼统待确认徽标。关联项目、补充信息、跟进均不需展开；详情只保留说明及证据。删除原 ControllerTodo 分支与无引用的旧表单样式。
- [状态提示](../../web/todo-status.ts)：区分“已交办”与“正在执行”，覆盖未配置/停用主控、全局暂停、群屏蔽、动作变更、待澄清、缺少完成条件、低分/歧义匹配、项目关闭、未知可用性、同项目占用及并发等待。界面只提示快照中可知的条件，启动权限与目标仍由服务端校验；项目页面保留全局状态供并发判断。
- [服务端入口](../../src/project-http.ts)和[关联操作](../../src/workbench.ts)：普通待办直接补充可纳入主控准备，保持交办/暂停状态；关联并跟进明确绑定项目与动作并交办，保留原请求快照。无主控、跨主控归属、失效状态或无效输入拒绝写入。
- [共用窗口](../../web/modal.tsx)：原生 dialog、可键盘关闭、明确名称。补充失败保留回答并显示错误；提交忙碌时禁用重复提交，轮询发现事项已变化时禁用。批量列表独立滚动，确认操作保持可达。
- [样式](../../web/style.css)：按钮整段不换行，窄屏行操作整体换至下一行；长标题/问题/项目名允许换行，维持 1120px 页面宽度与 6px 列表间距。

## 本地验证

- `pnpm typecheck`、`node scripts/build.mjs`：通过，使用外部 Node.js v24.15.0。
- `pnpm test`：209 项通过、0 失败（包含工作区已有主控上下文改动）；日志 `.runtime/todo-actions-unit.log`。
- `node --import tsx --test tests/todo-status.test.ts tests/todo-actions.test.ts`：6 项通过，覆盖普通待办补充不授权、关联显式交办、无效请求拒绝，以及上述条件、推荐与归属区分，并与服务端 highMatch 核对 90%/15% 和来源证据边界。
- 使用既有 `.runtime/ui-venv/bin/python .agents/skills/webapp-testing/scripts/with_server.py`，服务命令 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=<端口> pnpm test:browser`，运行既有 `tests/work_surface_browser.py --base-url http://127.0.0.1:<端口>`。
- 端口 4337 加 `--todo-actions-only`：行上关联/补充/交办/暂停；补充失败重试与草稿保留；混合批量跟进；直接执行入口默认方式；100 项上限；1920×1080、1280×900、900×900、390×844；长标题、键盘菜单/窗口及轮询失效提交通过，无横向溢出和页面异常。日志 `.runtime/todo-actions-browser.log`。
- 端口 4338 加 `--auto-progress-only`：匹配理由、澄清补充、单项/批量交办与暂停、来源澄清证据、项目记忆交互通过；日志 `.runtime/todo-actions-progression.log`。
- 端口 4338 加 `--todo-age-only`：来源时间排序、3/7/14 天边界、标红、组合筛选及清空/全选通过。
- 端口 4339 不带专项参数：完整页面回归 79 项通过、0 页面异常，涵盖原直接执行、忽略、项目选择与状态变更；日志 `.runtime/todo-actions-ui-regression.log`。
- 已人工视觉复核 `.runtime/verification/work-surface/todo-actions-100-desktop.png`、`todo-actions-100-390.png`、`todo-actions-desktop.png`；原始截图及专项结果均在忽略的 `.runtime/`。

## 隔离副本复验与知识更新

为排除工作区已有主控上下文改动，使用起始提交的跟踪文件和本次明确文件清单构成 `.runtime/todo-actions-clean-mihxbqbh`，仅共享依赖与 Python 环境。该副本 `node node_modules/typescript/bin/tsc --noEmit`、`node scripts/build.mjs` 通过；`node --import tsx --test tests/*.test.ts tests/*.test.mjs` 共 205 项通过、0 失败。端口 4340 使用原有 `node --import tsx tests/browser-fixture.ts` 与 `--todo-actions-only` 再次通过全部专项浏览器检查，记录位于副本 `.runtime/tests.log`、`.runtime/browser.log`。

隔离副本执行 `node scripts/codegraph/bootstrap.mjs`、`node scripts/codegraph/knowledge.mjs audit --strict-all` 和 `node scripts/codegraph/knowledge.mjs export` 通过，本地引用缺口 0。隔离导出仅包含起始提交与本次文档，用于排除其他工作的影响。其他主控上下文工作随后独立提交为 `fb7f760`；主工作树在这一合并基线上通过 209 项测试，并再次运行 bootstrap、严格审计与 export 刷新完整文档图，保留该提交的全部知识记录。`git diff --check` 通过。

## 边界与剩余事项

只实现与验证待办交互及对应接入边界；未执行真实任务、发信、部署或重启 DSH。已有打开页面需要刷新加载新界面。工作区其他主控上下文改动保留且不纳入本次提交。根指引提及的本地检查指引和集成标准入口未包含在起始工作树中，本次使用 package.json 与既有浏览器入口完成针对性检查，未据此生成新的校验入口或远端工作流。
