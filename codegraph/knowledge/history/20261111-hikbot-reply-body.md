---
status: history
updated: 2026-11-11
---
# 去掉 HikBot 主控直接回复的身份标题

基于 dacb76d。用户反馈一条回复连续显示两行“主控”。同步直接回复时移除固定包装，并在分段前清理原生回复开头的身份行。直接回复使用独立队列键，避免旧版按正文首行识别工作记录的迁移误取消正常答复。已提交的旧记录继续使用原键。

详见[通道契约](../../../docs/hikbot-platform-gateway.md#主控回复与进展)和[本地验收](../../../docs/verification/2026-11-11-hikbot-reply-body.md)。
