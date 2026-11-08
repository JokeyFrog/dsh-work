---
status: history
updated: 2026-11-08
---
# 消息与 Mac 界面改动合入 develop

用户明确要求合入 develop。以 origin/develop 的 03516ae 为基线，在隔离分支 codex/merge-message-experience-20261108 中 cherry-pick -x 本次提交 cef4927，生成 80cebd0。源分支同时存在独立登录修复与安装验证记录，本次未带入；vendor 及认证测试与目标基线一致。

本次功能源码与原提交一致；唯一冲突为文档图快照，按目标分支实际文档重新生成。构建、407 项单元测试、新功能 7 组、普通浏览器 79 项、样式 30 项、SDK 隔离及 CodeGraph audit/export/bootstrap 验证通过；结果见[集成验收](../../../docs/verification/2026-11-08-message-experience-develop.md)。原功能的[416 项源分支验收](../../../docs/verification/2026-11-08-message-experience.md)保留，不能替代目标分支实际验证。

代码提交 80cebd0；本记录与最终文档图另行提交，最终 develop 哈希见 Git 历史。未修改真实环境或部署宿主。
