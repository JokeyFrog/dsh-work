---
status: evidence
updated: 2026-11-05
---
# 本地派发回执的对话显示

范围为 amr-test-work 0.2.0 和 DSH 0.2.1-rc.5，依据用户提交的项目对话截图。GitLab 开放 Issue 列表为空。仓库指引中引用的 integration-standard 和 local-checks 文档在本分支缺失，按当前推进契约、安装的 DSH 客户端和本地测试入口核对。

只读回放 Algo-Test-Platform 对应的仓位编码调查，原回复末尾的回执包含 ready 状态和一个待确认问题。对同一回复分别投影对话正文和复制内容，两份结果均逐字匹配回执前的正文（忽略末尾空白），原回执仍可解析。没有重跑真实任务或改写会话。

- `pnpm build` 通过类型检查及宿主、客户端构建。
- `pnpm test` 通过 329 项。新增覆盖正文、复制、流式输出、多个文本块、纯回执、历史会话、图片、代码示例和后续人工对话。
- 已安装 DSH Electron 运行 `tests/dsh-image-contract.mjs` 通过，独立回执指令、原图和持久化契约通过，模型为模拟。
- `pnpm run test:browser` 搭配 `tests/work_surface_browser.py --worker-report-only`，1920 × 1080 隔离 Chromium 验证正文、待确认问题、复制按钮及实际剪贴板。截图在 Git 忽略的 .runtime/verification/work-surface/worker-report.png。
- 本轮未安装或重启真实 DSH。执行记录内仍可主动展开原始结果。
