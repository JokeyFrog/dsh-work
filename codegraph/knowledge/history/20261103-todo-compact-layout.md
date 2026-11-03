---
status: evidence
updated: 2026-11-03
---
# 待办选择框对齐与紧凑布局

用户反馈第一行选择框高于文字，并要求压缩条目间距与宽度。基线 `b72e172`，没有关联开放 Issue。

浏览器复现隐藏的嵌套详情仍保留 open，导致整行被 `:has(details[open])` 改为顶部对齐，偏差 10.50625px。采用统一摘要首行位置，删除状态相关对齐规则与废弃主控列表样式；不修改业务选择和执行逻辑。

[样式](../../../web/style.css) 将单行卡片缩至 46px、间距 6px；[页面](../../../web/main.tsx) 统一限制页头及列表宽度为 1120px。[浏览器回归](../../../tests/work_surface_browser.py) 增加折叠/展开、嵌套状态、长标题和键盘交互检查。

79 项浏览器检查、类型检查、构建、CodeGraph bootstrap/audit/export 和差异检查通过。未运行服务端全量单测，未重启真实宿主。完整命令、证据和提交范围见 [验证记录](../../../docs/verification/2026-11-03-todo-compact-layout.md)。实现提交主题：`fix(ui): align todo selection and compact list layout`；提交哈希由 Git 历史查询。
