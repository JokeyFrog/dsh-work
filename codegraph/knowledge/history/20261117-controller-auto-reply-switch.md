---
status: historical
updated: 2026-11-17
---
# 主控主动答复默认关闭

用户要求增加主动答复开关，关闭后主控答复全部保存为推荐，默认及发布包均关闭。基线为 `origin/develop` 的 `33251f4`，分支 `codex/controller-auto-reply-switch-20261117`。

配置、迁移、消息/事项/推荐模型上下文、来源澄清、即时及进展答复、任务结果反馈共用 `autoReplyEnabled`。发送策略立即应用，其他配置继续等待当前批次完成；已排队草稿降为推荐且保留证据，关闭再开启不会恢复原自动发送。来源澄清保留问题跟踪并进入消息页的人工采用路径。规则与取舍见[主控契约](../../../docs/controller.md#主动答复开关2026-11-17)。

十项新增回归及完整 1136 项、类型检查/构建、两项安装 SDK 契约、三组真实页面回归、实际 npm 包解包启动默认及数据隔离验证通过。详见[验收记录](../../../docs/verification/2026-11-17-controller-auto-reply-switch.md)。未发布新 Release、重载本机 DSH 或向真实联系人发信。

实现提交 `19311fbd5bb045264785f116643067bb995f743f` 已推送，关联 [MR !125](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/125)，目标 develop。
