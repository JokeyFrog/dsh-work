# Issue tracker: GitHub

本仓固定为 [JokeyFrog/dsh-work](https://github.com/JokeyFrog/dsh-work)，默认开发分支 `develop`。先核对 `git remote get-url origin`；Issue/PR 命令明确传 `--repo JokeyFrog/dsh-work`。

**PRs as a request surface: no.** 需求以 Issues 为入口；PR 用于交付和代码审查。

- 查看需求：`gh issue view <number> --repo JokeyFrog/dsh-work`
- 查询待分诊：`gh issue list --repo JokeyFrog/dsh-work --state open --label <label>`，标签见[分诊约定](triage-labels.md)。
- 创建需求或反馈：`gh issue create --repo JokeyFrog/dsh-work --title <title> --body-file <file>`；评论用 `gh issue comment <number> --repo JokeyFrog/dsh-work --body-file <file>`。
- 有授权创建 PR 时用 `gh pr create --repo JokeyFrog/dsh-work --base develop --head <branch> --title <title> --body-file <file>`。

通用仓库与多项目协调见 [Home 仓库工作约定](../../../../docs/agents/issue-tracker.md)。
