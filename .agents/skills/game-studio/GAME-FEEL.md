# Action, Roguelite & Platformer Game-Feel Rubric

Apply every matching section before playtesting when building or diagnosing action, roguelite, platformer, arcade, or combat/juice-heavy games. Pair with [`CRAFT-RUBRIC.md`](CRAFT-RUBRIC.md) §§1–2 for frame stability and uninterrupted flow.

## 1. Graded Hit Feel & Layered Impact Audio (打击感)

- **Graded hitstop (分级顿帧)**: Freeze attacker and struck-target simulation velocity by strike weight—light `~2` frames (`33 ms`), heavy `~6` frames (`100 ms`), finisher `~8` frames paired with a brief camera push-in—while keeping camera micro-shake, hit-flash, debris particles, and input buffering ticking.
- **Multi-channel hit reaction**: Pair strikes with a `1–2` frame white `hit-flash`, directional knockback impulse, damped micro screen-shake, and spark/debris bursts emitted along the impact normal.
- **Layered hit SFX & pre-heavy ducking**: Combine a low-frequency body thud (`60–140 Hz`) with a crisp high-frequency transient (`2.5–6 kHz`); ramp the shared BGM bus down `-6 to -10 dB` for `80–120 ms` a half-beat before heavy impacts so the blow lands with weight.

## 2. Forgiving Controls & Kinesthetic Movement (操控丝滑度)

- **Coyote time (土狼时间)**: Keep jump grounded-eligible for `80–120 ms` (`5–7` frames at 60 Hz) after stepping off a ledge.
- **Input buffering (输入预存)**: Buffer jump, attack, or dash inputs pressed `100–150 ms` (`6–9` frames) before landing or recovery completion and trigger on the first valid simulation tick.
- **Variable jump height (松键变速跳)**: Multiply upward velocity (`vy *= 0.45–0.55`) on early jump release during ascent so short taps hop low and sustained holds reach full apex.
- **Acceleration & turnaround traction**: Drive horizontal or thumb-steered movement (with smooth virtual-stick/drag deadzone) through brisk startup acceleration, release deceleration, and high-traction turnaround curves.

## 3. Escalation Loop, Audio Ladder & Run Variety (情绪阶梯与流派构筑)

- **Ascending pickup/combo pitch scale (拾取/连击上行音阶)**: Step consecutive pickup or combo SFX pitch upward along a musical scale (pentatonic or major steps up to `+12` semitones), decaying smoothly back to root after an idle window.
- **Combo-tier audio & VFX evolution**: Crossfade additional rhythmic percussion layers onto the BGM bus and upgrade trail/impact VFX tiers at combo thresholds.
- **Wave cadence (波浪节奏)**: Pace encounters in repeating cycles: escalating enemy pressure (`tension`) → level-up or ultimate screen-clear payoff (`release`) → `2–4 s` recovery window (`breather`).
- **In-run 3-choice build drafting (局内三选一流派构筑)**: Present `3` mechanically distinct, synergistic upgrades (attack pattern, proc/elemental synergy, mobility/survival) at progression milestones so each run forms a recognizable build.

## 4. Player-Favoring Hidden Assist (暗箱偏袒机制)

- **Asymmetric hitboxes (判定框偏向玩家)**: Size the player hurtbox `15–25%` smaller than the visual silhouette, and extend player weapon, parry, and pickup magnet hitboxes `10–20%` beyond the visual arc.
- **Last-hit grit cushion (残血锁血保护)**: Weight the final `15–20%` HP sliver with hidden damage mitigation—or clamp a lethal blow from `> 1 HP` to `1 HP` with `0.6–1.0 s` invulnerability—to enable clutch comebacks.
- **Subtle dynamic difficulty adjustment / DDA (动态难度调节)**: Quietly ease enemy spawn pressure/aggression or boost heal/power-drop weights after consecutive deaths or steep deficits, keeping all adjustments invisible.

## 5. Diegetic Tension, Risk-Reward & Combat Flow (紧张感与节奏减法)

- **Directional edge threat glow (来袭方向边缘渐亮)**: Cue incoming or off-screen attacks with a localized edge illumination oriented toward the threat vector.
- **Damage & critical-HP sensory cues**: Sweep the shared BGM `BiquadFilterNode` down to `400–600 Hz` for `200–350 ms` on taking damage; apply subtle desaturation and a soft rhythmic heartbeat pulse at `<= 25%` HP.
- **Push-your-luck gauges & slow-mo radial**: Build tactical resource tension with overheat/charge meters (bonus output in the danger zone before brief overheat lockout), and dilate world simulation time (`0.15–0.25x`) while a radial weapon/skill wheel is held.
- **Combat flow exceptions**: Keep movement live under **Uninterrupted Control** (`CRAFT-RUBRIC.md` §2); pause or dilate simulation solely for player-held slow-mo radials or milestone 3-choice build drafts.
