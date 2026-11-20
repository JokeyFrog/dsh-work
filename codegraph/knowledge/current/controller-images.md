---
status: historical
updated: 2026-11-10
---
# 主控消息图片

> 已退役。下文记录旧版本实现；当前 Work 消息页仅占位，OA/HikLink/HikBot 不再接入。

2026-11-10 补齐群推荐的连续图片取证。群同步按提及准入，未带提及的相邻图片可从远端背景补读。推荐构建前读取原图摘要，独立核对带来源原图；群最新序号和活跃时间变化会撤销旧推荐并触发新核对。历史群推荐重新复核。577 项本地回归、八组浏览器检查和安装 SDK 图片契约通过。已合入 develop 并从 df183deeef62 重载真实 DSH，遗漏的 702 号图片已进入本地消息证据；真实图片语义和推荐内容仍待业务复核。当前规则见[主控契约](../../../docs/controller.md#未回复消息独立复核2026-11-10)，故障证据见[验收](../../../docs/verification/2026-11-10-group-reply-images.md)，发布及保留结果见[部署验收](../../../docs/verification/2026-11-10-controller-evidence-deployment.md)。

适用 amr-test-work 0.2.0 / DSH 0.2.1-rc.5。主控针对同步消息的 image 附件复用账号隔离下载，通过宿主规范化图片和多模态内容块取得视觉摘要，再结合消息历史、待办与记忆分析。所选模型须显式声明 image 输入能力。

原消息保存 read/download_failed/recognition_failed/deferred 及摘要或原因，附件卡片展示。成功摘要缓存；失败保留未处理状态、至少 5 分钟后重试，额度不足延后；在当前处理窗口中补处理旧版本没有视觉结果的图片。每轮最多 8 次、原始字节累计 20 MiB、单图 10 MiB。相关未读图片使本轮同会话待办保持待澄清，且不提炼该会话记忆。暂停、退出及群屏蔽不允许迟到结果生效。

来源：[主控契约](../../../docs/controller.md)、[图片管线](../../../src/controller-images.ts)、[宿主](../../../src/dsh.ts)、[验证记录](../../../docs/verification/2026-11-03-controller-images.md)。本地 134 项回归、浏览器与已安装 SDK 图片契约通过。后续[本机加载验收](../../../docs/verification/2026-11-03-controller-images-activation.md)修复 macOS Electron 的 sharp 原生库加载路径：生产适配按宿主平台包版本使用应用自带 unpacked 二进制，不再需要测试开关；真实 DSH 重启后 5 张图片返回 read 与非空摘要。完整积压和逐图准确率未验收。HikBot/原生对话的文字回调协议与 file 附件不在此次扩展范围。


2026-11-05 补齐本地自动调查与后续执行的原图交接：先整理业务简报，再从账号隔离缓存取得所引用图片，经 DSH 持久附件作为 image 内容块交给目标模型；识别摘要仅为辅助。缺图、超额、目标模型不支持图片或解码失败均停止启动，不将内部 Todo/路由状态整体透传。当前契约见[推进流程](../../../docs/controller-progression.md#调查输入与原图交接2026-11-05)，实现见[交接整理](../../../src/worker-handoff.ts)，本地与 SDK 验证见[记录](../../../docs/verification/2026-11-05-investigation-handoff.md)。此修复尚未重载真实宿主，旧调查未重跑。
项目调查会话的原图缩略图显示在用户消息正文上方。2026-11-05 当天 15:48 的真实任务经会话记录、附件哈希和点击预览验证；新交接提示用附件序号对应来源消息，源码和已安装 SDK 的隔离回归通过。见[原图显示复核](../../../docs/verification/2026-11-05-investigation-handoff.md#1548-项目任务的原图显示复核)。
