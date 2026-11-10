---
status: evidence
updated: 2026-11-10
---
# 实现回执丢失后的接续验收

## 现场

2026-11-10 本机 DSH 的复制报文事项已经保存了用户的三项澄清。调查完成后，主控创建 execute 记录与独立副本，两处业务文件有未提交改动。本机原生日志第 19 步的可见文字说明要继续读文件；第 20 步只有 reasoning 块，供应商结束原因 stop，宿主回合结束原因 completed。已注入 AMR_RESULT 指令。没有最终可见报告、提交或 MR。证据未显示超时或步数上限。

宿主事件监听保留了上一步的文字。格式修复要求原报告的状态、证据和检查逐项可核对，不能从工具调用旁白恢复。原卡复核给出了补实现、测试和提交 MR 的建议；调度入口仅扫描 pending，已准备副本又排除了“继续调查”。同事项 MR 的扫描集合也漏掉了这类 failed 事项。

## 回归

- 修改前用两个最小回放复现。宿主重启读取到上一工具步骤的文字；复核后仍指向旧运行。
- 本地自动化覆盖空最终正文、原项目会话归属、工作目录与副本一致、用户暂停、需求变化、结果不明、托管端不可用、重复 MR 候选、并发推进与接续次数。实现接续复用同一分支和未提交文件，成功报告及平台本地验证后才关联 MR；重复失败保留执行和需要关注的分支。
- 以本项目根目录运行 `pnpm test`、`pnpm build`，并以安装版 DSH Electron 的 Node 模式运行 `tests/dsh-channel-contract.mjs`、`tests/dsh-image-contract.mjs`。本地 617 项测试通过；类型检查、构建、两项 SDK 检查通过。
- 宿主 SDK 检查使用安装包和合成输入。独立调用安装版 WorkingDirectoryService.set / ensure，核对会话 header 保留项目目录、工作目录事件持久化任务副本。

## 真实交付与 DSH 重载

按本次明确授权，先在 Algo-Test-Platform 原项目下派发原卡片的实现需求与已保存澄清。原生会话“复制单参对象逐行输出”接手续办。一次桌面重载中断首轮后，在同一会话继续，使用明确的剪贴板样例校正双重序列化，修正浏览器测试的剪贴板读取时序、参数控件选择和 Java 夹具。业务仓库的 52 项复制专项、前端构建及 6 项完整工作台浏览器用例通过。真实页面执行单参和多参 Java 算法后核对剪贴板与下载正文。实现提交 e0ffd87，验证文档链接修正后的分支头 0a94a6210168a7f1c1b9a1bfc3c30f950c7bc4eb 已推送，[业务 MR !3](https://iris.hikvision.com.cn/chenzhijie5/algo-test-platform/-/merge_requests/3) 开放，目标 develop。

[工作台 MR !5](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/5) 的 1c6aa915e2e74845d328d8631db73e5192bf1137 已合入 develop，真实发布源为 e1335c9d779185022f9cdaa00a97aafda43af0e0。独立发布目录再次通过 pnpm build、617 项测试、安装版 DSH 的 controller / channel / image / plugin 四项契约检查、官方认证程序摘要及帮助命令。

业务 MR 已存在、工作台无活动执行后正常退出 DSH，停机备份 hikwork、sessions 及桌面 profile，另存旧构建。切换安装链接后运行 pnpm run install:dsh，从官方桌面应用重启。原生插件页显示一个组件运行，实际来源为 .runtime/releases/e1335c9d7791。45 项制品摘要相符，原 6 个项目、165 张卡片、43 次执行、5038 条消息、38 条回复和该卡原答案全部保留。1113 份原生会话日志逐份核对原有字节前缀；原 profile 除发布路径外一致。

新版主控在原卡自动发现业务 MR !3，原事项进入 tracking。Work 显示“待确认合入”，展开后的“查看 PR / MR”与 GitLab 开放状态、源分支、源提交一致。此次在线接续由项目原生对话派发，线上核实了失败卡的 MR 发现及待合入状态；缺回执后自动新开接续对话由隔离回归覆盖。业务 MR 留待用户决定合入。

原始验收、保留清单、停机备份和回滚构建存放在主工作区忽略目录 .runtime/environment-operations/delivery-recovery-20261110。旧发布目录 9519dfd9c68a 保留。回滚按部署契约正常退出并切回旧版本，保留新增业务记录。
