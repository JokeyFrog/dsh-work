---
name: game-center
description: Manage dsh-work Game Center lifecycle records and WeChat Mini Game sync. Use when creating or registering a game, advancing lifecycle stages (ideation, design, developing, testing, review, released, iterating, archived), recording QA/compliance readiness, configuring WeChat AppID/AppSecret, or syncing live/scheduled WeChat Mini Game status.
---

Maintain the **lifecycle** ledger in Game Center with strict **truth-source** boundaries and live/scheduled WeChat **sync**.

## Steps

1. **Register on creation**: Ensure every new game created via `game_studio_create`, `game-studio/create`, or native WeChat setup exists in Game Center (`game_center_list` / `game_center_register`).
2. **Track the 8-stage lifecycle**: `ideation` (立项调研) → `design` (原型设计) → `developing` (开发制作) → `testing` (测试验收) → `review` (合规提审) → `released` (发布上线) → `iterating` (运营迭代) → `archived` (下架归档). Advance stages from verified build, playtest, WeChat export/upload, QA/compliance, or WeChat API evidence, or apply explicit user stage updates via `game_center_update`.
3. **Record QA and compliance gates**: Track iOS/Android real-device checks, cold-start/capsule clearance (`qa`), and ICP filing, privacy guide, age rating, copyright, monetization, and anti-addiction readiness (`compliance`) before submission.
4. **Sync WeChat Mini Game status**: Run `game_center_sync_wechat` for real-time status or configure scheduled sync intervals. Store `AppSecret`, `authorizer_access_token`, and gateway tokens exclusively in DSH native credentials (`amr-test-work.wechat-minigame.v1`), keeping secrets out of `state.json`, `game.json`, and logs.
5. **Preserve truth-source boundaries**: Record the exact source (`studio`, `wechat-cli`, `wechat-api`, `custom-endpoint`, `manual`) on every status field. When WeChat `wxa/getversioninfo`, `wxa/get_latest_auditstatus`, or `wxa/get_qrcode` returns `48001` (unauthorized for plain `client_credential`), report the capability boundary and retain analytics and local facts.

## Reference

Read [Game Center contract](../../../docs/game-center.md) for the full schema, WeChat API endpoints, HTTP routes, and UI layout rules.
