---
status: current
updated: 2026-11-05
---
# 主控高匹配度持续推进

[当前推进契约](../../../docs/controller-progression.md)仍使用已添加且打开的本地项目匹配（至少 0.90、领先第二候选 0.15）。默认跟进原 requestAction，明确交办绑定 followupAction，false 暂停；无需逐项授权或白名单。历史导入边界、账号、群屏蔽、暂停、同项目占用和宿主权限仍生效。

[生命周期契约](../../../docs/controller-lifecycle.md)让调查结束和来源补充独立触发下一步。运行中吸收证据但不并发 worker，旧报告不能覆盖新需求。稳定问题 ID 与礼貌措辞分开；格式失败只修复一次且不得改变结论或证据，执行失败和 unknown 不自动重试。明确等待且没有新证据时不反复调查。

证据直接说明原因的低风险问题，候选与独立复核均达到 0.99 才自动答复。复核读取原图和最新会话，已有人工答复/等待要求则抑制；正文加【工作台助理】，快照过期作废，发送结果不明不重发。评分是策略阈值，不是校准准确率。

代码工作在独立 clone 的 codex/work-* 分支实现；平台固定并重复运行本地验证，仅推送任务分支并创建关联 PR/MR。Todo 保存链接/分支/commit，PR 正文含 Todo ID；提交成功后结束本轮，等待审查，不自动合并 develop/main/master。工具限制是误操作防线，不是操作系统隔离。

[本次验收](../../../docs/verification/2026-11-05-controller-autonomy.md)涵盖本地测试、真实 Git 与模拟托管接口、安装 SDK 与浏览器。此前[本机部署](../../../docs/verification/2026-11-04-followup-deployment.md)仅代表旧版只读调查/交办/暂停；2026-11-05 已按明确授权合入 develop 并升级本机；[部署验收](../../../docs/verification/2026-11-05-controller-autonomy-deployment.md)通过构建、SDK、真实界面与数据保留，但后台一个只读请求被宿主拒绝且状态需核对，因此业务运行验收为 PARTIAL PASS。真实联系人发信与业务项目自动 PR 未联调。

DSH 0.2.1-rc.5 的公开 sessionController.prompt 接收图片上传字段 data（Base64）、mediaType、name；模型消息使用的 attachment 引用不能直接交给该入口，否则附件解码抛 TypeError 并被包装为 prompt rejected。预校验仍在创建会话前进行，入站 SDK 再持久化为附件引用。执行会话接收前为 queued；接收拒绝或交接取消写 failed 回执并释放跟踪，保留宿主 code/reason；成功接收不得覆盖已完成回执。本机已部署包含并行关闭能力的 d2bcf563；原异常请求经停机取证补齐失败回执，实际 Work 执行记录显示失败，未重发。见[拒绝与状态修复验收](../../../docs/verification/2026-11-05-prompt-admission.md)。

2026-11-05 主控新增可逆的 closed 状态：本人在来源会话明确回复解决、相关证据已满 7 天且无同一问题后续时，由模型提议并经来源、同步、状态和并发校验自动关闭；沉默本身不够。原发起人新反馈复现或本人要求继续时重开原 ID，重新调查并保留范围和暂停。页面可手动关闭/重开并显示历史。[当前契约](../../../docs/controller-lifecycle.md#自动关闭与重开2026-11-05)、[验证](../../../docs/verification/2026-11-05-controller-closure.md)包含本地控制逻辑、宽窄屏页面和本机部署（迟到写入修复后正常重启）；真实两条复制相关事项已按用户指令关闭，长期自动判断的语义准确率未验收。
