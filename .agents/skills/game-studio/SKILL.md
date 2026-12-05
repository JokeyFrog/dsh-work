---
name: game-studio
description: Design, build, playtest, and polish shelf-ready 2D/3D WeChat Mini Games and HTML5 games with studio-engine. Use when creating a mini-game, decomposing a reference link/screenshot, diagnosing game feel, difficulty, or frame stability, writing game.js, generating art assets, or delivering a WeChat preview QR.
---

Ship **shelf-ready** mini-games through **diagnostic co-design**, **vertical-slice** delivery, and **screenshot-verified** polish.

## Steps

1. **Locate the game workspace via `amr_game_workbench`**:
   - Call `game_center_list` or `game_studio_list` first when mounted via MCP (or `node studio-engine/cli.mjs list` in standalone CLI).
   - Keep game directories inside dedicated game workspaces (such as `G:\weixin-game\<game>`), separate from the `dsh-work` workbench plugin repository.
   - **Completion criterion**: Target game directory is resolved inside an opened DSH game workspace and reflected in Game Center.

2. **Load matching craft rubrics, diagnose intent & confirm the Design Brief BEFORE coding**:
   - **Load craft reference by branch**:
     - Read [`CRAFT-RUBRIC.md`](CRAFT-RUBRIC.md) on every run (universal frame stability, uninterrupted control, WeChat audio/capsule budget, plus simulation/ASMR, 3D anatomy, and spatial puzzle branches).
     - Also read [`GAME-FEEL.md`](GAME-FEEL.md) when the game involves **action, roguelite, platformer, arcade, combat, or combo/score escalation**.
   - **Reference & playtest diagnosis**:
     - On a new game or reference URL/screenshot: inspect via browser tools or `view_image` to extract its 30-second hook, control ergonomics, material contrast, and climax payoff.
     - On subjective player feedback ("too stiff", "floaty jump", "weak hit feel", "random tapping wins", "stutters on first cast", "harsh SFX"): measure the root cause in code/simulation first, map it to concrete levers in the loaded rubric(s), propose a sharp refactor (at most 2 concrete options with a clear recommendation when a genuine design tradeoff exists), and refactor cleanly once approved.
   - Present a concise 5-part **《游戏立项设计确认单》** and **wait for user confirmation** unless `.studio/design.json` already has `confirmed: true` or the user explicitly authorizes immediate execution:
     1. **核心循环与节奏 (`coreLoop`)** — 30-second hook and progression cadence (`wave cadence` + 3-choice build draft, multi-stage craft, or `< 3%` anti-mashing spatial rule).
     2. **操控手感 (`touchControls`)** — Genre-matched input feel (`coyote time` / `input buffering` / variable jump / turnaround traction, or role-separated `pointerId` + bottom-up grip).
     3. **轮廓光影与材质 (`artStyle`)** — Readable silhouette, warm grounded lighting, material contrast (opaque sculpted 3D + partitioned roughness), and diegetic cues.
     4. **打击反馈与声效层次 (`juiceAndAudio`)** — Graded `hitstop` + multi-channel impact + layered/ascending-pitch SFX with BGM ducking, or `pointerup` 360° showcase + comfort ASMR mix.
     5. **流转体验、暗箱平衡与切片路线 (`sessionAndGoal`)** — Uninterrupted control, player-favoring assist (`asymmetric hitboxes`, `last-hit grit`, `DDA` where applicable), frame-stability budget, WeChat capsule clearance, dev-unlock, and **2–4 Vertical Slices**.
   - Persist the approved brief via `game_studio_save_design(confirmed=true)` (or `cli.mjs design --confirmed`).
   - **Completion criterion**: `.studio/design.json` is saved with `confirmed: true` and an explicit 2–4 vertical-slice sequence.

3. **Build one Vertical Slice per pass with bounded file writes**:
   - Keep initial file creation `<= 250` lines (module skeleton + scene/state router), then layer each sub-game, anatomy rig, combat system, or puzzle rule via incremental `apply_patch` edits so single tool calls stay fast and immune to upstream 180s stream-idle timeouts.
   - Apply every matching rule from the loaded rubric(s), expose deterministic `window.__gameState()` and `window.__autoplay(state)` for the active slice, run `game_studio_build` + `game_studio_playtest(platform="wechat")`, and inspect `title.jpg`, `mid.jpg`, and `end.jpg` via `view_image`.
   - **Byte-budget discipline**: Keep custom Playwright audit screenshots at `deviceScaleFactor <= 1.25` JPEG `quality <= 70`, and cap `view_image` calls at `<= 12` per turn so multi-round visual turns stay well below `HTTP 413` payload limits.
   - **Completion criterion**: Active slice satisfies every matching rubric rule with `0` runtime/network errors, `45–60 FPS`, zero WeChat capsule/HUD overlaps, and verified `title/mid/end` screenshots before advancing to the next slice.

4. **Polish to shelf grade & deliver inline WeChat QR**:
   - Complete **at least 2 substantive build + playtest versions** (`versionsCount >= 2`) until `game_studio_audit` / `report.quality` reaches `readyForShelf: true` (`score >= 78`, `blockers` empty).
   - **Phone delivery**:
     - **Instant personal scan**: Call `game_studio_preview_wechat` with the formal `appid` — it builds, exports `wx-minigame/`, generates `.studio/preview-qr.png` (~25 min validity), and renders the QR image inline in DSH chat (if using CLI fallback, call `view_image` on `.studio/preview-qr.png` so the QR appears directly in chat).
     - **Multi-person sharing**: Call `game_studio_upload_wechat` with semantic `version` + player-facing Chinese `desc`, then remind the user to select it as the Experience Version in `mp.weixin.qq.com`.
   - **Completion criterion**: `readyForShelf: true` (or slice milestone verified), Game Center stage/timeline updated, and inline QR displayed whenever phone testing is requested.

## Reference

- [`CRAFT-RUBRIC.md`](CRAFT-RUBRIC.md) — Universal frame stability (title warmup, zero-alloc pooling/instancing, fixed-timestep interpolation, 3-tier adaptive quality), uninterrupted control, WeChat audio/capsule budget, plus simulation/ASMR, 3D anatomy, and spatial puzzle bars.
- [`GAME-FEEL.md`](GAME-FEEL.md) — Action, roguelite, platformer, and arcade craft: graded hitstop & layered impact audio, coyote time / input buffering / variable jump, escalation cadence & 3-choice builds, player-favoring hidden assist, and diegetic tension cues.
- [`game-center`](../game-center/SKILL.md) — 8-stage lifecycle tracking and WeChat status sync.
