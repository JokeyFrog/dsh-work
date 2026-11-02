---
name: gitlab-skill-hub
description: "当 Codex 需要初始化、重建或更新当前项目的 GitLab skill-hub 仓库时使用：只同步当前项目的 .agents、AGENTS.md、setup-claude-agent.cmd、setup-claude-agent.sh，生成包含技能列表和中文功能简介的 README，并通过当前项目 .ssh 凭证提交和推送变动。"
---

# GitLab 技能中心

## 概览

使用随技能提供的脚本同步当前项目的智能体资料到 GitLab `skill-hub` 仓库。不要手工拼目录、手工生成 README 或绕过脚本提交；脚本负责范围控制、中文 README 生成、技能列表生成、旧结构清理、变动检测、提交和推送。

## 快速执行

从当前项目根目录运行，Python 必须使用后端虚拟环境：

```bash
/Users/czj/Documents/hikdev/backend/.venv/bin/python \
  .agents/skills/gitlab-skill-hub/scripts/sync_skill_hub.py
```

试运行只检查来源和即将发布的文件，不写入 worktree，也不推送：

```bash
/Users/czj/Documents/hikdev/backend/.venv/bin/python \
  .agents/skills/gitlab-skill-hub/scripts/sync_skill_hub.py --dry-run
```

## 同步契约

- 管理范围只限当前项目 `/Users/czj/Documents/hikdev/Platform-Runtime-Inspection-Status-Monitor`。
- 默认远端仓库为 `git@iris.hikvision.com.cn:chenzhijie5/skill-hub.git`。
- 默认本地生成 worktree 为当前项目 `.skill-hub-worktree`。
- 默认凭证为当前项目 `.ssh/gitlab_rsa` 和 `.ssh/known_hosts`，只通过 `GIT_SSH_COMMAND` 引用，禁止打印或复制私钥内容。
- 远端当前树只保留根目录下的 `README.md`、`.agents/`、`AGENTS.md`、`setup-claude-agent.cmd`、`setup-claude-agent.sh`。
- `.agents/` 必须来自当前项目 `.agents/`，`AGENTS.md` 必须来自当前项目 `AGENTS.md`，两个安装脚本必须来自当前项目根目录。
- README 必须包含 `.agents/skills/*/SKILL.md` 发现到的技能列表，并为每个技能提供中文功能简介。
- README 必须使用中文说明；除文件名、命令、仓库地址、产品名等必要专有名词外，禁止写英文说明。
- 不再生成或保留 `projects/`、`workspace/`、`manifest/` 等旧结构，也不扫描其他项目目录。
- 复制时排除 `.git`、`.ssh`、缓存目录、虚拟环境、`node_modules`、`.DS_Store`、字节码文件和符号链接。

## 调用流程

1. 运行脚本一次；需要检查范围时先加 `--dry-run`。
2. 查看输出中的发布内容、变更摘要、本地 worktree 和远端仓库。
3. 如果 GitLab 项目不存在，脚本会从空仓库初始化并尝试通过推送创建远端项目；如果服务器拒绝推送创建，先在 GitLab 创建空的 `skill-hub` 项目后重试。
4. 源内容没有变化时，不创建空提交。
5. 源内容有变化时，脚本用中文提交信息记录新增、更新、删除数量，并推送 `main`。

## 资源

- `scripts/sync_skill_hub.py`：当前项目智能体资料的确定性同步、中文 README 与技能列表生成、旧结构清理、变动检测、提交和推送脚本。
