# Decisions (append-only)

Newest at the bottom. Never edit an old entry; add a new one that supersedes it.

| Date | Decision | Why | Supersedes |
|---|---|---|---|
| 2026-12-04 | Repo created from the hub epic; design plan in `design.md` | Do-first shortlist (Dec 2026) | |
| 2026-12-05 | **Turn order:** shooter aims and locks → shooter picks in secret → other mage picks in secret, having seen the aim → resolve | Aim is locked before picks (§2 sequence diagram); seeing the aim gives the non-shooter something to read | |
| 2026-12-05 | **Passing is allowed** (no cast, keep your hand) | "Both *may* cast" (§2) | |
| 2026-12-05 | **Targeting:** ball spells follow their ball; point spells hit a fixed spot. Drag sets the angle. Defaults: Ice Wall across the shot line, Gust along it | One gesture for every spell; works by touch | |
| 2026-12-05 | **Resolve order:** spells.json `order` (Ice Wall → Anchor → Shrink → Levitate → Gust → Fireball), shooter first on ties | Deterministic; Fireball last so it can melt a wall cast at the same moment | |
| 2026-12-05 | **Levitate** floats over balls, walls and pockets; a ball still over a pocket when it lands drops in | Matches "levitate running out mid-plan" in the original vignette | |
| 2026-12-05 | **Shrink** = radius ×0.5 and mass ×0.25, so a hit sends it flying | Radius alone barely changed outcomes | |
| 2026-12-05 | **Fouls:** a potted ball counts for its owner. **Scratch:** cue ball back near the head spot, no penalty (`scratch_penalty` = 0) | Open question in §8 answered "keep 8-ball simple" | |
| 2026-12-05 | **Shooter always swaps**, even after a pot. Both reach 4 in the same shot → shooter wins | Core loop in §1 swaps every turn | |
| 2026-12-05 | Ball colours fixed: P1 amber, P2 lilac (no claiming on the break) | MVP simplicity | |
| 2026-12-05 | `table_friction` 0.985 → **0.993** (per 1/120 s) plus `rolling_decel` 60 | At 0.985 a 30% shot stopped short of a pocket 250 units away | |
| 2026-12-05 | **CPU opponent** (#8): sim-ahead search, difficulty rows in `data/difficulties.json`, runs in a Web Worker | Dan: "needs AI", difficulty slider | |
| 2026-12-05 | **Balance run** (`npm run balance`), Hard vs Hard, 40 games: wins 19/21, spells changed what was potted on 47% of turns, cast rate when held: Gust 57%, Fireball 46%, others 15–23%. Hard beat Easy 20–0; Medium beat Easy 19–1 | Kill criterion check: spells matter; no single always-right spell, but impulse spells lead | |
| 2026-12-05 | Gust force 520 → 400, radius 200 → 180. Re-run (30 games): Gust cast rate 55%, so **no real change** | Suspect the CPU, not the spell: it tries more Gust targets than other spells. Next: equal option counts per spell, then re-measure | |
| 2026-12-05 | **Portrait screens turn the table 90°** so it fills a phone. Tested at 390×844 touch and 1280×720: no sideways scroll, 44px buttons, no console errors. **Desktop-only extra:** arrow keys fine-tune aim (Shift = finer), Enter locks | CLAUDE.md mobile check | |
| 2026-12-05 | **For PeerJS (#6):** the sim is bit-identical within one browser engine, but `Math.hypot`/`cos`/`sin` aren't guaranteed identical across engines. Online play should send the host's result, not have both clients simulate | Determinism caveat found while building | |
| 2026-12-05 | `version: "0.2"` in `ddgd.json`; hub `/ddgd-version.js` shows tiny "Title v0.2" bottom-right while playing. Checked at 1440×900 and 390×844 touch: no sideways scroll, no overlap | Dan: version every game. Rule: live 1.0, wip/with repo 0.2, other 0.1 | |
| 2026-12-05 | **Live on the hub:** `status` → `live`, `version` 0.1, version badge script, `shots` block | Carousel shows `live` games only; backdrop/card art is captured from the `shots` block | |
| 2026-12-05 | **Watch two CPUs** (attract mode, Adept vs Adept) on the title. First watch after load uses seed 3 (both CPUs cast on turns 1–2) | The hub capture can only click selectors, press keys and move the mouse, so it can't target a spell; Watch gives frames with real spells mid-roll | |
| 2026-12-05 | `version` set to "1.0" to match status `live` (rule: live 1.0, wip 0.2); removed a duplicate version-badge script tag | Dan: correct all versions | Earlier version entry |
| 2026-12-22 | **The aim is hidden** (#9, option A): the other mage picks without seeing the shot. Hotseat covers the screen before aiming; the CPU plans against its own guesses at your shot (`aim_guesses`) instead of the real one | Dan: A + C. The reactor always had a read and the shooter always had a blind guess | 2026-12-05 turn order (aim shown) |
| 2026-12-22 | **Spells have their own trigger** (#9, option C plus Dan's addition): `trigger: { on: "delay" \| "contact", delay }`. Contact spells need the cue ball to hit something, or they fizzle. Gust and Fireball are contact spells | A flat 0.4 s often landed after the key collision; the two strongest spells now carry a risk | `spell_delay` for every spell |
| 2026-12-22 | **Balance for #9**, Hard vs Hard, 40 games. Before → after: wins 20/20 → 13/27, spells changed what was potted on 45% → 56% of turns, turns per game 10.6 → 16.3. Cast when held: Ice Wall 21 → 24%, Anchor 18 → 45%, Shrink 14 → 18%, Levitate 20 → 5%, Gust 55 → 62%, Fireball 40 → 55% | Spells matter more, but single spells are still out of range: tuned in #10 | |
| 2026-12-22 | Browser check rewritten in Node (`test/browser_check.mjs`) | One toolchain; it also serves the hub's menu and version scripts, so they are tested too | `test/browser_check.py` |
| 2026-12-22 | **Shot enchantments** (#10): Heavy Cue (reuses `scale`), Phase (new `phase` hook), Seeker (new `seek` hook). Shooter only, on the strike. Phase passes all the other mage's balls, not just the first ball met | "First ball it meets" was cast 2% of the time; passing their balls has a clear moment (you're blocked) | |
| 2026-12-22 | **Curve was built, then dropped for Seeker** | Even with a CPU that solved the bend, Curve was cast 5–6% of the time. Seeker also needs no left/right control on touch | |
| 2026-12-22 | **Reworks:** Shrink widens pockets 1.6x for its ball; Levitate glides without friction and drops into a pocket it lands beside; Anchor goes off at 0.25 s. **Nerfs:** Fireball radius 150 → 100, force 900 → 400; Gust radius 180 → 110, force 400 → 220; Ice Wall length 150 → 100 | Each weak spell needs a clear best moment (#10) | |
| 2026-12-22 | **Running effects end when every ball has stopped** | No waiting several seconds on a still table | |
| 2026-12-22 | **CPU search made fair:** max 4 targets per spell; casts are judged on slightly mis-hit shots (`cpu_wobble`) and must beat passing by `cpu_cast_margin` | The old cast rates mostly measured lucky chain reactions: halving Fireball's force left it at 65% | 2026-12-05 Gust note |
| 2026-12-22 | **Balance for #10**, Hard vs Hard, 40 games: wins 17/23, breaker wins 48%, spells changed what was potted on 50% of turns. Cast when held (castable turns only): Ice Wall 41%, Anchor 38%, Shrink 31%, Levitate 26%, Gust 39%, Fireball 39%, Heavy Cue 22%, Seeker 37%, Phase 18% | Target was ~20–45% for every spell | |
