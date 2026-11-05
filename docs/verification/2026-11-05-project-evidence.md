---
status: evidence
updated: 2026-11-05
---
# 待办可见性与项目证据跟进

两条截图对应原持久事项。调查运行均已结束，Excel 草稿报告同时给出 ready 和未解决问题，ilr_308 报告将礼貌问句放入必须逐字匹配的来源问题列表。主控均已有待复核事件，但页面仅在“全部”显示 failed，原界面也没有继续调查入口。已读来源 6856、6857 明确单深位深位组需为 JSON null。

## 本地验证

- 原版浏览器回归在“待处理”无法定位失败事项；新版通过。运行 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4387 pnpm run test:browser` 和 `.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4387 --lifecycle-review-only`。桌面及移动宽度均可查看事项、复核建议及继续调查入口。
- `pnpm build` 通过，`pnpm test` 共 312 项通过。覆盖远端提交、本机独立版本、部署失败及环境发布记录、来源断连保留旧证据、事件提前唤醒、同一记录去重、恢复原事项以及不确定执行隔离。
- `node --import tsx .runtime/project-evidence/replay.mts` 在隔离状态复用了两条原始回执，Excel 恢复为待补充并接受相关提交证据，ilr 接受原消息 6856。复用真实数据，推进建议由测试给定。
- 实际只读采样取得 Algo-Test-Platform 本机提交 53c74dd、远端默认分支 b93d869 和两条早期本机部署记录。48f95e8 修复 Excel 已删用例重导的轮次名称冲突；b93d869 更新 Helm 镜像标签。此次读取时 GitLab 部署列表为空，两项需求仍需逐项验收。

本机首轮部署 e9da2c8 合入已安装的 6fcd431 界面更新。真实 Work 页在“待处理”展示两个原 ID，项目采样取得远端和部署记录。随后发现真实复核被先前的模型选择事件阻塞：DSH 拒绝持久化未设置思考等级但带有 undefined 属性的对象，已准备的主控会话一直无法轮换。用宿主 JSON 往返校验在本地 worker 入口复现。修正同一会话选择入口，使默认模型选择只携带已定义的字段。既有显式思考等级仍按配置写入。
