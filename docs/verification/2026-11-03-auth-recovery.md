---
status: evidence
updated: 2026-11-03
---
# 登录恢复与插件重装验证

## 真实只读诊断

脱敏探针 `.runtime/verification/auth-recovery/probe.mjs` 读取插件配置和同账号系统凭据，仅输出有效期、是否相同和错误码，不落盘令牌。两份 JWT 相同且于北京时间 2026-11-03 04:51:20 到期；各自 GET 会话列表均返回 HTTP 200 / errcode 40030。系统读取成功，排除本次钥匙串权限失败；旧实现暂停后不再检查，构成恢复阻断。

官方认证程序 help 提供用户名/密码登录，无刷新命令；只读会话探针退出 1，未证实无密码续期。配置无 refresh token。重启宿主后 MOA 身份被服务拒绝并清除，界面进入 OA 登录；本轮不保存密码、不复用 HikLink 凭据访问 MOA。

## 实现与测试

失效后每分钟只读检查、验证通过才恢复业务处理；用户手动暂停清除恢复计划，普通网络失败不进入认证恢复。设置增加恢复状态、停止自动恢复和重新登录入口。

- `pnpm exec tsx --test --test-name-pattern 'expired login retries|manual pause|network failures do not' tests/core.test.ts`：先失败，修复后 4/4 通过。覆盖冷却、失败重试、成功恢复、手动暂停持久化、并发暂停优先、网络失败分类。初轮曾遇到测试清理与异步整理竞争，已移除该认证用例中无关的业务项目以隔离验证范围。
- `pnpm test`：65/65 通过。
- `pnpm build`：类型检查与构建通过。
- `pnpm run test:copy`：1/1 通过。
- `FIXTURE_AUTH_EXPIRED=1 FIXTURE_PORT=4319 pnpm run test:browser` + Chrome CUA：1920×1080 合成服务显示主控一级菜单、等待凭据状态与停止自动恢复入口；点击停止后状态变为已暂停，点击重新登录进入 OA 表单。截图在 `.runtime/verification/auth-recovery/settings.png`。成功令牌恢复是模拟验证，不作为真实续期证明。

## 安装边界

用户明确要求本机重装，执行 `pnpm run install:dsh`，目标为现有 desktop profile 链接，保留账号数据；配置备份在 `.runtime/install-backups/2026-11-02T23-59-15.983Z/`。重启 DeepSeek Harness 后进入 OA 登录页；安装链接与构建 SHA-256 记录于 `.runtime/verification/auth-recovery/install.json`。旧版暂停状态不自动开启恢复检查，当前仍需完成一次正常登录。仓库无环境 profile 和集成标准文件，使用 README 中现有安装契约与脚本，未创建远端环境或传输。

未完成：真实账号重新登录及随后恢复验收；当前需要用户在 DSH 登录页输入 OA 密码。
