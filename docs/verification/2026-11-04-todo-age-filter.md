---
status: evidence
updated: 2026-11-04
---
# 待办时间排序、标红与分档筛选

范围来自用户要求：按时间从近到远排序，超过一周标红，按距今天数分档筛选。基线 `de99d0d`，工作台 0.2.0；`glab issue list` 无开放 Issue。

## 规则与实现

- [共享时间规则](../../web/todo-time.ts) 复用关联同会话消息最早有效时间，不使用主控创建时间。
- [待办页](../../web/main.tsx) 默认按来源时间降序，同时间维持原顺序，未知排最后。增加与状态组合使用的时间选择框；切换时间清空勾选，全选仅针对可见待确认事项。
- 档位按当前时刻滚动计算：近 3 天为 ≤3×24 小时；3～7 天为 >3 且 ≤7 天；7～14 天为 >7 且 ≤14 天；14 天以上为 >14 天；缺少有效来源单独归入未知。刷新状态时重新计算，未来消息归最近档。
- [摘要](../../web/todo-summary.tsx) 与 [样式](../../web/style.css) 为严格超过一周的时间增加红色及“超过一周”文字，不仅依赖颜色。正好 7 天不标红；未知不推测年龄。

## 验证与证据

- `pnpm build`：通过，含 TypeScript 检查。
- 使用既有 `with_server.py` 和 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4345 pnpm run test:browser`，运行 `.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4345 --todo-age-only`：通过。固定时钟覆盖乱序创建、两类待办、来源时间降序、未知置尾、严格 3/7/14 天边界、红色计算样式与文字、全部档位、状态交集、空结果、清空选择及可见范围全选；无页面异常。
- 已视觉复核 1920×1080 与 390×844 截图：`.runtime/verification/work-surface/todo-age-desktop.png`、`todo-age-mobile.png`，无横向溢出。
- 端口 4346 运行既有完整 `tests/work_surface_browser.py`：79 项通过、0 页面异常。
- 剥离并行改动后的隔离副本再次通过 TypeScript、构建及端口 4347 的时间专项浏览器验证。共享依赖的 pnpm 命令垫片在副本中不能解析相对路径，改为 `node node_modules/typescript/bin/tsc --noEmit`、`node scripts/build.mjs` 及既有 `node --import tsx tests/browser-fixture.ts` 入口执行；未更改依赖或测试逻辑。
- 隔离副本 `node scripts/codegraph/knowledge.mjs audit --strict-all`、`export` 通过，本地引用缺口为 0。主工作区首次审计遇到并行文档的暂时缺失引用，未代为修改。
- 原始构建、专项和全量 UI 日志存于 `.runtime/todo-age/`。

## 边界

仅界面变更，未执行真实任务、未重启 DSH。工作区有另一组自动推进功能的并行改动，按改动前快照剥离后仅提交本次时间功能；不覆盖其他改动。页面测试使用既有合成服务，不代表真实模型或业务写入验收。
