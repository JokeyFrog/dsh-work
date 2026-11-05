---
status: evidence
updated: 2026-11-05
---
# 原待办从评估接续代码交付

原 Excel 工作草稿事项的根因是初始 requestAction=investigate，两个完成条件都只覆盖评估。旧代码把调查报告 completed 写成 done，且发表关联 PR 后也会结束事项。修复让已确认方案的评估保留原 ID，复核原需求和回答后接续独立代码分支与测试。已提交 MR 的事项继续等待用户合入，并核对后续部署版本。

- 本地生产入口测试覆盖历史已完成评估、回答与原需求校验、仅一次代码执行、提交后保持 tracking、跨主机 MR 精确关联，以及按合入提交核对部署。覆盖错误分支、其他仓库、未合入、部署失败、祖先提交、回滚和丢失部署来源。
- `pnpm build`、`pnpm test` 在工作台发布源码验证。隔离 Chromium 跑 `--auto-progress-only`，校验待处理中的审查状态、实际分支与 MR 链接。
- 业务仓库已创建 [Excel 工作草稿 MR !1](https://iris.hikvision.com.cn/chenzhijie5/algo-test-platform/-/merge_requests/1)。真实只读采样已核对 open、develop、分支 codex/work-f2ed315e4512-excel-drafts 和提交 22eb1e4。业务实现使用隔离 SVN 的 61 项后端回归、220 项前端单测及真实浏览器验证。

## 本机实际验收

发布版本 792d4371f21e。从受控停机备份切换本机 DSH 插件，保留模型配置、项目、运行记录、会话和附件。独立发布目录完成 pnpm build 和 pnpm test（319 项），安装 SDK 的 controller、channel、image、plugin 四项契约通过。

2026-11-05 16:31，本机主控从 GitLab 读取 MR !1，将 Excel 原事项 f2ed315e45122920a70a31fe 转入 tracking。真实 Work 页“待处理”分类显示“待确认合入”；展开原卡可见同仓库 MR 链接、codex/work-f2ed315e4512-excel-drafts → develop 和 22eb1e4。原“两个都同意”回答、来源消息及两次调查记录保留，核对过程没有重复派发。只读核对 GitLab 的提交祖先查询正常。MR 仍开放；真实业务合入和生产部署等待后续回执。本机截图和受限记录位于 .runtime/environment-operations/approved-assessment-mr-20261105。
