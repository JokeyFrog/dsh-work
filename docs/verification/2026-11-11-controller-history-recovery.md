---
status: evidence
updated: 2026-11-11
---
# 历史 JSON 失败事项自动接续

用户要求查清 0ccf6169d9e1c64386e25903（按历史任务批量下发与状态监控）的停留原因，修复后验证、合入、重载 DSH 并复查实际处理。

## 原因与边界

旧版将 SyntaxError / ZodError 与业务取证缺口合并为 evidenceFailure，同版本三次后 blocked=true，选择器永久跳过；代码升级不改变 business version，所以已发布的格式恢复也不会唤醒旧事件。01:42 的 JSON 冻结随后因项目变化被唤醒，04:11 又因“推进引用了未读取的项目记录”停止。10:03 取证时已被新的项目证据变更唤醒，尚未成功提交新的事项复核。

项目 origin 列表只有提交摘要，projectEvidence 原来也只复制摘要。相关业务检出仍为 87d1cfaa，并无 c439a0db / bdde7b8c 对象；已登记的 GitLab API 可读这两份固定提交差异，主控却没有读取入口。因此主控和旧 worker 要求本人提供其本可只读获取的差异。

当前主工作区与安装源不同，初始 CodeGraph 索引也对应旧工作区；已在独立任务工作树建立本地索引并定向核对源码。用户路由中提到的 integration-standard 文档在本 DSH 仓库不存在，本次沿当前主控与本机 DSH 契约实施。

## 实现

- 区分 format、evidence 与 transient。格式失败前两次短退避，第三次起 30 分钟自动复核，后续最多每小时一次；真正的取证缺口仍保留原三次等待。旧版格式冻结记录自动恢复一次；新增正文读取能力用恢复版本标记对旧未读记录冻结再核对一次，原入口、错误和累计尝试保留，新能力下仍失败三次则继续等待。
- 消息与事项采用相同恢复规则，暂停、主控关闭和来源屏蔽仍拦截。技术错误记录为等待自动恢复，不再当作本人需回答的业务问题。
- projectEvidence 可读取注册仓库完整 origin SHA 的差异正文，GitLab 和 GitHub 均使用只读 API；复用原差异筛选、隐私过滤与大小限制。上下文副本承载正文，原项目快照不被修改。
- 原工作范围、测试/环境操作授权、合入/部署/业务验收区分保持。提交片段只证明可见代码。

## 本地验证

三条原冻结/格式冷却回归在修复前均失败。补充覆盖格式迁移仅一次、暂停/关闭/屏蔽、证据错误继续等待、消息原入口不重复、远端完整 SHA 与隐私过滤、GitHub 响应、主控实际 projectEvidence 读正文。用真实冻结快照只读回放，确认原业务事实与尝试历史未改而事件可调度。

真实只读探测已取得 c439a0db（5090 字符）与 bdde7b8c（6138 字符，含标题与限制说明）的差异片段，均含 testCarrierType；原业务检出未 fetch、切分支或修改。GitHub 字段按[官方提交 API](https://docs.github.com/en/rest/commits/commits#get-a-commit)核对。

完整测试、安装 SDK、发布及实际接续结果在下方记录。

本地 npm test 为 663/663 PASS，npm run build PASS；安装版 DSH Electron 的主控、通道、图片与插件四项契约 PASS；文档图 export 与 audit --strict-all PASS。原始输出在任务工作树 .runtime/recovery-diagnosis/，真实快照与探测在主仓库 .runtime/controller-history-recovery-20261111/，均不进入 Git。

## 合入与本机发布

实现提交 58d52eb4fa1e3bff0cdc0df21db3e726dffdb9a2 经 [MR !15](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/15) 合入 develop，合并提交 8ab8d35e3cc7f8384dd214982a6f1bcccda32496。从该合并提交建立独立发布目录 .runtime/releases/8ab8d35e3cc7，重新执行 npm run build、npm test（663/663）及安装 Electron 的 controller、channel、image、plugin 四项 SDK 契约，全部 PASS。

正常退出并确认主进程/后端停止后，完整备份 hikwork、sessions、desktop profile 和旧版构建；确认备份中的状态字节、profile、patch 和原链接与停机基线一致，才切换安装。安装命令首次因日志相对路径不符未执行，随后从选定发布目录正确执行；没有运行主工作区的安装脚本。旧版 4cf150236837 与停机备份保留可回滚。

10:38 新进程上线：DSH / SDK 仍为 0.2.2-rc.1，真实 Work 静态资源与新构建逐字节一致，主控工作区指令与发布版一致；原生插件已启用且共 1 个组件、1 个运行中，路径为新发布目录，HikBot 在线。45 项发布文件摘要、原 6 项目、172 事项、4990 消息（含到期归档核对）、43 执行、39 回复与 1275 份原会话日志前缀核对 PASS。原业务 MR !3 仍为 done / merged / passed，未重新合入。

本机私有发布证据在 .runtime/environment-operations/controller-history-recovery-20261111/，不进入 Git。当前任务开始时原事件已经由项目变更唤醒；本次仅通过正常优先处理入口安排这张已可调度卡片，调用前后事件 ID、版本和尝试次数一致，没有手动清除冻结或伪造成功。旧冻结的自动迁移由前述真实冻结快照回放验证。

## 实际接续中发现的回执读取缺口

首次重载后主控已自动读取两个契约提交及新提交 ffabbfce 的受限差异，并生成逐项消解旧问题的候选。项目新记录触发的过期保护曾撤回旧轮次，随后自动重试；11:01 的候选因 coverage.execution 引用了本轮尚未读取的旧执行 3f1bd94b 被拒绝，旧卡片未被错误候选覆盖。候选的 resolvedQuestions 还混用了有效 projectEvidence 的临时 lookup 编号，原消解校验不会将该编号视为具体事实。两处均可在本机补读或归一，无需本人代取资料。

补充修复仅自动读取当前已读事项执行目录中被实际引用的回执，沿用 run 的访问、快照和预算检查；问题消解中的成功读取编号归一为原授权集合内的具体证据 ID，失败读取、未知编号、无权执行仍拒绝。readable-evidence-v2 对升级前相应冻结提供一次有界窗口，累计尝试保留。

两个正向回归在修复前失败，两个无关执行/读取失败的拒绝回归原本通过；修复后五个新增场景及完整 668 项测试、npm run build、四项安装 Electron SDK 契约全部 PASS。原始输出在补充任务工作树 .runtime/evidence/。提交正文中的开发记录与运行报告仍是可溯源报告，不作为本轮直接执行、部署或业务验收证明。

## 第二次发布与数据保留

补充实现 ba96f46d7ec3706b5558174bacfce4f80432f797，合并当时 develop 的 HikBot 回复标题修正后为 3990e45；仅文档图快照有冲突，重新导出解决。合并后的 668 项本地测试、构建、四项安装 SDK 与严格文档图核对再次全部通过。[MR !16](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/16) 已合入 develop 的 a9d67c14962489717db4464bd0fd9f1310c2d15a，并从该完整提交重新构建、复测、安装。

11:16 正常重载 a9d67c149624。停机全量备份及状态/profile/patch/旧链接核对完成后才切换。真实新进程、Work 资源、主控指令、原生插件唯一组件和 HikBot 在线均通过核对；45 项文件、第二次停机时的 6 项目、172 事项、4981 消息、43 执行、35 回复及 1285 份原会话日志前缀保留 PASS。两次停机间的回复数变化是原会话五条过期推荐草稿被正常复核替换为一条新草稿；所有原非草稿记录保留，未把推荐更新误判为重载丢失。原已完成业务 MR !3 的状态与验证记录保持。

本次私有证据在 .runtime/environment-operations/controller-history-recovery-v2-20261111/。该目录与第一次发布证据都不进入 Git；没有手改原卡片的失败标记、问题、业务成功状态或冻结记录。

11:32 的跨重载核对确认原项目、事项、执行和非草稿回复全部保留；21 条到期消息逐条在归档中找到与停机基线相同的内容摘要。回复草稿更新与消息到期归档均是原处理规则，不作为部署数据丢失。

## 新旧版本判断的进一步修正

!16 后真实主控已自动补读先前被遗漏的 3f1bd94b 回执，但随后候选用旧 87d1cfaa 检出的“无看板、只支持整数秒”否定 11-09 新提交。只读核对固定 c439a0db 文件确认该判断不成立：replay_server.py 第 293 行含 SOP 解绑统计，第 312/346/347 行含批次条数及开始/停止控制，第 619 行以 float 读取 interval、默认 0.5。默认差异只显示文件前 2000 字符，无法供主控直接核对这些后续行；提醒复核原来还未携带本轮项目正文与旧执行报告。

补齐固定提交文件的按需窗口读取、明确差异截断与版本约束，提醒复核同时接收两类已读证据。旧报告仍保留为对应版本的观察，不能据此否定新实现；源码窗口不表示实际环境已部署。三个新回归先失败，补充 GitHub 普通文件校验及主控“原差异与文件窗口并存”的整合回归后，672 项本地测试、构建、四项安装 SDK 全部通过。真实只读文件探测已取得 interval 与看板窗口（3388 / 4940 字符），不修改业务检出；私有证据为 source-window-interval.json 与 source-window-dashboard.json。

旧能力下的已保存复核也按 evidenceReadVersion 自动再核对一次，避免错误结论被 24 小时等待周期继续保留；仅活动且有远端记录的项目事项适用，原业务和现存待复核入口保持，已完成事项不重开。该回归先失败，补齐后最终 673 项本地测试、构建、四项安装 SDK PASS。

## 第三次发布与实际接续

文件窗口实现 f78e24e、旧复核升级接续 c5f33b0a2006522d87d427ad9bcde11dbfd11c0f 已推送，经 [MR !17](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/17) 合入 develop 的 7154294c7b7faa70521f9cd5408c417ad5e45f80。从该完整合并提交重新构建，673 项测试与四项安装 Electron SDK 全部 PASS。

12:10 完成第三次正常停机备份、校验后切换安装并重启。DSH / SDK 仍为 0.2.2-rc.1，真实新进程、Work 资源和主控指令一致，45 个制品摘要、原 6 项目、174 事项、4996 消息、43 执行、36 回复及 1295 份会话日志前缀保留 PASS；HikBot 在线、安装 profile 唯一组件。私有证据为 .runtime/environment-operations/controller-history-recovery-v3-20261111/。原已合入业务 MR !3 的状态和验证保持；没有手改原事项的复核结论、问题或成功状态。

## 本人发起私聊的参与者修正

12:26 的真实候选已通过源码窗口识别本项目控制台的 float 间隔与 SOP 看板，消解两条旧问题，并保留实际环境版本和探测任务回执等业务缺口。但 followup 引用原私聊对方的新消息时被“后续推进缺少原事项参与者证据”拒绝。原 requestMessageIds 只有本人 2673，参与者集合因此仅有本人；原卡 messageIds 已长期关联 2674/2675 等李鹏118 的消息，旧校验没有利用这份已经接纳的私聊对方证据。

现在仅对本人原发起、普通私聊、原卡已关联消息中唯一可识别的非本人对方扩展事实参与者；群聊、无关发言人、多身份歧义继续拒绝，执行授权保持。旧同类冻结按新恢复标记仅核对一次；新保存复核标记更新，旧已保存结论也可再核对。原卡不手动修改。四项专门回归验证接纳唯一对方和三类拒绝边界，677 项本地测试、构建、四项安装 SDK PASS。

## 第四次发布与接续验收

实现 81f26bea767ed85d4bcd3a3c3d469cfaeb811736 已推送，经 [MR !18](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/18) 合入 develop 的 dc78ccc7844d360cbfba55e1cf0f1d44c9f97a38；从该合并提交重新构建并复测 677 项测试及四项安装 Electron SDK，全部 PASS。

12:42 在完整停机备份与逐项核对后加载 dc78ccc7844d。真实宿主/通道、Work 资源、主控指令、45 项制品、原 6 项目、175 事项、4998 消息、43 执行、36 回复和 1302 份会话日志前缀核对 PASS；安装 profile 唯一组件，HikBot 在线，原业务 MR !3 状态与验证不变。实际原卡确实满足“本人原始消息、普通私聊、已关联唯一对方”条件，证明文件为 peer-rule-proof.json。私有发布及后续接受回合证据位于 .runtime/environment-operations/controller-history-recovery-v4-20261111/。

## 进展答复接续与提交正文绑定

12:45 的真实候选已能通过 followup 的私聊参与者检查，却在连带进展答复的另一处 senderId 相等限制被拒绝。另以同一生产调用路径复现：固定提交正文已补读后，答复仍把正文与原目录摘要作完整比较而误报观察变化。两条正向回归在修复前分别报“进展答复必须关联原事项和原发起人”“答复的项目证据已变化”。

将稳定的原事项对方识别共享给后续事实和答复，保留群聊/无关人/身份歧义的收件人限制；只有程序按完整 origin SHA 扩展的正文可在原观察版本及其余元数据一致时用于答复。原观察变化依旧拒绝。覆盖问题消解后的答复证据重绑定、真实收件人、源码正文、变化拒绝，并保证旧已修复失败的退避仅被唤醒一次。七项专门回归及完整 684 项本地测试、构建、四项安装 SDK PASS。答复若转述仓库报告需说明来源和版本，不能声称本轮或当前环境已实测；无法形成可靠答复时省略候选，正常提交有效复核。

## 第五次发布与原生生效

实现 575c10d6b7f488d054dd504cdf704c2466132610 已推送，经 [MR !19](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/19) 合入 develop 的 fe5f7e4d45b73cd3baddf6e4ac6cd8e2887087c6。合并版本重新构建，684 项本地测试、四项安装 Electron SDK 全部 PASS；CodeGraph 本地 bootstrap 索引 135 文件、2436 节点和 11710 边，文档完整性及 local gap gate PASS。

13:21 完成正常退出、全量停机备份、状态/profile/patch/旧链接校验后加载 fe5f7e4d45b7。真实宿主为 live，新 Work 资源和主控指令逐字节一致，45 项文件摘要、6 项目、176 事项、4998 消息、43 执行、36 回复和 1314 份原会话日志前缀保留 PASS。原生插件页面显示已启用、共 1 个组件且运行中、来源为 fe5f7e4d45b7；HikBot 在线。原业务 MR !3 保持 done / merged / passed。私有证据为 .runtime/environment-operations/controller-history-recovery-v5-20261111/。

原事件 ID、版本与累计 attempts=2 保持，主控自动迁移 recoveryVersion=progress-evidence-v4，同版本退避计数重新开始且 blocked=false，自动进入真实模型复核。没有手改业务结论、清除失败标记或另建替代卡片。

## 附带答复未达门槛导致整体回滚

13:28 的真实模型已读取两提交正文并逐项消解两条旧问题，也正确说明提交和开发记录不等于目标环境已部署；附带答复候选 confidence=0.92，独立复核认为探测任务覆盖、目标类型回退细节仍不充分，未达 0.9 推荐门槛。旧实现因这一拒绝抛出“进展答复未通过复核”，将有效的事项复核一并撤回，原事件累计 attempts=3。前述 !19 已修复来源绑定，但尚未修复这项事务边界，不能把重载或进入模型当作原卡已接续成功。

移除该负向评分导致的整体回滚：不建立可发送回复，记录 replyRejection 及明确“未生成草稿或发送”的原生处理记录，有效事项复核继续全部原校验后保存。来源异常和当前观察失效仍抛错。旧失败通过 independent-review-v5 有界接续一次。两个正向场景和旧退避恢复在修复前失败；新增无效 followup、范围变化负向校验保持拒绝，五项专门回归及完整 689 项本地测试、构建、四项安装 Electron SDK 契约通过。

## 第六次发布

附带答复事务修正 eb9a462fa936b92576e8267c6332f6b889c397ae 已经 [MR !20](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/20) 合入 develop 的 63b14eb902f972b75d578ad127b780cbe60f8559。从该合并提交独立构建发布目录，689 项本地测试、构建、四项安装 Electron SDK 全部通过。

13:39 完成正常停机、全量备份及状态字节、profile、patch、旧链接与原构建核验后加载 63b14eb902f9。45 项文件、原 6 项目、176 事项、4998 消息、43 执行、36 回复、1317 份会话日志前缀保留通过，真实资源和指令一致。原生插件启用、唯一组件运行、来源为该发布目录，HikBot 在线，原业务 MR !3 状态和回执保持。私有证据为 .runtime/environment-operations/controller-history-recovery-v6-20261111/。

主控自动将原事件迁入 independent-review-v5，ID、业务版本、累计 attempts=3 保持，未修改原卡业务事实。新复核依照正常入口继续；最终保存及实际语义结果在下方记录。

## 网络恢复后的优先调度与字段位置

!20 的真实复核在 13:55 遇到模型 TIMEOUT/TRANSPORT，按 transient 自动退避而非冻结；项目观察曾短暂变化后恢复，原卡业务字段逐项不变，旧过期回合被正常撤回。13:58 模型恢复，但原优先事件仍等待先前捕获的一批普通复核。实际两个复核名额按原队列补位，未重新检查已恢复优先事项，增加接续延迟。

每个空位重新检查当前已到期优先事项，保持当前调用、会话互斥、八项预算、并发和暂停边界。另在真实候选中多次观察到 automaticReply 被误放在 lifecycleReview 下；沿用原 ownerAttention 唯一字段迁移，只对有效且无冲突的内容移至顶层，避免仅为字段位置再调用模型而增加延迟和漂移。事实、分数及后续校验不变。新增空位优先/暂停/同会话不并发和有效字段/冲突/无效字段六项回归，正向场景在修复前失败。部署记录接口的短时不可用会在恢复后重建事件，读取计划现按事项及业务版本关联，仅复用查询、重新获取全文；新增同版本复用/业务变化不复用两项回归，前者在旧实现失败。原多条同会话复核的私有调用用例与新增互斥约束冲突，首次完整回归停在该等待；调整为真实消息整理与事项复核同会话并行，仍验证双重保留与末次释放，未为旧测试放开复核并发。最终 697 项本地测试、构建、四项安装 Electron SDK 全部 PASS。

## 第七次发布

补充实现 7a2101009a3ea0fcab830938b5f857927bc99cc5 已经 [MR !21](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/21) 合入 develop 的 86ca9b85ae61ea004d7359b3fad31bd2a0ea18b6。从该完整合并提交独立构建，697 项本地测试、构建、四项安装 Electron SDK 全部 PASS。

14:24 完成正常退出、完整停机备份及状态/profile/patch/原链接与构建校验后加载 86ca9b85ae61。45 项发布文件、原 6 项目、177 事项、5052 消息、43 执行、36 回复及 1324 份会话日志前缀保留通过。真实资源和主控指令一致，安装版唯一组件启用运行、来源为该目录，HikBot 在线；原业务 MR !3 状态、合并提交及全部验收回执保持。证据在 .runtime/environment-operations/controller-history-recovery-v7-20261111/。

原历史卡在新进程启动后自动进入真实复核，并主动请求 2698 前后文，未手工清除失败或生成替代卡片。接口故障与来源波动的过程已单独留证，不作为原卡完成证明；最终保存结果在下方记录。

## 澄清问题核对不能只抑制提醒

!21 真实候选已自行读到 c439a0db 契约正文与 bdde7b8c 差异，仍依据旧报告的“整数秒”保留看板归属问题，随后继续补读 75f8394 与新增 875b67a6。代码核对确认另一条缺口：原独立复核的 needed=false 只抑制提醒，不会纠正拟保存的问题。已有版本证据可回答的问题因而可能继续成为阻塞，单纯不再通知无法满足自动接续。

增加独立 questionsSupported 结论，输入为原 followup 校验通过的候选事项及其全部剩余问题，涵盖 wait 保留的问题；事实依据不足时反馈明确补读方向，主控继续取证并逐项有来源消解。needed 保持独立的通知判断，真实未答业务问题不会因去重而消失，可选提醒无问题时也不撤回有效复核。新增 clarify/wait 两条正向接续、无效消解拒绝、真实问题去重保留、无问题可选提醒抑制五项回归，正向在旧实现失败；最终 702 项本地测试、构建、四项安装 Electron SDK 契约 PASS。

## 第八次发布

问题依据修正 dbda0216f9b8c3f5f9515fd4d71f80720652c2ff 经 [MR !22](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/22) 合入 develop 的 5cd2839a5fbc870c82392c025a53453bcec3df46。选定合并版的 702 项本地测试、构建及四项安装 Electron SDK 全部 PASS，CodeGraph 本地 bootstrap 完成且文档完整性通过。

15:16 完成正常停机、完整备份及状态字节/profile/patch/旧链接和构建核验后加载 5cd2839a5fbc。退出期间观察到宿主再次启动，重新核对当前进程和界面后正常退出，确认真正停止才取停机基线和切换，没有按名称强制结束桌面进程。45 项文件、原 6 项目、177 事项、5066 消息、43 执行、36 回复及 1338 份原会话日志前缀保留通过，真实宿主资源/指令一致、profile 唯一组件、HikBot 在线。原业务 MR !3 保持 done / merged / passed，原合并提交和全部验收检查不变；私有证据为 .runtime/environment-operations/controller-history-recovery-v8-20261111/。

前版真实取证期间新增 875b67a6 引起仓库观察变化，旧回合撤回后已自行读取该提交；15:02 模型返回空响应（0 text blocks、0 字符），被记录为 Unexpected end of JSON input，按 format 退避而非冻结。新进程自动以原事项入口继续复核，累计尝试和五条读取选择器保留，正文重新获取；最终保存结果在下方记录。

## 有效复核还被附带答复超时撤回

!22 在 15:23:51 的真实候选已经逐项消解两条旧问题，区分代码与实际部署，保持等待现场版本和复测回执；15:26:51 附带进展答复的独立复核达到 180 秒超时，整轮仍被撤回，累计 attempts=2。!20 只处理了低评分等正常负向结果，尚未覆盖复核服务技术故障。

以 ReplyVerificationFailure 仅封装独立答复复核阶段的超时、连接异常及无效协议，原来源检查和父级取消继续原规则。事项复核记录未生成/未发送原因后独立提交有效结果，范围变化、取消和所有原事务校验保持；仅答复消息入口的原重试语义保持。新增超时/连接/无效协议接续、取消/变化拒绝、旧退避单次唤醒六项回归，三个正向及旧退避在旧实现失败。最终 708 项本地测试、构建、四项安装 Electron SDK 全部 PASS。

## 已清空问题的错误结论（2026-11-11）

!23 合并版本 dbf9ce137d4c 于 15:45 重载。15:51 原卡完成复核并消解两条问题，主控却把 10 月 28 日检出报告当作当前代码依据，认定 2693 看板属于其他工具，且从原事项排除了这部分。旧独立核对只在有问题或提醒时运行。当前保存的错误结论时间为 1794383497822；旧协议只能消解未回答问题，无法带来源更正这条结论。

只读核对 7c01aa6e 的 projects/rcs-task-monitor/src/replay_analyzer/replay_server.py，第 213、725 行接受浮点间隔 0.5，第 391、478、578 行展示 SOP 重试。c439a0db 的旧路径也有浮点间隔。两处证据能否定“只支持整数秒、全仓库无 SOP”的概括。截图实例归属、实际部署和业务验收仍需现场版本或原始回执。

新回归覆盖空问题无提醒时的错误结论、同源更正及历史保留、过期更正、未读来源、缺少独立复核能力。先复现再修改，712 项本地测试、构建及四项安装 SDK 契约通过。实际工作台运行以发布后记录为准。

## !25 真实重载与原事项

!25 的源提交 ad0f9d488166、develop 合并提交 de806df77921 包含并发合入的 !24 引用消息功能。两者合并后，源分支和独立发布目录各通过 718 项测试、构建及四项安装 SDK 契约。16:31 正常退出 DSH，完成全量停机备份、原目录核对、切换安装和启动。45 份制品与真实资源匹配。工作台内显示该版本的插件已启用，共 1 个组件运行。重载前后原卡、业务 MR !3、原会话数据与回执保持，详见[本机记录](../environments/local-dsh.md)。

重载后，原卡已有可调度事件，原事件 ID、业务版本与尝试次数保持。队列有 96 张卡片，使用工作台的优先复核入口调整了该卡的排队顺序。此时 attempts 为 0、未冻结，未修改原问题、历史结论或复核结果。

## 最终验证入口

| 实际命令 / 核对 | 结果与边界 |
|---|---|
| `npm test` | 前版实现及发布版各 702/702 PASS；附带复核故障修正后 708/708 PASS；完整结论修正后 712/712 PASS，无跳过；含真实调用路径的正向恢复和失效拒绝回归 |
| `npm run build` | 类型检查与宿主、客户端、Work 构建 PASS |
| `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-controller-contract.mjs` | 安装 SDK 主控契约 PASS；模型响应为合成数据，不能替代真实语义验收 |
| 同上 Electron 依次运行 `tests/dsh-channel-contract.mjs`、`tests/dsh-image-contract.mjs`、`tests/dsh-plugin-contract.mjs` | 通道、图片、插件契约 PASS；图片测试的模型流模拟；未由测试向真实联系人发信 |
| `node scripts/codegraph/bootstrap.mjs` | 本地代码索引和文档图 PASS，无本地文档缺口 |
| 私有发布目录的 `live.py`、`verify.py after`、`profile.mjs` | 真实宿主、资源、原指令、原数据/会话前缀、唯一插件和通道在线 PASS |

全部代码检查、回归及 SDK 验证在本地完成，没有创建远端 Actions 工作流。原始输出及状态备份仅在 Git 忽略的 `.runtime/`，不将凭据、原业务消息或模型请求全文纳入文档图。

## 修改文件

- 主控重试及生命周期：src/controller-retries.ts、src/controller-lifecycle.ts、src/controller-followup.ts、src/controller-attention.ts、src/controller.ts、src/message-context.ts、src/automatic-reply.ts、src/types.ts。
- 取证正文及引用：src/controller-retrieval.ts、src/controller-schema.ts、src/project-context.ts、src/project-activity.ts、src/project-evidence.ts、src/dsh.ts。
- 回归：tests/controller.test.ts、tests/context-focus.test.ts、tests/project-evidence.test.ts。
- 指令和契约：agent/controller.md、agent/controller-lifecycle.md、docs/controller-lifecycle.md、docs/controller-message-turn.md、docs/environments/local-dsh.md。
- 本验收文档、codegraph/knowledge/current/controller-context.md、codegraph/knowledge/history/20261111-controller-history-recovery.md、codegraph/knowledge/sources/project-source-map.md 与生成的 codegraph/snapshots/documents.jsonl。

16:55，!25 的主控及独立复核验证了新反馈涉及的载具字段；双方均沿用了旧看板归属，保存的当前结论时间仍为 1794383497822。归档显示本轮读取 c439a0db 的提交差异，未读该提交的控制台文件窗口。独立审核通过本身不能证明纠正了旧结论。补齐对争议结论指定固定提交窗口并强制回应的入口；使用当前项目、当前问题时间、原文件隐私过滤与版本校验。新回归核对无来源/过期拒绝、自动重读、旧结论留痕及校验后才解除争议。

17:21，通过工作台原结论复核入口登记了固定提交、路径和检索文本，在当轮自动重读 273–352 行。页面有 SOP 解绑重试统计，等待间隔默认 0.5 秒、可按 0.1 调整。图片 2693 发送于 11 月 5 日，固定提交登记于 11 月 9 日。源码可用于核对页面功能，截图实例的版本、环境、实发速率与运行结果仍需该实例的证据。只读分支查询另行核实远端 develop 包含此提交，本机业务检出仍为 87d1cfaa。

17:46 的候选因两条已读消息补全类型而撤回。17:50 原事件自动重试；18:05 独立复核拒绝将相似界面直接认定为相同的部署实例，随后一次输出把执行记录 ID 混入项目记录字段，18:10 被引用校验拒绝。上述候选均未写入原卡。重试沿用原事件和已登记的固定源码，无需用户重复提交问题。

针对第二轮回退，修正 execution 中已正确引用的同项目、同事项完成回执在 projectEvidenceIds 重复出现时的处理。覆盖缺少执行引用、失败执行、其他事项、未知 ID 拒绝；长记录自动读取后重启重读；旧版可恢复阻塞与正在退避的区别。独立复核的候选视图采用将要保存的摘要和下一步，旧判断仍在原卡快照及追溯历史中可见。

本地 `npm test` 729/729 通过，无跳过。类型检查、插件构建、四项安装 SDK 契约和严格知识图校验通过。真实支援卡在 18:13 仍为 1 张活动卡和 3 张可追溯的归并来源。
