# DSH 重载与真实队列验收

结论：PASS（本机重载、数据保留和消息页可用）；完整同步补扫及真实模型整理结果仍在运行，未作为本次通过项。用户明确要求“dsh重载”。目标 macOS arm64 / DeepSeek Harness 0.2.1-rc.5，插件 0.2.0，源码基线 develop / d6037e7，含本次队列计数性能修复。

## 执行与发现

原应用/后台 PID 80228/80258，安装链接指向当前仓库。预检无 worker。用户在退出前完成 OA 登录，等待其操作结束后正常退出；停止后备份 hikwork、sessions 和 desktop profile，保留登录完成后的状态。旧 lib/dist/agent 已在构建前备份。备份、清单和脱敏证据位于 `.runtime/environment-operations/reload-d6037e7-20261104/`，目录 0700、文件 0600。

重新构建及安装后，第一轮新后台 33940 在消息计数上持续占满单核，页面空白、请求超时。pendingMessages 为每个候选调用 controllerMessagePolicy，重复遍历所有待办来源。增加 4000 消息 / 120 待办真实队列路径回归，修复前耗时 2807.6 ms 并超过 1 秒门限。队列改为直接检查会话类型和提及，关联待办仍在有界模型批次中解析；保持一周 owner/all 准入不变。

再次构建并正常重启，最终应用/后台 PID 40230/40254。Work 消息页恢复正常响应，CPU 采样约 3.4%；回归场景耗时约 5.4 ms。重载前页面显示等待整理 5786，重载后显示 987。这是过滤规则生效后的计数变化，不代表已完成了差额数量的任务。groupMentionIntakeVersion=1 已写入，群恢复扫描进行中。

## 验证

- `pnpm test`：首次 180/180；性能修复后最终 181/181。中途发现迁移测试在同一路径创建第二个可写 Store 与原异步保存争用临时文件，测试改为读取保存后的 JSON 核对版本，保持持久化断言。
- `pnpm build`：两轮通过，含类型检查；构建文件 SHA256 写入 build-manifest.json，初次清单保留 initial-build-manifest.json。
- `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-controller-contract.mjs`：安装 SDK 的压缩、原文、恢复及上下文合成契约通过。
- 同一 Electron 入口执行 `tests/dsh-channel-contract.mjs`：真实 Session 追加、投影、记录身份及游标恢复契约通过。
- `pnpm run install:dsh`：通过；profile package.json、cordis.patch.yml 与退出后备份逐字一致。
- 真实 CUA 验收：新进程、Work 消息页、已登录账号、项目入口及工作概览可用。
- 保留 3 个原项目、124 个原待办、0 个执行记录；66 份原会话文件的字节前缀全部保留。主控工作区 AGENTS.md 与当前 controller-chat.md 一致。
- localhost 直连 API 返回 403，采用原生 Work 页面与持久状态验证，不将此探测写成 API 成功。

- `git diff --check`、CodeGraph audit/export/bootstrap 通过，local_gap_gate=PASS。

## 剩余边界

最终复核收件箱 v4 已写入，主控进入 running，error 和 noticeError 均为空，退出期间的旧通知错误已清除。同步仍在分批补扫，不宣称完整积压或真实模型整理已完成。没有人工发送验收业务消息、启动 worker 或修改真实待办；未强制压缩/轮换，本次相关能力由安装 SDK 契约验证。未回滚或清理备份。
