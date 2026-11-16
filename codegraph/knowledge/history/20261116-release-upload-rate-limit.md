---
status: historical
updated: 2026-11-16
---
# 发布上传固定 8000 kbit/s

用户在 0.3.2 限速发布成功后要求所有后续发布必须固定限速。基线 develop eb95cbf00c43032e006fb75c7cb2685638918a5b，分支 codex/release-upload-rate-limit-20261116。项目入口、专属发布技能及发布契约已写入 8000 kbit/s（1,000,000 字节/秒）。

发布传输改为 Node 原生限速文件流，ZIP/清单串行上传；现有凭据管理器提供上传认证，glab 保留元数据及回读，目标地址和证书处理范围不扩展。首块/背压恢复按固定速率等待，日志和 published.json 记录速率；没有关闭限速的发布选项。同版本冲突及完整回读仍控制 Release 创建。

真实本地文件/回环接收器的无限速反例先红，9 项聚焦及类型检查通过；全量与构建实际结果见[验证记录](../../../docs/verification/2026-11-16-release-upload-rate-limit.md)。没有重新发布或替换既有 0.3.2 包。

实现提交 7e891ac936f213c9388e67b3395e73d079b9511a 已推送，交付 [MR !121](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/121) 目标 develop。最终全量 1101/1101、构建含类型检查、知识严格审计/导出与项目绑定检查通过；文档补充沿用同一已验实现。
