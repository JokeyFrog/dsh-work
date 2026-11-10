---
status: evidence
updated: 2026-11-10
---
# 最新事项推荐回复合入develop与本机重载

用户明确授权“合入develop分支并重载”。开发分支0fbf836合入远端develop基线f0040ea，使用独立整合工作树，不覆盖主工作区。

## 合入处理

保留develop已有消息/待办复核并行数配置、30分钟取证超时、多个处理会话的实时投影、feedbackOnly与已验证人工推荐路径。新增独立推荐回复并发数和实时处理信息，统一近七天最新来源的展示规则；已验证人工推荐同时绑定最新来源和上下文版本，保留已核实进展推荐及发送去重。移除已删除二次润色模块的旧测试调用，重建文档图。

## 合入后本地检查

- `pnpm build`：PASS。
- `pnpm test`：PASS，533项，0失败。
- 安装的Electron入口分别运行`tests/dsh-controller-contract.mjs`、`tests/dsh-channel-contract.mjs`、`tests/dsh-plugin-contract.mjs`：均PASS，覆盖主控上下文/输出、通道持久化与恢复、插件唯一实例和数据/配置保留；模型为合成验证。
- 合入后的回复浏览器流程、知识严格审计、文档图导出与`git diff --check`：以本次收尾日志为准。

构建、测试、浏览器和审计日志位于主工作区Git忽略的`.runtime/merge-latest-replies-*`。发布计划、组件清单、原产物备份和停机数据备份位于`.runtime/environment-operations/latest-replies-develop-20261110/`。真实重载结果在完成后追加，未向联系人发送验收消息或启动worker。

## 真实重载结果

结论：PASS（合入、部署、重载及真实只读界面/数据验收）。代码合入提交为`5f059bc4667f9ddc6ca468832cba63e6e0824ee7`，已推送develop。独立安装目录为`.runtime/releases/5f059bc`；旧目录`.runtime/releases/f0040ea5f8ac`与原构建、指令、数据和profile备份均保留，未回滚、未清理。

按本机契约正常退出DSH，确认旧进程全部退出后，APFS克隆备份hikwork、sessions与desktop profile，再原子切换安装链接并运行`pnpm run install:dsh`。profile除本项目链接地址外保持一致，`cordis.patch.yml`逐字一致，bundle登记只有一份。新应用/后端PID为56010/56039，旧PID44333/44369已退出。

- 安装和真实HTTP返回的`app.js`、`app.css`、`index.html`逐项匹配新构建摘要，全部46项产物复核通过。
- macOS官方认证程序SHA256与来源文档一致、可执行，实际发布目录的`getVendorBinaryPath()`、`execVendor(['login','--help'])`成功；Windows认证文件也按已知SHA256保留，未在Mac执行它。
- 本机Work页面显示推荐回复并发数3，原消息处理并行数2、待办复核并行数3及任务执行上限3保持；真实助理悬浮卡显示推荐处理/等待数和并发上限；已回复来源不再出现旧草稿下拉。
- 真实API为live、hostAvailable=true，包含现有controllerActivities及新增replyActivity；消息同步idle。已保留6个项目、163个待办、40个执行记录及2份实际投递历史，分页游标未回退，账号与暂停状态一致。
- 原2068个会话文件全部仍在，其中2043个摘要未变化；其余25个有更新，未按逐字不变验收。本次没有删除会话或回滚数据，停机基线消息未丢失。旧未复核草稿退出待回复计数是新规则的结果，不表示已发送或已处理完全部请求。

合入后7项浏览器流程全部通过、页面异常0；533项测试、构建、三个安装SDK契约、知识严格审计（阻断0）、文档图刷新及差异检查均通过。真实原生窗口通过CUA只读检查，未手动向联系人发验收消息、未派发worker、未更改模型/凭据/业务配置。已有自动整理按原配置恢复运行，模型语义质量与持续负载延迟未作为本次通过项。

原始清单与数据保留结果在Git忽略的`.runtime/environment-operations/latest-replies-develop-20261110/{plan,artifact-manifest,pre-stop,acceptance}.json`和该目录停机备份。凭据与原始业务数据没有写入仓库。
