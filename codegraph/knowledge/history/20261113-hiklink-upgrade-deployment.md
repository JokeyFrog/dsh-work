---
status: historical
updated: 2026-11-13
---
# DSH 最新内容与单次钥匙串授权发布

用户授权升级、更新原 OA 缓存并优化为一次授权。本机最终加载 develop `3e6862c407906d1757be6a5ff9977adb40e4c270`，代码提交 87d4616、68c433f 经 !72/!73 合入；保留 DSH / SDK 0.2.2-rc.2，四份完整停机备份与旧发布全部保留。

893 项、构建、五项 SDK、Electron 24 项认证、45 个制品和原数据/模型/会话保留通过。当前登录与业务只读正常，单次登录只保留一次 interactive 令牌读取。真实官方认证后重建令牌 ACL/partition 导致完整无交互续登失败，这一上游边界没有被模拟结果替代。未另存新 OA 密码条目或执行真实测试对话/业务发信。详见[发布与未完成项](../../../docs/verification/2026-11-13-hiklink-upgrade-deployment.md)。
