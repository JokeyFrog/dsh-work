---
status: history
updated: 2026-11-08
---
# 登录过期后反复请求 macOS 钥匙串授权

用户反馈 hiklink 登录过期后持续弹出系统钥匙串密码窗口。无打开的关联 GitLab Issue，按直接请求定界；工作树有其他并行改动，本轮只提交认证与其文档、测试文件。

最小复现运行真实 CLI 入口，模拟系统和网络边界：过期 JWT 的 3 轮检查触发 6 次钥匙串读取，HTTP 401 或服务端提前拒绝触发 3 次，拒绝授权后继续请求。定位到本地过期同步与服务端失效重试都调用会启动 `/usr/bin/security` 的适配器；macOS 保存密码读取恒为空，因此旧静默续期分支不是本次触发者。

取舍：不为后台引入新的原生钥匙串程序，也不把用户一次授权视为后续定时检查可继续弹窗的许可。[auth.mjs](../../../vendor/hiklink-cli/src/auth.mjs) 默认非交互，macOS 不读取系统令牌；[cli.mjs](../../../vendor/hiklink-cli/src/cli.mjs) 仅主动 login 在官方认证成功后显式允许交互。自动探针可验证插件配置中正常更新的令牌；macOS 不再自动导入系统钥匙串令牌。Windows 原路径及 MOA 隔离保留。

本地认证回归由 4/10 通过变为 10/10，CLI 协议与认证 17/17、消息/文档/工作台 43/43、全量 416/416、类型检查通过。真实安装两脚本与修复前 HEAD 摘要一致，隔离的安装 baseline 复现 6 项失败，candidate 10 项通过。当前桌面副本待明确授权后应用，未访问真实钥匙串或执行真实登录，不能宣称桌面已修复。长期事实见[当前能力](../current/hiklink-auth.md)，命令与边界见[验证记录](../../../docs/verification/2026-11-08-hiklink-keychain.md)。

提交由 `fix(auth): stop background macOS Keychain prompts after expiry` 标识，提交后以 Git 日志解析，避免在提交内容中记录尚未存在的自身哈希。原始测试、候选文件与安装计划保留于 Git 忽略的 `.runtime/`。
