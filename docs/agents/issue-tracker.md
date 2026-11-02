# Issue tracker: GitLab

任务和规格存放于 https://iris.hikvision.com.cn/chenzhijie5/amr-test-work 的 Issues。
使用 glab；在本项目目录运行，并核对 origin 指向上述项目。

## 常用操作

- 发布任务：`glab issue create --title "标题" --description "正文"`
- 读取任务：`glab issue view <编号> --comments`
- 列出任务：`glab issue list`
- 添加评论：`glab issue note <编号> --message "正文"`
- 添加或移除标签：`glab issue update <编号> --label "标签"` / `--unlabel "标签"`
- 关闭任务：先记录结论，再运行 `glab issue close <编号>`
- 合并请求使用 `glab mr` 子命令。

多行正文通过 `glab api` 的 JSON 输入文件传递，保留真实换行。
技能要求“发布到任务跟踪器”时创建 Issue；要求“读取任务”时读取 Issue 和评论。

## Merge requests as a triage surface

**MRs as a request surface: no.**

## Wayfinding

规划使用带 `wayfinder:map` 标签的 Issue。
子任务正文开头记录 `Part of #<规划编号>`，类型标签为
`wayfinder:research`、`wayfinder:prototype`、`wayfinder:grilling` 或 `wayfinder:task`。
阻塞关系优先使用平台原生关联；不可用时在正文记录 `Blocked by: #<编号>`。
按规划顺序选择无未关闭阻塞且未分配的任务，领取时分配给执行者。
完成后记录结果、关闭子任务，并在规划 Issue 补充结果链接。
