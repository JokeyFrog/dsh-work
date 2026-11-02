# 版本发布与 Release Notes

## 发布前检查

1. 确认 CHANGELOG 中 `[Unreleased]` 已整理完毕
2. 决定新版本号（SemVer：主版本.次版本.修订号）
3. 将 `[Unreleased]` 改为 `[x.y.z] - YYYY-MM-DD`
4. 如需，在 CHANGELOG 顶部重新添加空的 `[Unreleased]` 段

## Release Notes 结构

- **概述**：本版本主要变化 1–2 句
- **新增**：新功能列表
- **改进**：改动与优化
- **修复**：Bug 修复
- **Breaking Changes**（如有）：迁移说明

## 模板示例

```markdown
## v1.2.0 - 2025-02-17

### 新增
- 用户登录与 JWT 验证
- 支持按 feature 分批提交

### 改进
- 重构 API 分页逻辑
- 优化表格加载性能

### 修复
- 修正分页参数越界问题

### Breaking Changes
- 移除 /api/v1 接口，请使用 /api/v2
```

## Git 操作

```bash
git tag -a v1.2.0 -m "Release v1.2.0"
git push origin v1.2.0
```
