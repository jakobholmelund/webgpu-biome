# Workspace Agent Guidelines

- **Package manager:** Always use `pnpm` (never `npm`).
- **Never steal focus, never start a browser:** Every check opens its page with `openPage` (`tooling/browser.mjs`): a clean tab in one headless, muted Chrome that all checks on the machine share, three at a time, at most 30 frames a second. The others wait in line and say so ("waiting for a place"); that is no fault, so let them wait. Anything that measures time asks for `{ alone: true, vsync: true }`. `pnpm test` fails if a new script starts a browser itself (`tooling/one-browser.test.mjs` lists the old ones still to move). Never pass `--headed` during automated agent runs. After a change to the launcher: `pnpm test:browser`.

## Two-Tier Verification Policy

### Tier 1 — Day-to-day feature, shader, and visual work
Run only what covers the package(s) you touched:
1. `pnpm --filter <pkg> typecheck`
2. `pnpm --filter <pkg> test`
3. If TSL/WGSL shaders, WebGPU pipelines, or GPU resource disposal (`dispose()`) changed, also run the fast (~5–10 s) headless WebGPU smoke check:
   - `pnpm smoke:<short>` (e.g. `pnpm smoke:trees`, `pnpm smoke:biome`, or `pnpm smoke` for changed packages).
   - Smoke verifies `0` WebGPU/console errors and `0` leaked geometries/textures across `?cycle=2`, without brittle PNG pixel-diffs or GPU frame-time variance warnings.

Do **not** run full `pnpm acceptance` or `pnpm consumer:*` after routine edits.

### Tier 2 — Pre-release & explicit benchmark runs
Run the heavy suite **only** when preparing a release (`pnpm release`), or when explicitly asked by the user:
- `pnpm check` (`typecheck` + `test` + `build` across all seven packages)
- `pnpm reference:scenes --check docs/reference-scenes.json`
- `pnpm consumer:*` (isolated `/tmp` tarball `pnpm pack` + `pnpm install` + Vite build checks)
- `pnpm acceptance` (all demos, 6 biome recipes × `floor`/`vista` PNG baseline diffs & GPU timings, and `?cycle=N` leak checks; runs headlessly against workspace Vite sources by default, or with `--packed` against packed tarballs)
