# Mage Pool — Design

> **One line:** Two wizards play pool. Every shot, both secretly pick a spell card (ice wall, fireball, levitate), and both spells go off at once, mid-roll.

| Status | Size | Players | Stack | Based on |
|---|---|---|---|---|
| Active | weekend | 2p hotseat (hidden pick) or vs CPU, then PeerJS | Vanilla JS + canvas, circle physics only | Pool/8-ball + simultaneous card play (Sushi Go, Diplomacy) |

**Kill if:** one spell is always the right answer, or the shot is decided before spells matter.

**Credit:** original idea by **/u/Ninwa** (Reddit). Credit in the About box.

---

## 1. Core loop

```mermaid
flowchart LR
  A[Shooter aims] --> P[Both pick a spell in secret]
  P --> S[Shot fires, time slows]
  S --> R[Both spells resolve together]
  R --> B[Balls settle]
  B --> C{4 potted?}
  C -- no --> N[Swap shooter] --> A
  C -- yes --> W[Winner]
```

- **Hook:** the **hidden simultaneous pick**. "He always casts ice wall, so I'll fire up my ball." It's a mind game on top of a physics shot.
- **Win state:** first to pot **4** of your balls.
- **Online is cheap:** only the shot and the pick are sent. Both browsers play the same shot; the host's result is final.

## 2. Rules

### A turn (from Dan's notes in the Masterfile)
- One mage **shoots**; the other **doesn't**. Both may **cast**.
- Neither sees the other's spell until it happens. Each spell then goes off at its own moment (below).
- **The aim is hidden too:** the other mage picks without seeing the shot.
- Hand: **3 spells** drawn from a **6-card deck**. Played spells are discarded and you draw back to 3.

### Spell timing

```mermaid
sequenceDiagram
  participant S as Shooter
  participant O as Opponent
  participant T as Table
  S->>T: aim + power (locked, hidden)
  S->>T: pick spell (hidden)
  O->>T: pick spell (hidden)
  T->>T: cue strikes, time slows
  T-->>S: delay spells go off at their own time
  T-->>S: contact spells go off when the cue ball first hits a ball
  T->>T: physics resumes until rest
```

- When a spell goes off is data: `trigger: { on, delay }` in `spells.json`. Some spells, like levitate, also have a duration.

| `on` | Goes off | If the cue ball hits nothing |
|---|---|---|
| `strike` | The instant the cue strikes (shot enchantments, shooter only) | Still goes off |
| `delay` | `delay` seconds after the strike | Still goes off |
| `contact` | `delay` seconds after the cue ball first touches a ball | Fizzles |

- **Table surfaces** stay after some spells (`surface: { kind, radius, turns? }`) for `surface_turns` shots, then fade. Ice Wall leaves **slick** ice (balls roll on); Fireball leaves **scorched** felt (balls drag) and burns off slick ice.

### Tutorial (`data/tutorial.json`, `src/tutorial.js`)
Four one-shot lessons: aim, cast, enchant, defend. A lesson is a row: ball positions, a hand, a goal, a hint, and a known solution that a test plays.

### Best of 3 (optional)
- First to 2 frames. Decks carry over (`src/draft.js`).
- Between frames both mages see one shared offer of 3 spells, weighted by `rarity`. **The loser chooses first**, then the winner from what's left: take one, remove one of yours (minimum 4 cards), or keep the deck.
- The loser breaks the next frame.

### Online (`src/netplay.js`, `src/peer-link.js`)
1. Host opens a room and shares a 5-letter code or link; both bring a deck.
2. Each turn both mages choose at once. Each browser sends a **hash** of its choice; once both hashes are in, each sends the choice, which must match its hash.
3. Both play the shot; the host sends the result to keep them in step.
4. A lost connection or a changed pick ends the match and says why.

### Hotseat hidden pick
- Screen blanks → A aims and picks → "Pass to B" → B picks, aim hidden → resolve. One handover per turn.

## 3. Content as data

| File | One row is | Key fields |
|---|---|---|
| `data/spells.json` | a spell card | `id`, `name`, `target` (ball/point/cue), `effect`, `params`, `duration`, `trigger`, `caster`, `surface`, `rarity` |
| `data/surfaces.json` | a kind of table surface | `id`, `drag` (1 = normal felt), `colour` |
| `data/decks.json` | a themed deck | `id`, `name`, `text`, `colour`, `spells[]` |
| `data/tables.json` | a table layout | `id`, `pockets[]`, `balls[]`, `head_spot` |
| `data/difficulties.json` | a CPU skill level | `shot_samples`, `top_shots`, `opp_guesses`, `pessimism`, `aim_noise`, `power_noise`, `spell_skill` |

```json
{ "id": "ice_wall", "name": "Ice Wall", "target": "zone",
  "effect": "spawn_wall", "params": { "length": 120, "bounce": 0.9 }, "duration": 2.0 }
```

**15 spells, 4 themed decks of 6** (`data/decks.json`), or build your own 6. No duplicates in a deck.

| Deck | Plan | Spells |
|---|---|---|
| Frost | Hold the table | Ice Wall, Anchor, Quagmire, Counterspell, Shrink, Heavy Cue |
| Storm | Keep balls moving | Gust, Beckon, Levitate, Magnet, Counterspell, Seeker |
| Ember | Break things open | Fireball, Heavy Cue, Beckon, Rift, Gust, Bumper |
| Trickster | Win from nowhere | Phase, Seeker, Rift, Bumper, Shrink, Levitate |

**Who beats whom**

| Spell | Beats | Loses to |
|---|---|---|
| Ice Wall | Seeker, Phase, Heavy Cue (walls stop them all) | Fireball (burns it), Levitate |
| Anchor | Fireball, Gust, Magnet, Beckon, Levitate (a pinned ball won't move) | Counterspell |
| Shrink | Quagmire (the ball needs less roll to drop) | Gust, Magnet, Fireball (light balls fly) |
| Levitate | Ice Wall, Bumper, Rift, Quagmire (floats over) | Anchor |
| Gust | Shrink, Seeker (blows the ball off line) | Anchor |
| Fireball | Ice Wall, Bumper (burns walls), Shrink | Anchor |
| Heavy Cue | Counterspell (acts on the strike) | Quagmire, Ice Wall, Bumper |
| Seeker | Counterspell | Ice Wall, Gust, Rift |
| Phase | Counterspell | Ice Wall, Quagmire |
| Magnet | Shrink | Anchor, Beckon |
| Rift | Seeker (swallows the ball on its way) | Levitate |
| Bumper | Heavy Cue | Fireball, Levitate |
| Quagmire | Beckon, Heavy Cue, Phase (balls bog down) | Shrink, Levitate |
| Beckon | Magnet (pulls away from it, toward a pocket) | Quagmire, Anchor |
| Counterspell | Every spell on a delay or contact | Shot enchantments, or a pass (wasted) |

**Shot enchantments** (`target: "cue"`, `caster: "shooter"`, on the strike): **Heavy Cue, Seeker, Phase**.

**When each reworked spell is the best pick**

| Spell | Moment |
|---|---|
| Shrink | A ball just outside a pocket: shrunk, it drops from 1.6x as far away |
| Anchor | Their ball is about to be potted: pin it |
| Levitate | Your ball is blocked: it glides over everything and drops into a pocket it lands beside |
| Heavy Cue | Your balls are buried in a cluster |
| Seeker | You can hit your ball but the pot is a few degrees off |
| Phase | One of theirs is in the way |

### Tunables (`data/tunables.json`)

| Key | Meaning | Start |
|---|---|---|
| `table_friction` | rolling slowdown per 1/120 s | 0.993 |
| `rolling_decel` | constant slowdown, units/s² | 60 |
| `slowmo_scale` | time scale while spells act | 0.25 |
| `spell_delay` | seconds after strike, for a spell with no `trigger` | 0.4 |
| `hand_size` | spells in hand | 3 |
| `balls_to_win` | potted to win | 4 |

## 4. Screens

```mermaid
flowchart LR
  T[Title + About /u/Ninwa] --> G[Table] --> H[Hidden pick overlay] --> G
  G --> R[Result]
```

Art: **2D stereotypical wizards** as simple silhouettes either side of the table. Felt green, glowing spell shapes.

## 5. MVP (first build)

- [ ] Pool physics: 8 balls (4 each), 6 pockets, circle collisions
- [ ] Hand of 3 from a 6-card deck
- [ ] Hotseat hidden picks; spells trigger together on a timer
- [ ] First to pot 4 wins

## 6. Roadmap

| Issue | Status |
|---|---|
| MVP | Active |
| About box crediting /u/Ninwa | Active |
| CPU opponent with difficulty slider (#8) | Active |
| Spell table to 15 cards (#4) | Done |
| Table surfaces left by spells (#5) | Done |
| PeerJS with hidden picks | Pending |
| Deckbuilding between frames (#7) | Done (optional best of 3) |

## 7. Inspiration

- **Masterfile › Puzzle › Mage Pool [/u/Ninwa]:** the original vignette. Time slows on the strike, ice barrier vs fire ball, the table left **slick**, levitate running out mid-plan, "both magicians have run out of magic, time resumes".
- **Dan's notes under it:** spells as cards from a hand (deckbuilding), only one mage shoots per turn, hidden simultaneous resolve. These rules make it a game.
- **Prior art:**
  - **Billiards physics:** circle-circle elastic collision with friction is ~80 lines. No library needed.
  - **Simultaneous reveal (Sushi Go, Diplomacy, Yomi):** reading the opponent is the fun.
  - **Peggle / Snooker games:** aim line + power is a known-good UI.

## 8. Open questions

- [x] Can the non-shooter's spell *help* them (e.g. pot their own ball)? → yes; any spell can affect any ball
- [x] Fouls (potting the opponent's ball) → keep 8-ball simple: it counts for them
- [ ] Is "both mages out of magic → time resumes" a mana bar? → Later, if spells feel too cheap

---

Decisions go in [`decisions.md`](decisions.md) (append-only).
