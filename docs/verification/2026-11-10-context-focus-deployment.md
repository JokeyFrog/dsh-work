---
status: evidence
updated: 2026-11-10
---
# 主控上下文聚焦合入 develop 与本机重载

结论：PASS（代码优化、合入、发布重载与数据保留）。真实模型按需展开资料及减少重复澄清的效果尚未验收，不将离线文本比例写成语义准确率。

## 授权与发布

沿用用户在本对话明确要求“分支合入develop并重载dsh”，并结合本轮要求深层优化主控、待办、推荐回复与交接上下文。保留原模型、凭据、账号、会话及全部业务记录。没有手动派发业务 worker、对外发送验收消息或更改业务待办。

- 功能分支 codex/context-focus-20261110，提交 a502ec3。
- develop 基线 4b75bd46eb6a6ee135ca9c39251b3ce3d55d7591。
- 集成分支 codex/merge-context-focus-develop-20261110。
- 合并提交、推送 origin/develop 及真实运行源：1fa6c179831e96bbf1a020b0c433ac5a1074c24c。
- 干净的 detached 发布目录 .runtime/releases/1fa6c179831e；DSH/SDK 保留 0.2.2-rc.1，插件仍为 0.2.0。

功能与集成提交的源码树相同，无冲突或并行新增变化。优化详见[本地验收](2026-11-10-context-focus.md)。

## 检查与发布过程

合并后的 pnpm test：553 项通过；功能及发布 worktree 的 pnpm build 通过。实际安装 SDK 的 controller/channel/image/plugin 四项隔离契约全部通过，模型为合成，不发送真实联系人消息。CodeGraph strict-all 审计、导出、bootstrap 和 git diff --check 通过，无未解决本地资料缺口。

发布构建包含宿主、客户端、dist、指令及官方认证程序。Mac 官方二进制 SHA256 与 PROVENANCE 一致，实际安装目录调用 getVendorBinaryPath、execVendor(['login','--help']) 返回 0。45 个运行文件、包声明和 package-lock.json 摘要绑定源码提交。预检首次错误使用不存在的 pnpm-lock.yaml，改为已跟踪的实际 package-lock.json 后重新生成清单通过；没有跳过锁文件核验。

确认无 queued/running/unknown worker，正常退出 DSH，旧主/宿主进程 61078/61103 已退出。停机备份 hikwork、sessions 和 desktop profile，保留符号链接；敏感备份目录 0700、文件 0600，旧 lib/dist/agent 单独备份。精确校验原安装指向 .runtime/releases/4122430ccaec 后，原子替换为新发布目录并执行 install:dsh，再从原应用入口启动。

新主/宿主进程为 66643/66705，约 16:04 启动。原生 Work 页面正常加载且保持登录；DSH 插件详情显示启用、来源 link 指向 1fa6c179831e，**共一个组件、一个运行中**。主控 phase=running，error 与 maintenanceError 均为空。45 个安装文件摘要与发布清单一致。

## 保留验证

| 对象 | 停机前 | 重载后 |
|---|---:|---|
| 项目 | 6 | 原 ID 全部保留 |
| 待办 | 163 | 原 ID 全部保留 |
| 执行 | 43 | 原 ID 全部保留 |
| 消息 | 4,665 | 原 ID 全部保留 |
| 回复 | 38 | 原 ID 全部保留 |
| 会话持久文件 | 2,120 | 2,096 份字节不变，24 份仅追加；无缺失/重写 |
| 工作及表达记忆 | 5 | 原内容全部保留 |

profile package.json 除预期插件路径外一致，cordis.patch.yml 逐字一致；原事项 482efc3df936891c26cd1b64 的澄清 answers 完整一致。原业务事项在此次重载前已有只读调查结果，但处于 failed/review 的报告复核状态；重载后保留原事实，没有为验收重复执行或伪造已完成实现。

## 证据与剩余边界

原始清单、授权、构建、停机备份、文件摘要与前后保留结果保存在 Git 忽略的 .runtime/environment-operations/context-focus-20261110。旧发布目录 4122430ccaec、旧构建及停机备份保留，未执行回滚或清理。

此验收证明新版本实际加载与数据保留，不证明主控所有语义判断均正确，也不证明原业务格式修改已实现、验证或提交 PR。原生查询仍用关键词相关性；必要正文超预算时继续明确保留入口，原关闭专项完整后文核对继续执行。
