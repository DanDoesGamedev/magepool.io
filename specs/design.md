# GAME NAME — Design

> **One line:** what the player does, and why it's fun.

| Status | Size | Players | Stack | Based on |
|---|---|---|---|---|
| wip | evening / weekend | solo / hotseat / online | Vanilla JS + canvas | Game A, Game B |

**Kill if:** the test that tells you to stop, in one sentence.

---

## 1. Core loop

```mermaid
flowchart LR
  A[Start] --> B[Player acts] --> C[Game reacts] --> D{Win or lose?}
  D -- no --> B
  D -- yes --> E[Score / restart]
```

- **Hook:** the one rule that makes this different
- **Fail state:** how you lose
- **Win state:** how you win

## 2. Rules

### Turn / frame
- Bullet per rule. Short.

### Edge cases
- What happens when two rules collide

## 3. Content as data

Everything the player meets is a row in `data/*.json`. Logic reads rows; it never hard-codes them.

| File | One row is | Key fields |
|---|---|---|
| `data/things.json` | one thing | `id`, `name`, ... |

```json
{ "id": "example", "name": "Example" }
```

### Tunables (`data/tunables.json`)

| Key | Meaning | Start value |
|---|---|---|
| `example_speed` | how fast things move | 1.0 |

## 4. Screens

```mermaid
flowchart LR
  T[Title] --> P[Play] --> R[Result] --> T
```

## 5. MVP (first build)

- [ ] Smallest playable thing
- [ ] ...

## 6. Roadmap

One issue = one thing. Order is a suggestion.

| # | Issue | Status |
|---|---|---|
| | MVP | Do first |

## 7. Inspiration

From the source notes (brain `projects/gamedev/`). Short quotes only.

- **Note:** `note.md` — what it adds
- **Prior art:** games that do something similar, and what to take or avoid

## 8. Open questions

- [ ] Question → who/what decides it (playtest, Dan, data)

---

Decisions go in [`decisions.md`](decisions.md) (append-only).
