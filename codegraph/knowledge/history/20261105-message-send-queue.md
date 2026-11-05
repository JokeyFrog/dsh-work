---
status: evidence
date: 2026-11-05
---
# 消息截图先于文字逐项发送

用户要求同时回复截图和文字时，截图逐个确认成功后再发文字。旧实现先发文字且只保留一个附件；本地浏览器在旧构建上以首请求为文字复现顺序错误。真实接口丢图根因尚未确认，不将该现象直接归因于并发接口。

[编辑区](../../../web/composer.tsx)改为有序多附件草稿、逐项等待 sent、成功移出队列、末尾发送文字。选择/粘贴/拖入追加，失败保留未完成项且停止；沿用人工核对重发。独立预览组件负责每个图片 URL 的生命周期，[样式](../../../web/style.css)限制预览列表高度。

[浏览器回归](../../../tests/composer_queue_browser.py)经[既有入口](../../../tests/work_surface_browser.py)运行，覆盖顺序、回执等待、追加、重复提交、失败停止与重试。构建通过；协议和工作台 40 项通过；浏览器检查通过，截图已复核。验证命令、运行证据和未执行的真实投递见[验收报告](../../../docs/verification/2026-11-05-message-send-queue.md)。

提交目标：develop，`fix: send message attachments sequentially before text`。本次仅精确暂存队列修复文件与相应文档，保留同工作区主控历史任务的改动。CodeGraph bootstrap、audit --strict-all 与 export 已通过，引用缺口 0、完整性 ok。仅含本次暂存内容的独立副本也通过类型检查、构建、40 项协议回归、浏览器回归和文档 audit/export；文档图从该副本生成。
