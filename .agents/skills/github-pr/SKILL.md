---
name: github-pr
description: 为 dsh-work 起草、创建或更新 GitHub Pull Request，核对 develop 目标、分支策略和实际验证。
metadata:
  credits:
    url: https://github.com/humanlayer/skills/blob/main/plugins/show-me/skills/show-me/SKILL.md
---

先读项目规则与[仓库及 Issue 约定](../../../docs/agents/issue-tracker.md)。工作台 PR 目标为 [JokeyFrog/dsh-work](https://github.com/JokeyFrog/dsh-work) 的 `develop`；从本机 `origin` 核对，不按当前目录名猜测仓库。已有未提交改动按任务范围保留，不覆盖或混入。

## 起草

优先按仓库实际存在的 GitHub PR 模板写正文，标记已验证的检查；没有模板时写「改动」「验证」「合入风险」。仅记录已执行的命令及结果，并列出未验证的检查及原因。使用 `Closes #N` 前确认 Issue 属于目标仓库、且合入确实关闭该 Issue。起草不授权提交、推送或发布。

## 创建或更新

1. 仅在用户明确要求时提交、推送和创建或更新 PR。核对本地分支和相对 `develop` 的差异，按项目规则使用 `codex/` 任务分支，只暂存本任务文件。不要直接推送 `develop`，不要强推。
2. 根据实际变更执行项目本地检查；说明失败及未覆盖的检查，不声称未经验证的结果。确认 `gh` 在同一 GitHub 仓库有权限。
3. 使用 `gh pr list --repo JokeyFrog/dsh-work --base develop --head <任务分支>` 查询同源同目标 PR，优先更新已存在的 PR，不重复创建。用 `gh pr create` / `gh pr edit` 的 `--body-file` 提交 Markdown 正文；创建时显式传入 `--repo JokeyFrog/dsh-work --base develop --head <任务分支>`。
4. 回读 URL、目标/源分支、草稿状态和正文，报告真实链接与验证边界。创建或更新 PR 不授权合入、发布或部署。
