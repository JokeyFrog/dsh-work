---
status: historical
updated: 2026-11-17
---
# 工作台 0.3.4 发布准备

用户要求发布包含 Windows Codex 环境与统计的新版。基线为远端 develop `c3f819f6844f741012579a20ed18815374eca184`，版本分支 `codex/release-workbench-034-20261117` 将 package.json 与 npm 锁文件同步升级为 0.3.4。

按[发布契约](../../../docs/plugin-updates.md#开发环境发布)先合入，再构建并通过 8000 kbit/s 上传；包、清单和 Release 均回读核对。真实发布状态、Windows 桌面边界和证据入口见[发布记录](../../../docs/verification/2026-11-17-workbench-034-release.md)。不因此推断桌面已安装或重载。

完整包预验发现原主控默认配置测试替身缺少本版新增的 sessionProjections，真实 Cordis 通道已覆盖该服务。修复替身并检查投影注册，补充实际 ZIP 经生产更新器的隔离安装契约，再重新合入和构建。

[MR !139](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/139) 与 [!140](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/140) 已合入；[0.3.4 Release](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.4) 已发布，源码 `eb29712e94fb02b4ab32c76fde53f887ee3c4fe7`，ZIP SHA-256 `1873bd558ca8c8aab19125bf8f52ae6769fc935d23ede84f35f505b63bd42c42`。最终包重跑项目发布门禁与隔离安装；远端 Release、文件逐字节回读和真实更新发现/下载到隔离 profile 均通过。Windows 桌面未验，本轮没有安装或重启用户桌面。
