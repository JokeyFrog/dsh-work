# Mini-Game Craft & Shelf-Readiness Rubric

Apply Sections 1–2 on every 2D/3D vertical slice, and apply matching genre sections (3–5) when writing or refactoring `game.js`, `style.css`, or asset slots. When the game involves action, roguelite, platformer, arcade, or combat escalation, also apply [`GAME-FEEL.md`](GAME-FEEL.md).

## 1. Frame Stability & WeChat Runtime Budget (All 2D/3D)

- **Title-screen incremental warmup (标题页分帧预热)**: Drain a warm-up queue across title-screen `requestAnimationFrame` ticks (`1` heavy task per frame)—pre-compile Three.js shaders (`renderer.compile`), pre-render 2D offscreen sprite/glyph atlases, build/decode WebAudio buffers, and pre-mount character/weapon variants off-camera so first gameplay actions run stutter-free.
- **Zero-alloc object pooling & instancing (对象池 + 实例化 + 硬上限)**: Pre-allocate fixed-capacity pools (`swap-and-pop` or ring index, zero per-frame object/array allocations inside `update()`) for projectiles, debris particles, and floating numbers, and batch repeated 3D meshes via `InstancedMesh` with explicit active caps (e.g., projectiles `<= 256`, particles `<= 300`, floating text `<= 48`).
- **Fixed-timestep simulation + render interpolation (固定步长模拟 + 渲染插值)**: Step logic and physics at fixed `FIXED_DT = 1 / 60` (`accumulator` clamped `<= 0.05 s`) and render interpolated transforms (`lerp(prev, curr, accumulator / FIXED_DT)`) so 60/90/120 Hz displays stay smooth at identical gameplay speed; call `wx.setPreferredFramesPerSecond?.(60)` on WeChat to bound mobile thermals.
- **3-tier adaptive quality with hysteresis (三档自动画质降级)**: Sample rolling frame time over `1.5–2.0 s` windows with a `>= 3 s` cooldown between tier shifts, stepping High → Medium → Low across DPR (`1.5 -> 1.25 -> 1.0`), shadows/post-FX, and particle spawn multipliers to hold `45–60 FPS`.
- **Dirty-flag HUD, single renderer & `< 4 MiB` capsule budget**: Upload 2D HUD `CanvasTexture` (`dpr <= 1.5`) only on state change (`<= 15 Hz`), throttle dynamic mask uploads to `<= 20 Hz`, toggle inactive hub stations `visible = false`, keep **1** `WebGLRenderer`, and keep top-right `0 .. capsule.bottom + 8` clear per `window.__wxSafeArea`.

## 2. Uninterrupted Flow, Compact HUD & Real-Device Audio (All Games)

- **Uninterrupted control (不抢操控原则)**: Keep player movement and actions live during pickups, passive level-ups, and stage milestones by surfacing feedback as in-place VFX and a compact corner banner.
- **Compact diegetic HUD (`<= 3` controls)**: Keep in-play HUD under `20%` of the viewport (back-to-hub, mute, and compact tool/skill slot) with purely in-world player-facing copy so the playfield commands `60%+` of visual focus.
- **WeChat real-device audio bus**: Rely on `weapp-adapter.js` (`obeyMuteSwitch: false`, chainable `AudioNode.connect`, compressor/panner fallbacks, touch/show `resume`), route BGM and SFX through shared master `GainNode` / `BiquadFilterNode` buses scheduled via `AudioParam` ramps (click-free), and ramp continuous loop gains to `0` immediately on pause, showcase, result, or hide.

## 3. First-Person Craft Touch, Tool Agency & 360° Showcase (Simulation / ASMR)

- **Role-separated multi-touch (`pointerId`) & bottom-up grip**: Track action pointers (`sprayPointerId`, `cutPointerId`) separately from 360° subject rotation (`rotatePointerId`), and orient handheld tools (nozzle, scraper, clipper, hoof knife, brush) with handles toward the bottom thumb edge and working heads angled slightly upward above the contact point so contact feedback stays visible.
- **Voluntary tool agency & craftsmanship scoring**: Display all available physical tools so the player inspects material state and switches voluntarily (including early switching or revisiting prior tools); score each stage's coverage, stroke smoothness, and sequence mastery into a detailed craftsmanship breakdown at settlement.
- **Comfort ASMR mix**: Shape continuous spray/scrub/clipper loops with pink/brown noise + low-pass filters (`<= 1.8 kHz`) and soft attack/release envelopes peaked `-12 to -16 dB` below melodic BGM.
- **True-clean threshold, `pointerup` 360° showcase & preview unlock**: Require `>= 98.5%` visual coverage (auto-snapping only the final `< 1.5%` speck), wait for `pointerup` at 100%, then enter an interactive **360° swipe-to-inspect showcase** with clean sparkle + reward chime advancing on tap; unlock all hub stations by default in local HTML preview and WeChat test builds.

## 4. Organic 3D Silhouettes & Opaque Skin Depth (3D Characters / Subjects)

- **Continuous sculpted anatomy**: Construct animals and characters as unified organic forms with continuous lofted spine-neck-head profiles, recessed lidded eyes, folded ears, and articulated joints/cloven hooves/pasterns.
- **Opaque flesh & partitioned roughness**: Keep character skin, hide, and body meshes strictly opaque (`opacity: 1, transparent: false, depthWrite: true`) so internal geometry stays occluded. Pair procedural micro-normal maps with per-region roughness masks (`roughness >= 0.85` matte caked mud/keratin vs `roughness 0.34–0.50` clean skin sheen), and offset ground decals/puddles with `polygonOffset` to prevent z-fighting.

## 5. Combinatorial & Spatial Puzzle Rigor (Word / Tile / Logic)

- **Anti-mashing (`< 3%` random-tap hit rate)**: Validate candidate rules with a random-tap Monte Carlo check (`< 3%` random 2–4 tap hit rate) and require meaningful minimum complexity (`>= 3` strokes or explicit component combinations).
- **Anti-premature hijack**: When a partial selection forms a small valid unit while extendable into a larger uncollected target, require a crisp commit tap (seal/confirm) or defer auto-collect until only maximal targets match.
- **Strict spatial topology & progressive hints**: Enforce relative 2D/3D spatial orientation (top/bottom, left/right, enclosure, stroke neighborhood) so displaced parts (`一` above `日`) remain distinct from inverted structures (`旦`); scale complexity smoothly by level and limit hints to starting-element or structural clues.
