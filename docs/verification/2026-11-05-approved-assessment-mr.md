---
status: evidence
updated: 2026-11-05
---
# 原待办从评估接续代码交付

原 Excel 工作草稿事项的根因是初始 requestAction=investigate，两个完成条件都只覆盖评估。旧代码把调查报告 completed 写成 done，且发表关联 PR 后也会结束事项。修复让已确认方案的评估保留原 ID，复核原需求和回答后接续独立代码分支与测试。已提交 MR 的事项继续等待用户合入，并核对后续部署版本。

- 本地生产入口测试覆盖历史已完成评估、回答与原需求校验、仅一次代码执行、提交后保持 tracking、跨主机 MR 精确关联，以及按合入提交核对部署。覆盖错误分支、其他仓库、未合入、部署失败、祖先提交、回滚和丢失部署来源。
- `pnpm build`、`pnpm test` 在工作台发布源码验证。隔离 Chromium 跑 `--auto-progress-only`，校验待处理中的审查状态、实际分支与 MR 链接。
- 业务仓库已创建 [Excel 工作草稿 MR !1](https://iris.hikvision.com.cn/chenzhijie5/algo-test-platform/-/merge_requests/1)。真实只读采样已核对 open、develop、分支 codex/work-f2ed315e4512-excel-drafts 和提交 22eb1e4。业务实现使用隔离 SVN 的 61 项后端回归、220 项前端单测及真实浏览器验证。
