---
status: evidence
updated: 2026-11-04
---
# Agent 协作图与 HTML 设计验证

结论：PASS（设计产物和本地浏览器复核）。基线 caf57ca；适用 amr-test-work 0.2.0、DSH 0.2.1-rc.5。任务来自本次用户的协作图与 HTML 请求，`glab issue list --per-page 30` 未发现开放 Issue；未新增平台集成实现。

## 交付与范围

- [交互 HTML](../architecture/agent-collaboration.html)：协作全景、任务流转、工程与接口三个视图；节点详情、执行路径选择、六步演示、键盘标签切换与打印样式。
- [独立 SVG](../architecture/agent-collaboration.svg)：可缩放的协作图，源自 HTML 同一图形。
- 依据[主控契约](../controller.md)、[推进契约](../controller-progression.md)、[会话 ADR](../adr/0001-controller-context-lifecycle.md)与 [Cloud 客户端](../../src/cloud.ts)。现有连接与云端内部建议分列。
- 根指引提及的集成标准目录未出现在当前工作树；本次依照现有主控契约展示事实，不创建替代实施标准。

## 实际验证

1. `python3 -m http.server 4387 --bind 127.0.0.1`：本地静态预览正常。
2. CUA 真实浏览器：1920×1080 完整页面视觉复核；390×844 窄屏复核，文档宽度等于 390，图形在独立区域横向滚动。修复窄屏路径按钮换行；本地回执线绕开云端节点，避免串联歧义。
3. 浏览器操作：云端路径选择、六步演示到结果验收、云端节点详情、三个视图切换及 ArrowRight 键盘切换已核对。控制台 error / warn 返回空列表。
4. HTMLParser 检查：ID 唯一，13 个静态依据链接均存在。`node --check .runtime/verification/agent-collaboration/inline.js` 通过。
5. `node scripts/codegraph/knowledge.mjs audit --strict-all`：PASS，无本地阻断引用；`node scripts/codegraph/knowledge.mjs export` 刷新文档图。
6. `git diff --check`：通过。

截图保存于 Git 忽略的 `.runtime/verification/agent-collaboration/`：desktop.jpg、mobile.jpg。浏览器尺寸覆盖已恢复，预览页保留为交付入口。

## 未执行项

未运行与静态设计无关的业务回归；未部署 DSH、启动真实 worker 或对外发信。打印样式已提供，但系统打印对话框与 PDF 成品未验收。独立 SVG 复用已视觉核对的图形，未单独浏览器截图。云端服务端、结构化验收及跨目标依赖编排仍为后续对齐事项，不作为已实现能力。
