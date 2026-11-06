---
status: evidence
updated: 2026-11-06
---
# HikLink 登录失败与认证程序补齐

结论：PASS。适用于本机 DeepSeek Harness 0.2.1-rc.5、amr-test-work 0.2.0，安装发布目录 `.runtime/releases/66cad85888f9/`，源码提交 `66cad85888f9668ee77bf7eef3c888a8de8838b4`。本轮不升级插件源码或重启宿主。

## 原因与证据

用户反馈 Work OA 登录提示“HikLink 请求失败（1）；请检查网络或登录状态”，同账号 OA / HikLink 客户端正常。初始只读探针确认系统旧 JWT 在北京时间 2026-11-06 04:47:40 到期，会话接口 HTTP 200 / errcode 40030；这说明需要正常重新登录，不能解释新的认证尝试失败。

用户明确授权临时脱敏诊断后，仅在实际安装 CLI 包装入口记录登录失败原因，过滤密码、令牌和 URL 查询值。09:53:17 捕获原始原因“未找到内置认证引擎二进制程序 (darwin)”，随即还原入口文件并核对原 SHA256。随后 `getVendorBinaryPath()` 返回 null 的断言失败，确认安装 worktree 中整个 `bin/vendor/` 缺失，而主源码目录存在官方 macOS 二进制。该文件被 Git 忽略，创建发布 worktree 不会自动带入；原构建及测试未验证这项运行时依赖。

## 修复边界

用户另行明确授权“允许补齐并验证”。09:55:25 仅向当前安装目录新增 `vendor/hiklink-cli/bin/vendor/HikLink-cli-darwin-x64`，53,734,656 字节，权限 0755，SHA256 为 `d785502aaca8ae353f4860112dc46ce625c53d8eaf095db55e7c3714951f000c`，与[来源记录](../../vendor/PROVENANCE.md)一致。安装前核对链接仍指向原发布目录，目标文件不存在；拒绝覆盖已有文件。临时诊断已完全还原。

宿主、客户端、页面、指令、安装链接、DSH SDK 与源码版本保持原样；未改写账号状态、凭据、模型、项目、待办或历史文件，未发送消息或执行 worker。新凭据由用户在原 Work 页面完成正常登录后生成。授权不包含数据清理或回滚；若需撤回新增程序，只能在核对其摘要及独立授权后移除该新增文件，不覆盖业务数据。

## 实际验证

- `node .runtime/hiklink-login-20261106/manage-diagnostic.mjs plan`：准备补丁；脱敏样本检查通过，`node --check .runtime/hiklink-login-20261106/patched.mjs` 通过。初稿将导入放在 shebang 前导致语法检查失败，已在应用前调整并重新通过检查。
- `node .runtime/hiklink-login-20261106/manage-diagnostic.mjs install` / `restore`：经授权捕获一次错误后还原；包装入口恢复原摘要 `c7a1612ed602ab1c82105f16c0a1d5647b64811d4ce0bf7c349a1b9b30c7f8b7`。
- 实际发布目录 `getVendorBinaryPath()`：修复前为 null、断言失败；补齐后找到程序，执行权限与来源摘要通过，`execVendor(['login', '--help'])` 退出 0。
- 用户确认“登录成功，已进入 Work”。
- `node .runtime/hiklink-login-20261106/verify.mjs`：09:56:09 通过。安装链接、二进制摘要、执行权限、认证引擎启动、临时诊断还原均通过；以用户新凭据只读请求会话接口，HTTP 200 / errcode 0；account.status=verified、paused=false、无 lastError，HikLink 与 MOA 身份匹配，执行中的 worker 为 0。

脱敏原始证据保留在 Git 忽略的 `.runtime/hiklink-login-20261106/`，不将令牌和密码写入报告。未改业务代码，因此不重跑编译、单元或浏览器回归；真实页面恢复由用户确认并与只读运行核对交叉验证。知识文档检查与导出结果见本次开发记录。

本轮验证正常密码登录后的恢复，不验证无密码续期、其他平台或上游认证协议变更。通用错误提示仍未区分缺失认证程序，部署契约已加入实际安装目录的认证组件检查。
