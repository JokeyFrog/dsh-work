---
status: current
updated: 2026-11-04
---
# 本机 DSH 部署契约

目标为当前用户 macOS arm64 上的 DeepSeek Harness 0.2.1-rc.5，应用位于 `/Applications/DeepSeek Harness.app`。本契约仅适用于本机桌面插件，容器生命周期和远端传输流程不适用；不包含平台服务、网关或远端环境部署。

用户明确要求本机部署时，允许构建插件、正常重启 DSH、通过主控发送带验收标记的测试输入及验证中断恢复。保留模型、凭据、账号、项目、待办及全部历史会话；不凭此授权真实 worker 派发、对外消息或清理数据。

## 组件与数据

| 组件 | 处理 | 生效核对 |
|---|---|---|
| 插件宿主 `lib/index.js` | 按选定提交重新构建 | SHA256、安装链接、新进程、实际行为 |
| 客户端 `lib/client.js` 与 `dist/` | 随同宿主构建 | SHA256 与真实 Work 页面 |
| 指令 `agent/` | 与源码版本一致 | 启动复制至主控工作区 |
| DSH 应用和 SDK | 保留安装版本 | 真实 SDK 契约测试 |
| `~/.dsh/profiles/desktop` | 保留配置 | 配置摘要前后对比 |
| `~/.dsh/hikwork`、`~/.dsh/sessions` | 保留持久数据 | 原记录 ID、原会话日志及新增交接来源校验 |

安装使用 `pnpm run install:dsh`；已有链接必须指向当前仓库。构建前备份旧 `lib/`、`dist/`、`agent/`；正常退出且确认后端退出后，备份上述持久目录和 profile（保留符号链接）。备份只存于 Git 忽略的 `.runtime/environment-operations/<release>/`，目录 0700、文件 0600，凭据内容不进入验证报告。

插件包通过 `dsh.bundle.patch` 声明根目录 `cordis.patch.yml`，安装脚本将 `dsh-amr-test-work` 加入 desktop profile 的 `dsh.profile.bundles`。旧版安装脚本生成的直接加载块迁移移除；自定义过的旧加载块中止迁移，避免丢失配置。其他 profile 设置与数据保留。验收同时检查原生“已安装插件”卡片、启用状态及组合后的唯一加载实例；仅 Work 入口可见不足以证明插件列表登记成功。回归入口为 `tests/dsh-plugin-contract.mjs`，使用安装的 Electron/DSH SDK 与隔离 profile。

## 执行与验收

1. 核对当前分支、提交、链接、运行进程及无执行中的 worker；记录授权、组件清单、保留项和回滚副本。
2. 合并后执行 `pnpm test`、`pnpm build`、安装 SDK 的主控与通道契约测试；文件摘要绑定选定源码和依赖锁。
3. 完成备份后从原应用入口启动 DSH。真实主控验证共享上下文、记忆持久化、历史总结与轮换；中断后核对活动指针及来源去重。模拟测试与真实模型结果分开记录。
4. 核对原数据仍在、配置摘要一致、旧会话可访问、交接摘要能回溯原文。验收失败先保存失败证据；若需回滚，退出进程并恢复旧构建，保留新增数据。数据回滚须另行评估，不能覆盖部署后新增的工作记录。

本流程不删除备份、会话或缓存。记录实际命令、结果、源码提交、构建摘要、前后进程及未验证项目；报告不得将旧健康进程或仅编译成功当作部署成功。

## 已观测的桌面启动问题

2026-11-04 本机重复重启后出现 `desktop welcome: Web authentication failed`。宿主为不同监听端口生成不同名称的 dsh-auth-* Cookie，已有 71 条本机 Cookie 形成约 16KB 请求头。停机备份 Cookie 数据库后，仅清理 127.0.0.1 的旧握手记录，重新启动恢复，账号和 profile 保持原样。见[部署记录](../verification/2026-11-04-followup-deployment.md)。这是本次有备份的局部恢复，不是常规清理授权；再次出现时先核对日志及 Cookie 元数据，不输出值、不直接清理账号凭据或整个用户目录。
