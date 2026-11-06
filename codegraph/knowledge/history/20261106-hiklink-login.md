---
status: evidence
updated: 2026-11-06
---
# 发布目录缺少认证程序导致登录失败

用户在 Work 页面重新登录时报 HikLink 通用错误码 1。同账号 OA 正常，旧系统 JWT 到期仅说明需要重新认证。用户授权临时脱敏诊断后，确认安装发布目录 `.runtime/releases/66cad85888f9/` 缺少 Git 忽略的官方 macOS 认证程序；诊断入口随即还原。

用户明确授权补齐并验证后，仅新增官方原样 `HikLink-cli-darwin-x64`；摘要与[来源记录](../../../vendor/PROVENANCE.md)一致。保留原源码提交 `66cad85888f9668ee77bf7eef3c888a8de8838b4`、运行进程、安装链接和持久数据，不升级整套插件。构建和单元测试无法代替认证运行时依赖检查，故[本机部署契约](../../../docs/environments/local-dsh.md)增加二进制组件及实际安装目录启动检查。

验证：缺失文件断言修复前失败；补齐后实际引擎 `login --help` 退出 0；用户正常重新登录成功；`node .runtime/hiklink-login-20261106/verify.mjs` 通过 HTTP 200 / errcode 0、账号 verified、paused=false、无 lastError、MOA 身份匹配及临时诊断还原检查。无业务源码变动，未重复编译、单元和浏览器测试。详细边界见[验收记录](../../../docs/verification/2026-11-06-hiklink-login.md)。

文档收尾在 `codex/controller-closure` 分支提交；提交哈希与推送结果以最终 Git 回执为准。`node scripts/codegraph/knowledge.mjs audit --strict-all` 已通过，阻断引用与本地缺口均为 0；收尾运行 `node scripts/codegraph/knowledge.mjs export` 刷新文档图。仍未验证无密码续期；通用错误提示未调整。
