# Mage Pool

> Two wizards play pool. Both secretly cast a spell every shot, mid-roll.

**[▶ Play in your browser](https://dandoesgamedev.github.io/magepool.io/)** · [Hub](https://dandoesgamedev.github.io/) · [Roadmap & issues](https://github.com/DanDoesGamedev/magepool.io/issues)

![Mage Pool gameplay](docs/screenshot.jpg)

## How it works

- Each shot, both players pick a spell card in secret.
- Both spells resolve at once while the balls roll.
- First to pot 4 of their balls wins.

Original idea by /u/Ninwa (Reddit).

## At a glance

| | |
|---|---|
| **Status** | Live (v1.0) |
| **Players** | 2p hotseat or vs CPU |
| **Stack** | Vanilla JS + canvas, circle physics |

## Development

| Need | Where |
|---|---|
| Design | `specs/design.md` |
| Decisions (append-only) | `specs/decisions.md` |
| Project rules for agents | `CLAUDE.md` |
| Run tests | `npm test` |
| Hub card | `ddgd.json` (synced hourly by the hub) |

Static site with no build step, deployed to GitHub Pages on push to `main`.

---
Part of [DanDoesGamedev](https://dandoesgamedev.github.io/) · Built from the [DDGD.io template](https://github.com/DanDoesGamedev/DDGD.io).
