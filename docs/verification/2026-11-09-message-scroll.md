---
status: evidence
updated: 2026-11-09
---
# 消息同步增量展示与阅读位置验收

结论：PASS（实现与本地验证）。适用 amr-test-work 0.2.0，开始基线 `0321d12`。用户要求修复定时同步打断历史阅读，并明确当前会话的新消息应追加展示、不强制刷新滚动位置。已核对 GitLab，无开放关联 Issue，以本次用户需求为验收范围。

## 原因与实现

原消息页每次 `lastSync` 更新都会重新请求、替换整个 history，并在 history/loading 改变后无条件居中提及或滚动到底部；后台还插入“正在读取”行。已在原实现通过浏览器测试复现：无新增消息同步后 `scrollTop` 仍然改变。

- 区分会话/定位/发送变化与后台同步，只有主动导航及发送成功才执行定位。
- 后台请求最新消息窗口，不沿用首次打开时的 `aroundSeq`，避免漏掉原定位窗口以后的新消息。
- 当前会话保留已有历史，仅追加序号更大的未知 ID，服务端滚动窗口移出的记录不会在前端消失；重复同步不重复添加消息。发送后的刷新沿用追加方式，切换会话或主动“最新消息”才切换历史窗口。
- 后台不显示加载行，不执行滚动；即使用户原本处于底部，也保持原 `scrollTop`。取消标记继续隔离会话切换后的旧响应。

## 验证命令与结果

全部使用系统 Node `v24.15.0`、本地合成账号/消息及隔离服务。浏览器统一由现有入口 `tests/work_surface_browser.py` 调用，不使用临时测试入口。

| 命令 | 结果 |
|---|---|
| `pnpm run build` | PASS：类型检查和构建 |
| `pnpm run test` | PASS：451 项，0 失败 |
| `tests/work_surface_browser.py --message-scroll-only` | 原实现 FAIL（阅读位置被移动），修复后 PASS：8 组专项检查、0 页面异常 |
| `tests/work_surface_browser.py --message-polish-only` | PASS：3 组消息展示、五档宽度、像素活动与键盘流程 |
| `tests/work_surface_browser.py --composer-only` | PASS：图片/附件/文字串行发送、重复提交、未知回执及重试，0 页面异常 |
| `tests/work_surface_browser.py --reply-suggestions-only` | PASS：6 组回复草稿及发送回执流程，0 页面异常 |
| `git diff --check` | PASS |
| `node scripts/codegraph/bootstrap.mjs` | PASS：代码索引刷新 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all` | PASS：阻断和本地引用缺口均为 0 |
| `node scripts/codegraph/knowledge.mjs export` | PASS：文档图已刷新 |

专项检查包含：有定位和无定位的无变化同步、滚动窗口移出旧记录且追加新消息、重复消息去重、底部收到消息仍保留位置、请求期间用户继续滚动、背景刷新不插入加载提示、主动发送保留历史并定位、切换会话后的延迟响应隔离、390px 窄窗口保持阅读位置。验证同时确认已有消息节点身份不变，浏览器截图已人工复核。

浏览器命令完整调用方式为：

```sh
.runtime/ui-venv/bin/python .agents/skills/webapp-testing/scripts/with_server.py \
  --server 'FIXTURE_PORT=4386 node --import tsx tests/browser-fixture.ts' --port 4386 \
  -- .runtime/ui-venv/bin/python tests/work_surface_browser.py \
  --base-url http://127.0.0.1:4386 --message-scroll-only
```

其他回归沿用相同包装：消息展示使用 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4387` 和 `--message-polish-only`；编辑区使用 `FIXTURE_PORT=4388` 和 `--composer-only`；回复草稿使用 `FIXTURE_REPLY_SUGGESTIONS=1 FIXTURE_PORT=4389` 和 `--reply-suggestions-only`，同步修改 `--port` 及 `--base-url`。

日志位于 Git 忽略的 `.runtime/message-scroll/`；专项截图及结果位于 `.runtime/verification/message-scroll/`，包含 1920×1080 桌面和 390×844 窄窗口。其余截图沿用对应的 `.runtime/verification/` 专项目录。

## 边界与未执行项

未部署或重启真实 DSH，未向真实联系人发送消息。修复需由宿主加载新版本后才会在真实界面生效。未运行无关平台/环境流程，回归范围限定消息页、消息展示、编辑区与回复草稿。验证使用现有构建、测试脚本及浏览器入口。

修改文件：`web/messages.tsx`、`tests/message_scroll_browser.py`、`tests/work_surface_browser.py`、`docs/ui-style.md`、本报告、Work 当前能力、项目源映射、带日期开发记录及文档图导出。

## Develop 集成验收（2026-11-09）

用户明确授权合入 develop。在隔离工作树的 `codex/merge-message-scroll-develop-20261109` 分支，从远端 develop `d9fa11b` 合并修复 `07f1492`；其祖先功能提交已经在 develop 中，仅本次修复尚未合入。冲突处理保留现有消息活动与新增消息滚动两个浏览器入口、保留既有真实宿主部署证据与本次修复尚未部署的边界，并从合并后的文档重建图导出。

合并版本本地验证：

| 命令 | 结果 |
|---|---|
| `pnpm run build` | PASS：类型检查与构建 |
| `pnpm run test` | PASS：475 项，0 失败 |
| `tests/work_surface_browser.py --message-scroll-only` | PASS：8 组，0 页面异常 |
| `tests/work_surface_browser.py --message-activity-only` | PASS：3 组，0 页面异常；保留 develop 消息活动行为 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export` | PASS：本地引用缺口与阻断均为 0，文档图刷新 |
| `git diff --check` | PASS |

浏览器采用上文相同包装与系统 Python 环境，滚动专项服务使用 `FIXTURE_PORT=4390`；消息活动使用 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4391`。日志位于集成工作树的 `.runtime/message-scroll-integration/`，截图分别位于该工作树 `.runtime/verification/message-scroll/` 和 `.runtime/verification/message-activity/`。本次仅完成 develop 集成，不重载或部署真实宿主。
