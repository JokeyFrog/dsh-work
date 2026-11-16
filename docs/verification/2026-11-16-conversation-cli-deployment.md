---
status: evidence
updated: 2026-11-16
---
# 对话 CLI 本机重载验收

用户确认“现在重载，允许中断当前回合”后，从 develop 的固定提交 **04c9f986b12dbf56da95959f3e8f493bc6a715ed** 完成本机重载。源码及隔离验证见[前轮验收](2026-11-16-conversation-cli.md)，对应 [MR !94](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/94)。

## 实际加载

- 发布目录为主克隆下 `.runtime/releases/04c9f986b12d/`，detached、锁定、Git 干净。46 项插件运行文件及入口、DSH 应用程序包摘要通过；运行代码变化为宿主和客户端，指令、业务 CLI、认证组件及其他运行文件保留。
- 正常退出旧主进程 5811、后端 5834，完整停机备份为 3,604,224,000 字节。仅将已核对的插件安装链接原子替换到新发布，运行原安装器后启动原应用。新主进程 42673、后端 42697，网页端口 65305。
- 实际插件卡片启用，来源为固定新目录，“共 1 个 · 1 运行中”；DSH / SDK 保持 0.2.2-rc.2，Codex CLI 保持 0.147.0。

## 真实界面及持久记录

question-answer 原对话输入区已显示 Codex CLI。通过真实下拉框依次选择 DSH、Codex CLI，保存成功，原模型 MiniMax-M3.1-Flash / High 保留。原生线程映射仍为同一线程，原回合按授权正常记为 aborted/disposed；没有自动重放原业务输入。

新建空白对话继承项目 MiniMax-M3.1-Flash / High，手选 Grok 4.5 后切换到其他会话再返回仍保持 Grok。原生日志保留初始化及手选 model/selection。该检查没有发送模型请求；真实发送保持新模型由前轮实际 SDK/CLI 的合成 Responses 两轮验证覆盖。验收期间原生模型菜单同时更新全局默认值，最终已按停机副本恢复为 openai / gpt-6.1-sol / medium，原业务对话自身的 MiniMax / High 保持。

## 数据保留和收尾

停机前 9 项目、215 待办、4117 消息、81 执行、45 回复的原 ID，2452 个会话日志原字节前缀及九份配置通过保留核对。本轮没有到期消息需从归档补验。模型、Bot 绑定、原生凭据和项目配置保留，profile 仅插件链接路径变化；没有业务 worker 派发或对外消息。

证据位于主克隆 `.runtime/environment-operations/conversation-cli-20261116/`，包含 plan、完整停机备份、制品摘要、实际插件发现、ui-acceptance、preservation 和 acceptance。环境工具的 deployment-record 仅记录 preflight，实际生效以上述实机和数据证据为准。旧 191a4caf5965 发布及全部备份保留；限定根目录清理 dry-run/execute 均为零删除，部署锁已释放。

本报告只覆盖本次本机重载与无模型请求的界面验收；新的控件位置或原生菜单样式要求由后续版本单独验收。
