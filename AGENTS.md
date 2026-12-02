# Workspace Agent Guidelines

- **Package manager:** Always use `pnpm` (never `npm`).
- **Never steal focus:** All automated browser verification (`tooling/acceptance.mjs`, `packages/trees/tools/calibrate-references.mjs`, or custom CDP probes) runs with `--headless=new` by default. Never pass `--headed` or `--new-window` during automated agent runs.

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
- `pnpm check` (`typecheck` + `test` + `build` across all 5 packages)
- `pnpm reference:scenes --check docs/reference-scenes.json`
- `pnpm consumer:*` (isolated `/tmp` tarball `pnpm pack` + `pnpm install` + Vite build checks)
- `pnpm acceptance` (all demos, 6 biome recipes × `floor`/`vista` PNG baseline diffs & GPU timings, and `?cycle=N` leak checks; runs headlessly against workspace Vite sources by default, or with `--packed` against packed tarballs)
