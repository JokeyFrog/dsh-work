# 基础设施详细参考（EI Robot 项目实例）

> **定位说明**：本文件是 SKILL.md Step 2"方案生成"阶段的产物示例。
> 每个项目执行 `dev-environment-bootstrap` Skill 时，Agent 应把侦察结果写入
> `docs/environment-setup/搭建方案-<YYYYMMDD>.md`，而不是修改本文件。
> 本文件仅作为"EI Robot 项目的历史参考"，供其他层参考对比。

## Monorepo 结构

```
app-code/
├── packages/                  # 共享包
│   ├── ei-robot-types/        # @ei-robot/robot-types
│   ├── ei-robot-sdk/          # @ei-robot/sdk
│   ├── ei-robot-l2-sdk/       # @ei-robot/l2-sdk
│   ├── ei-api-types/          # API 类型
│   └── shared/                # @ei-robot/shared
├── platforms/
│   ├── business-app/          # L2 主应用
│   │   ├── backend/           # NestJS 10 + Prisma + Neo4j + MinIO
│   │   └── frontend/          # React 19 + Vite 6 + Vitest + Playwright
│   ├── cloud-ops/             # L3 云端运营
│   │   ├── backend/           # NestJS + Prisma
│   │   ├── frontend/          # React + Vite
│   │   └── docker/            # L3 Docker Compose
│   └── inspection-ui/         # 巡检 UI（React + Vite + Nginx）
├── apps/                      # 应用（l2-app-backend/frontend）
├── docker/                    # L2 Docker Compose
├── scripts/                   # 构建与 CI 脚本
├── .devcontainer/             # L2 Dev Container
├── .github/workflows/         # CI/CD workflows
└── docs/                      # 文档
```

## pnpm Workspace 配置

```yaml
# pnpm-workspace.yaml
packages:
  - "packages/*"
  - "platforms/*/backend"
  - "platforms/*/frontend"
  - "apps/*"
```

- `packageManager`: pnpm@9.15.4
- `engines`: Node >=20 <21

## Docker Compose 服务拓扑

### L2 (`docker/docker-compose.yml`)

```
ei-robot-network (bridge)
├── ei-robot-postgres   :5432  → postgres_data (volume)
├── ei-robot-minio      :9000/:9001 → minio_data (volume)
└── ei-robot-neo4j      :7474/:7687 → neo4j_data/logs/import/plugins (volumes)
```

环境变量覆盖端口绑定地址（默认 127.0.0.1）：
- `POSTGRES_BIND_ADDRESS`
- `MINIO_API_BIND_ADDRESS` / `MINIO_CONSOLE_BIND_ADDRESS`
- `NEO4J_HTTP_BIND_ADDRESS` / `NEO4J_BOLT_BIND_ADDRESS`
- `NEO4J_HEAP_MAX`（默认 1G）/ `NEO4J_PAGECACHE`（默认 512m）

### L3 (`platforms/cloud-ops/docker/docker-compose.dev.yml`)

```
cloud-ops-network
├── PostgreSQL + TimescaleDB  :5433
├── Redis                     :6379
├── EMQX 5                    :1883/:8083/:18083
└── MinIO                     :9010/:9011
```

## Makefile 命令速查

| 命令 | 作用 | 执行位置 |
|------|------|----------|
| `make cloud-up` | 启动 L2 服务 + 健康检查 | 宿主机 |
| `make cloud-up-devcontainer` | 启动 L2 + 输出容器内网配置 | 宿主机 |
| `make cloud-down` | 停止 L2 服务 | 宿主机 |
| `make cloud-verify` | L2 健康检查 | 宿主机 |
| `make cloud-ps` | 查看服务状态 | 宿主机 |
| `make cloud-logs` | 查看服务日志 | 宿主机 |
| `make db-migrate` | L2 Prisma 迁移 | Dev Container 或宿主机 |
| `make env-bootstrap` | 初始化 .env.local | 任意 |
| `make dev` | L2 前后端同时启动 | 宿主机 |
| `make backend-dev` | L2 后端 | Dev Container 或宿主机 |
| `make frontend-dev` | L2 前端 | Dev Container 或宿主机 |
| `make build` | 构建 backend + frontend | 任意 |
| `make lint` | 全量 lint | 任意 |
| `make lint-incremental` | 增量 lint | 任意 |
| `make test` | 单测 | 任意 |
| `make test-coverage` | 覆盖率 | 任意 |
| `make test-e2e` | E2E | 任意 |
| `make quality-report` | 生成质量报告 | 任意 |
| `make l3-cloud-up` | 启动 L3 服务 | 宿主机 |
| `make l3-cloud-down` | 停止 L3 服务 | 宿主机 |
| `make l3-cloud-verify` | L3 健康检查 | 宿主机 |
| `make l3-verify-e2e` | L3 端到端验证 | Dev Container |
| `make l3-dev` | L3 前后端同时启动 | 宿主机 |

## Dev Container 网络模型

```
┌──────────────────────────────────────────────────┐
│ 宿主机 (Mac/Ubuntu)                              │
│  ┌─────────────────────────────────────────┐     │
│  │ Docker Engine (Colima / Docker Desktop)  │     │
│  │  ┌───────────────┐  ┌───────────────┐   │     │
│  │  │ Dev Container  │  │ ei-robot-     │   │     │
│  │  │ (Node.js)      │──│ postgres/minio│   │     │
│  │  │                │  │ /neo4j        │   │     │
│  │  │ 容器名互访     │  │               │   │     │
│  │  │ ei-robot-*     │  └───────────────┘   │     │
│  │  │                │                      │     │
│  │  │ 访问宿主机     │                      │     │
│  │  │ host.docker.   │                      │     │
│  │  │ internal       │                      │     │
│  │  └───────────────┘                       │     │
│  └─────────────────────────────────────────┘     │
│                                                    │
│  端口转发：3000,3001,3002,5432,7474,7687,9000,9001 │
└──────────────────────────────────────────────────┘
```

### 环境变量选择

| 场景 | DATABASE_URL host | NEO4J_HOST | MINIO_ENDPOINT |
|------|-------------------|------------|----------------|
| 宿主机直连 | `localhost` | `localhost` | `localhost` |
| Dev Container 内网 | `ei-robot-postgres` | `ei-robot-neo4j` | `ei-robot-minio` |
| Dev Container → 宿主机 | `host.docker.internal` | `host.docker.internal` | `host.docker.internal` |
