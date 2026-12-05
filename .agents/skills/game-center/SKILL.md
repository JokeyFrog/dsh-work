---
name: game-center
description: Manage dsh-work Game Center 8-stage lifecycle, workspace adoption, and WeChat Mini Game sync. Use when starting a new game project, creating or registering a game, adopting an unbound workspace game into Studio, advancing lifecycle stages, recording QA/compliance readiness, or syncing WeChat Mini Game status.
---

Maintain the **lifecycle** ledger in Game Center with automatic **workspace adoption** and **truth-source** boundaries.

## Steps

1. **Use native `amr_game_workbench` MCP tools in both DSH & Codex sessions**:
   - Workspace conversations in DSH Work automatically mount `amr_game_workbench` (`game_studio_*` + `game_center_*`), which resolves games across all opened DSH workspaces and bound Work projects while blocking game creation inside the `dsh-work` plugin repo.
   - Call `game_center_list(scan=true)` to inspect discovered games, `workspacePath`, lifecycle stage, quality grade, and WeChat sync state.
   - When a game resides in an opened DSH workspace that is not yet bound as a Work project (`projectId` absent), UI actions (`game-center/ensure-project`) auto-bind that workspace into Work so Studio, Todos, and Game Center share one project identity.

2. **Register & auto-advance across the 8-stage lifecycle**:
   - Stages: `ideation` (立项调研) → `design` (原型设计) → `developing` (开发制作) → `testing` (测试验收) → `review` (合规提审) → `released` (发布上线) → `iterating` (运营迭代) → `archived` (下架归档).
   - Executing `game_studio_create`, `save_design`, `build`, `playtest`, `audit`, `export_wechat`, `preview_wechat`, `upload_wechat`, `restore_version`, or `publish` automatically appends timeline milestones and advances `auto` stages.

3. **Record QA, compliance & WeChat sync facts**:
   - Update iOS/Android real-device checks, cold-start/capsule clearance (`qa`), and ICP filing, privacy guide, age rating, copyright, monetization, and anti-addiction readiness (`compliance`) via `game_center_update`.
   - Run `game_center_sync_wechat` for real-time status or configure scheduled sync intervals. Store `AppSecret`, `authorizer_access_token`, and gateway tokens exclusively in DSH native credentials (`amr-test-work.wechat-minigame.v1`).
   - Preserve exact source labels (`studio`, `wechat-cli`, `wechat-api`, `custom-endpoint`, `agent`, `user`); when plain `client_credential` receives WeChat `48001`, report `unauthorized` accurately while keeping analytics and local package facts.

## Completion criterion

Every game creation, design confirmation, build, playtest, WeChat preview/upload, or QA update is reflected in Game Center with accurate stage, quality score, and truth-source attribution.

## Reference

- [`game-studio`](../game-studio/SKILL.md) — Diagnostic co-design, vertical-slice building, and inline WeChat preview QR workflow.
- [Game Center contract](../../../docs/game-center.md) — Schema, HTTP routes (`ensure-project`, `scan`, `sync`), and WeChat API boundaries.
