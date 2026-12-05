# DDGD game repo

- Static browser game. No build step unless one is added to `.github/workflows/deploy.yml`.
- Content lives in `data/*.json`; logic lives in JS. New cards, units, levels and objects should be data rows, not code.
- Feel constants go in `data/tunables.json` so they can be tuned without touching logic.
- One GitHub issue = one thing. Keep PRs to one issue.
- Keep the **Quit** link (`href="/"`) back to the hub.
- `ddgd.json` is the hub card. Keep it valid: `node scripts/validate-manifest.mjs`.
- Read `specs/design.md` before starting an issue; log choices in `specs/decisions.md` (append-only).
- **Hub screenshots:** a `live` game needs a `shots` block in `ddgd.json` (steps from page load into gameplay; see README). Add or fix it whenever you set `status` to `live` or change how the game starts. The hub's *Capture gameplay shots* workflow re-captures after every push; if the carousel shows no gameplay frames for this game, the `shots` block is missing or broken.
- **Test on mobile:** check every visual or input change at a phone viewport (390×844, touch) as well as desktop before pushing: no sideways scroll, controls reachable by touch, text readable. Note any desktop-only limitation in `specs/decisions.md`.
