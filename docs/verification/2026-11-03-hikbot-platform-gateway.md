---
status: evidence
updated: 2026-11-03
---
# HikBot 平台网关与主控会话本地验证

适用：amr-test-work 0.2.0，DSH 0.2.1-rc.5，配套平台迁移 20261103_01。需求和边界见[当前契约](../hikbot-platform-gateway.md)。本报告不是部署或真实消息送达凭据。

## 实现文件

- src/gateway.ts、src/cloud.ts、src/bots.ts：移除本地上游 socket 和 Bot 密钥，改用平台中继、稳定设备身份、进程租约与凭证认证。
- src/workbench.ts、src/controller.ts、src/dsh.ts、src/types.ts：持久处理回执、完整主控会话镜像、执行记录、同步游标与断线待发。
- src/http.ts、web/main.tsx：设置及首次登录可输入 DSH 专用凭证，校验所属账号，失败保留原配置。
- tests/platform-relay.test.ts、tests/controller.test.ts、tests/workspace.test.ts、tests/dsh-channel-contract.mjs、tests/work_surface_browser.py：专项及既有回归。

## 命令与结果

| 本地命令 | 结果 |
|---|---|
| pnpm run typecheck | PASS |
| pnpm run test | 144 passed |
| pnpm run build | PASS，宿主、客户端和页面构建完成 |
| ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-channel-contract.mjs | PASS；使用安装的 DSH Session 类验证追加记录、对话投影、稳定去重、恢复和游标 |
| 平台 backend/.venv/bin/python tests/work_surface_browser.py --platform-relay-only --base-url http://127.0.0.1:4318 | PASS；本地夹具页面，凭证直连、提交后清空、首次登录入口；1920×1080 截图已人工复核 |
| git diff --check | PASS |

测试覆盖：慢业务处理不阻塞续租、轮询恢复、旧代次拒绝、吊销后停止、响应丢失复用发送标识；完整用户/助理对话即使没有待办也同步，长文不截断，离线及重启补发，HikLink 原输入不回流成重复消息。待办/派发/完成主动同步、换绑取消旧队列、Bot 旧密钥清理也有断言。

原始证据在 Git 忽略的 .runtime/hikbot-unified/；页面截图在 .runtime/verification/work-surface/。平台数据库及真实 loopback WebSocket 回归在配套仓库报告中。

## 未执行及语义限制

没有部署远端平台、重启真实 DSH、创建真实 DSH 凭证或向联系人发消息。已构建插件需配套平台部署后再重启使用；旧直连关联必须重新绑定。主控图片只同步附件提示，原图在 DSH 查看。未知上游发送保留待核对，不声称 exactly-once、用户已读或跨网络分区瞬时零重叠。

CodeGraph bootstrap、audit --strict-all 通过（blocking 为空）；已导出文档图。
