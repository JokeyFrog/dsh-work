---
status: historical
updated: 2026-11-17
---
# 主控优化 0.3.3 发布准备

用户要求将本次主控澄清、沟通风格及主动答复开关优化一起发布，并更新和重载本机 DSH，确认主动答复默认关闭。发布基线为 `origin/develop` 的 `86443df00cc447d429d77477cf2bbf8cf15ec358`，此前稳定包为 0.3.2，本机实际运行 0.3.1。此次将 `package.json` 和锁文件统一升至 0.3.3，运行配置、资料和个人偏好按[本机契约](../../../docs/environments/local-dsh.md)保留。

版本分支的完整回归 1136/1136、构建及安装版 DSH 的主控与通道 SDK 契约已通过；投屏组件按固定来源摘要核对。发布文件及真实本机加载的最终状态以发布回执和后续验收为准。

最终 [0.3.3 Release](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.3) 指向合并提交 `323c09850065e0f4303e43b9f88b75918015049f`，包及清单回读一致，上传限速 8000 kbit/s。插件经原生更新逻辑在完整停机备份后安装，本机 DSH 重启；真实配置页和持久状态均确认主动答复关闭。详情、数据留存及一条系统建议复核撤回的边界见[发布验收](../../../docs/verification/2026-11-17-controller-release-033.md)。
