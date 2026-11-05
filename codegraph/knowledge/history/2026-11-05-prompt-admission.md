---
status: historical
updated: 2026-11-05
---
# prompt rejected 与虚假运行状态

已安装 SDK 的图片接收边界复现：公开 prompt 要求 Base64 上传，内部附件引用缺少 data 导致 TypeError，宿主包装为 prompt rejected。修复 wire 格式和接收生命周期：queued → running，拒绝/取消 → 持久 failed，避免抢写完成结果。285 项本地测试、4 组安装 SDK 契约及构建通过；并行改动保留于主工作区。详见[验证记录](../../../docs/verification/2026-11-05-prompt-admission.md)，部署结论以该记录最终结果为准。

修复 MR !3 合入 develop（db9a0d1）；与并行提交 7f0decc 组合后 302/302 测试通过，选择 d2bcf563 更新本地 DSH。原异常 Run/Todo 均为 failed，实际页面确认本轮未执行；4 项目、142 待办、7 运行、570 个会话文件及并行关闭的 2 项均保留。
