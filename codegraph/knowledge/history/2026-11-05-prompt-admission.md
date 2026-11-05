---
status: historical
updated: 2026-11-05
---
# prompt rejected 与虚假运行状态

已安装 SDK 的图片接收边界复现：公开 prompt 要求 Base64 上传，内部附件引用缺少 data 导致 TypeError，宿主包装为 prompt rejected。修复 wire 格式和接收生命周期：queued → running，拒绝/取消 → 持久 failed，避免抢写完成结果。285 项本地测试、4 组安装 SDK 契约及构建通过；并行改动保留于主工作区。详见[验证记录](../../../docs/verification/2026-11-05-prompt-admission.md)，部署结论以该记录最终结果为准。
