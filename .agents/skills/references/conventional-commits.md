# Conventional Commits 规范

## 格式

```
<type>(<scope>): <description>

[optional body]

[optional footer(s)]
```

- **type**：必填，变更类型
- **scope**：可选，影响范围（模块、组件）
- **description**：必填，简短描述，祈使语气

## Type 说明

| Type | 说明 |
|------|------|
| `feat` | 新功能 |
| `fix` | Bug 修复 |
| `docs` | 仅文档（README、CHANGELOG 等） |
| `style` | 格式、空格、分号等，不改变逻辑 |
| `refactor` | 重构，既非修复也非新功能 |
| `perf` | 性能相关改动 |
| `test` | 测试、用例 |
| `build` | 构建、依赖、工具链 |
| `ci` | CI 配置 |
| `chore` | 其他杂项 |

## Scope 建议

根据项目结构选择，如：`auth`、`api`、`ui`、`db`、`config`。

## 示例

```
feat(auth): 添加 JWT 登录验证
fix(api): 修正分页 offset 越界
docs: 更新 API 使用说明
refactor(ui): 抽取公共表格组件
```

## Body 与 Footer

- **body**：补充说明，空行分隔
- **footer**：如 `BREAKING CHANGE:`、`Closes #123`

Breaking change 示例：
```
feat(api)!: 移除 v1 接口

BREAKING CHANGE: /api/v1 已下线，请使用 /api/v2
```
