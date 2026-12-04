# DDGD.io template

Template for browser games on [dandoesgamedev.github.io](https://dandoesgamedev.github.io/).
Each game gets its own repo, its own page at `https://dandoesgamedev.github.io/<repo>/`, and a card on the hub automatically.

## New game checklist

1. **Use this template** → owner **DanDoesGamedev**, name e.g. `giant-lob.io`, **Public**.
2. **Settings → Pages → Source: GitHub Actions** (one-time; the workflow can't switch this on itself).
3. Edit `ddgd.json` (title, tag, detail). Set `"status": "live"` when it's ready to show.
4. Replace `REPO` in `index.html`'s Open Graph tags; add a 1200×630 `og.jpg`.
5. Fill in `specs/design.md` (copy of the design template) and open issues from the **Epic** and **Feature** templates.
6. Push to `main`. The **Check and deploy** workflow publishes the page.
7. The hub lists the game on its next hourly **Sync games** run (or run it by hand in the hub repo's Actions tab).

## How the hub finds games

The hub scans every **public, non-archived, non-template** DanDoesGamedev repo for a `ddgd.json` at the root.

| `status` | On the hub |
|---|---|
| `live` | Card shown |
| `wip` | Card shown, tagged *in development* |
| `hidden` | Not shown |

## `ddgd.json`

| Field | Required | Meaning |
|---|---|---|
| `title` | yes | Card title |
| `tag` | yes | Short line under the card, e.g. `Walker puzzle · browser` |
| `detail` | yes | One sentence, max 140 characters |
| `status` | yes | `live`, `wip` or `hidden` |
| `order` | no | Lower numbers come first (default 100) |
| `url` | no | Play link if not this repo's Pages URL (e.g. itch.io) |

## Layout

| Path | What |
|---|---|
| `index.html` | Page shell with the **Quit** button back to the hub |
| `game.js` | Entry point |
| `specs/design.md` | Design plan: loop, rules, data schemas, MVP, roadmap (template to fill in) |
| `specs/decisions.md` | Append-only decisions log |
| `.github/ISSUE_TEMPLATE/` | **Epic** (one per game) and **Feature** (one thing per issue) |
| `data/` | Content as JSON (cards, units, levels) and `tunables.json` for feel constants |
| `scripts/validate-manifest.mjs` | Manifest check, run in CI |
| `.github/workflows/deploy.yml` | Check on PRs; check and deploy on `main` |
