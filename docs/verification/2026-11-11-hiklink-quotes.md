# 2026-11-11 HikLink 引用消息验收

- 实际 IM 只读回放：文件传输助手第 485 条正文“测试”引用第 484 条 PNG，消息保留 21,979 字节的图片元数据，与已下载原图一致。未向联系人或机器人发消息。
- `pnpm build` 通过。 `pnpm test` 通过 714 项。覆盖历史扁平数据、非相邻原事项、同会话干扰项、撤回和跨会话引用、绑定账号原图下载、原生与整理两个输入、引用合入提醒。
- `tests/work_surface_browser.py --message-polish-only` 检查 1920、1280、900、620、390 像素宽度下的原文展开、图片预览与关闭、加载失败后重试、引用位置、明暗主题和横向边界。截图保存在本机忽略目录。`--reply-suggestions-only` 的 8 组回归通过。
- 通过真实 CLI 对回环 HTTP 服务核对原生发送的 chatNo、seqId、msgType=quote_message 与文字正文。`tests/work_surface_browser.py --composer-only` 通过群聊引用历史文字、取消与替换、文件传输助手引用图片、发送后历史回读及原有附件队列回归。工作台层覆盖原消息已撤回、跨会话目标、同一请求重复提交、重启后结果不明。未向真实会话实发。
- 已安装 Electron 下分别执行 `tests/dsh-controller-contract.mjs` 和 `tests/dsh-channel-contract.mjs`，两项隔离 SDK 验证通过。
- 配套平台分支 codex/hikbot-quoted-messages 的协议、网关与持久中继共 47 项本地测试通过，包括从推送帧到本地轮询的两种引用形式。文件传输助手验证是真实 IM，只读回放以外的主控判断和机器人输入使用合成模型或协议样例。
- 工作台和平台均未部署。线上客户端的回调形态及真实模型语义效果仍待联调。
