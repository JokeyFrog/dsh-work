---
status: history
updated: 2026-11-21
---
# 迁移项目技能至 GitHub 并退役 OA、HikLink 与消息功能

本轮将插件自身仓库、Issue/PR 技能与发布/更新入口统一迁移至 [JokeyFrog/dsh-work](https://github.com/JokeyFrog/dsh-work)：清理项目技能目录中旧 GitLab 绑定（`gitlab-skill-hub`、`dev-environment-bootstrap`、`pr`、`setup-matt-pocock-skills`），新增项目本地 [github-pr 技能](../../../.agents/skills/github-pr/SKILL.md)，并将插件更新与投屏制品来源切换为 GitHub Release；业务项目自身的 Git 托管支持保留。

同时移除 OA 登录、HikLink 凭证依赖与 `vendor/hiklink-cli`：删除 `src/oa-auth.ts`、`src/bots.ts`、`src/documents.ts`、`native/CloudLogin.swift` 及消息发送/附件前端组件，保留本地历史数据与项目/待办/原生主控/独立平台连接。[消息界面](../../../web/messages.tsx) 仅作无请求、无交互的静态预留页。
