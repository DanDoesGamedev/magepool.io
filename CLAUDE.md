# DDGD game repo

- Static browser game. No build step unless one is added to `.github/workflows/deploy.yml`.
- Content lives in `data/*.json`; logic lives in JS. New cards, units, levels and objects should be data rows, not code.
- Feel constants go in `data/tunables.json` so they can be tuned without touching logic.
- One GitHub issue = one thing. Keep PRs to one issue.
- Keep the **Quit** link (`href="/"`) back to the hub.
- `ddgd.json` is the hub card. Keep it valid: `node scripts/validate-manifest.mjs`.
- Read `specs/design.md` before starting an issue; log choices in `specs/decisions.md` (append-only).
