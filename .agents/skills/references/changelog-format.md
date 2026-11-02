# Keep a Changelog 格式

## 基本结构

```markdown
# Changelog

## [Unreleased]

## [1.0.0] - 2025-02-17

## [0.1.0] - 2025-02-01
```

## 变更分类

| 分类 | 说明 |
|------|------|
| **Added** | 新功能 |
| **Changed** | 对现有功能的改动 |
| **Deprecated** | 即将移除的功能 |
| **Removed** | 已移除的功能 |
| **Fixed** | Bug 修复 |
| **Security** | 安全相关 |

## 条目格式

- 每条以 `-` 开头
- 可与 commit message 对应，如：`- feat(auth): 用户登录与 JWT 验证`
- 或更面向用户：`- 新增用户登录与 JWT 验证`

## 版本格式

- `[x.y.z]`：语义化版本（SemVer）
- `- YYYY-MM-DD`：发布日期

## 链接（可选）

在文件末尾维护版本与 tag 的对应：

```markdown
[Unreleased]: https://github.com/xxx/repo/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/xxx/repo/compare/v0.1.0...v1.0.0
```
