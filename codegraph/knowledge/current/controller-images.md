---
status: current
updated: 2026-11-03
---
# 主控消息图片

适用 amr-test-work 0.2.0 / DSH 0.2.1-rc.5。主控针对同步消息的 image 附件复用账号隔离下载，通过宿主规范化图片和多模态内容块取得视觉摘要，再结合消息历史、待办与记忆分析。所选模型须显式声明 image 输入能力。

原消息保存 read/download_failed/recognition_failed/deferred 及摘要或原因，附件卡片展示。成功摘要缓存；失败保留未处理状态、至少 5 分钟后重试，额度不足延后；在当前处理窗口中补处理旧版本没有视觉结果的图片。每轮最多 8 次、原始字节累计 20 MiB、单图 10 MiB。相关未读图片使本轮同会话待办保持待澄清，且不提炼该会话记忆。暂停、退出及群屏蔽不允许迟到结果生效。

来源：[主控契约](../../../docs/controller.md)、[图片管线](../../../src/controller-images.ts)、[宿主](../../../src/dsh.ts)、[验证记录](../../../docs/verification/2026-11-03-controller-images.md)。本地 134 项回归、浏览器与已安装 SDK 图片契约通过；真实下载、真实模型语义、正在运行的 DSH 未验收，SDK 独立测试使用应用已解压的原生图片库。HikBot/原生对话的文字回调协议与 file 附件不在此次扩展范围。
