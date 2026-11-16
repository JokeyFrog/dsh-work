---
status: evidence
updated: 2026-11-16
---
# 发布上传固定限速

## 要求与实现

用户要求以后发布必须按此前成功上传的速度限制，并固化到项目。基线为实际远端 develop `eb95cbf00c43032e006fb75c7cb2685638918a5b`，分支 `codex/release-upload-rate-limit-20261116`。既有 0.3.2 的限速上传与远端回读见[发布回执](2026-11-16-workbench-032-release.md#限速恢复与最终发布)。

发布入口、项目专属发布技能和[发布契约](../plugin-updates.md#开发环境发布)统一要求 **8000 kbit/s = 1,000,000 字节/秒**。手工恢复也沿用同一上限。新增[发布传输](../../scripts/release-upload.ts)，原发布脚本所有缺失制品的上传均进入该模块，覆盖 ZIP 和清单；已有相同字节仍只回读复核。

使用 Node 原生 HTTPS 流，64 KiB 分块在发送前按固定字节速率等待，首块也限速；背压/磁盘等待后重新计算下一块时间，不积攒追赶额度。ZIP 与清单串行发送，无速率覆盖选项。发布日志显示限速，成功回执新增 uploadLimitBytesPerSecond。上传凭据复用既有 Git 凭据管理器，API 元数据及回读继续使用 glab，不写凭据到参数、磁盘或错误消息。没有新增运行依赖或外部命令依赖。

保持固定公司 GitLab 项目/包地址与既有证书处理；拒绝跳转，30 秒连接空闲与 300 秒总体期限；网络错误取消文件流。仅 HTTP 200/201 接受，响应大小有界且正文不进入异常。原有同版本冲突拒绝、完整字节回读和精确 Release 源提交核验保留。

## 验证

原始日志在忽略的 `.runtime/upload-rate/`。测试在回环接收端使用真实文件流和真实 HTTP 请求，仅替换 HTTPS 网络目标，测试令牌为固定合成值；未上传新的 GitLab 版本。

- 无限速对照：9 项之前的首轮 6 项中，ZIP、清单两条速率用例失败，另 4 项通过；2 MB 在约 6–18 ms 内完成，说明测试能够检出不限速。原始记录 red.log。
- 加入限速后：**9/9 聚焦通过**，两条 2 MB 传输约 2.07、2.06 秒，分别核对全部接收字节。覆盖 ZIP/清单、302/403/500 拒绝及错误正文隔离、目标/凭据校验、断线取消、两文件事务、相同包重试不重复上传、不同内容拒绝与回读篡改停止。原始记录 focused-final.log。
- 最终 `npm test` **1101/1101**，0 failed/cancelled/skipped；构建含类型检查通过，记录 full.log、build.log、typecheck-final.log。
- CodeGraph bootstrap、严格 audit/export 与 diff 检查通过，blocking/open local gaps 均为 0；项目绑定检查通过。记录 codegraph-final.log、knowledge-audit.log、knowledge-export.log。

本轮固化仓库后续发布行为，已经发布的 0.3.2 原包与标签继续保留；不据本地回环测试追加新的真实外部发布结论。

## 交付

实现提交 `7e891ac936f213c9388e67b3395e73d079b9511a`，分支 `codex/release-upload-rate-limit-20261116` 已推送。交付入口为 [MR !121](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/121)，目标 develop；后续记录补充不改变上述已验实现和测试。合入状态以 GitLab 与远端提交包含关系核对。
