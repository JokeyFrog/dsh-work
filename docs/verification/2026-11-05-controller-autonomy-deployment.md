---
status: evidence
updated: 2026-11-05
---
# 主控持续推进本机升级

结论：PARTIAL PASS。MR !1 已按用户本轮明确授权合入 develop，合并提交 `4b529e0121539c5d26c51fa5f5313bb0a5ab8238`；该提交的插件已构建、安装并重启加载。本地测试、SDK、真实界面和数据保留通过；恢复后的后台任务出现一条宿主 prompt 拒绝，未将该业务执行算作通过。

## 组件和操作

- 目标仍是本机 macOS arm64 / DeepSeek Harness 0.2.1-rc.5，应用和 SDK 不变。更新 lib/index.js、lib/client.js、dist 和 agent；vendor/hiklink-cli 与合并源码保持一致，记录 SHA256。
- 确认无 running/queued/unknown worker 后进行重启。首次快捷键没有退出，第一份备份不作为停机证据；随后通过原生菜单正常退出，确认主/宿主 PID 均退出，再生成 final-stopped-backup。未强杀、删除或回滚数据。
- 备份原 lib/dist/agent、停止后的 hikwork/sessions/desktop profile；0700 目录、0600 数据文件，保留符号链接。执行 pnpm run install:dsh，安装链接仍指向当前仓库。
- 原应用入口重新启动，主进程 47951、宿主 47975；安装产物 SHA256 与构建一致。主控 AGENTS.md 与当前 controller-chat.md 相同；后台控制指令直接从当前 agent/controller.md 读取。

## 验证结果

| 检查 | 结果 |
|---|---|
| 合并后的 pnpm test | PASS，281/281 |
| 合并后的 pnpm build | PASS，包含类型检查、宿主、客户端与页面构建 |
| 已安装 Electron 执行 tests/dsh-controller-contract.mjs | PASS，压缩、重放、上下文及 token 契约 |
| 同入口 tests/dsh-image-contract.mjs | PASS，真实附件解码/持久化及独立原图复核输入；模型模拟 |
| 同入口 tests/dsh-channel-contract.mjs | PASS，真实 Cordis 通道契约，无实际发信 |
| 同入口 tests/dsh-plugin-contract.mjs | PASS，插件发现、唯一实例、安装迁移及配置保留 |
| 真实桌面原生插件列表 | dsh-amr-test-work 已安装、启用 on |
| Work 与主控界面 | 新“自动跟进”状态可见；主控历史、加载较早记录、原生输入框可用 |
| 持久数据 | 原 4 项目、141 待办、6 运行 ID 保留；526 个已有会话文件均存在且原字节前缀未改写；profile 摘要一致 |

原始证据、备份、日志与摘要在 `.runtime/environment-operations/controller-autonomy-20261105/`；以 final-stopped-backup、session-manifest.json、installed-artifacts.json、acceptance.json 为准。未向原生主控注入验收消息，也未人工派发业务 worker 或联系人试发。

## 业务运行限制

恢复原启用配置后，后台按已有事项产生一个 investigate 的后续只读运行（不是本次人工验收派发）。该请求记录 prompt rejected；其原生会话只有创建/权限/模型选择事件，没有任务输入或工具事件。SDK 源码确认此提示是宿主 prompt 接收失败的通用包装，但现有持久回执未保存内层 reason，不能据此断言模型、附件或权限的具体故障。

运行观察仍显示 running 且保留拒绝错误，此项状态需要进一步修复核对；没有重发、不修改真实状态伪造终态，也未将其记为业务成功。本次完成升级与运行可用性验证，不宣称真实自动改码、业务 PR 或联系人答复端到端通过。后台主控已继续处理其他消息/生命周期事件，原配置和暂停状态保留。
