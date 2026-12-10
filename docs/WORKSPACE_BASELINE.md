# Workspace baseline (Phase 1)

Recorded November 30, 2026, as phase 1 of the [library masterplan](../packages/biome/docs/LIBRARY_MASTERPLAN.md): one reproducible pnpm workspace holding trees, grass, and biome, checked against the [project review](../packages/biome/docs/PROJECT_REVIEW.md). Since then it has recorded every later step as it was done: flora and rocks became packages of their own, all five packages were released to npm (the release table is in "Released"), and the sections after it follow each change in order. The masterplan's "Where it stands" section says which steps are done and what is still open.

## Where everything came from

Each project's reviewed working tree, including uncommitted and untracked files but not ignored ones, is recorded as an annotated tag. Each tag was checked to match its original directory with no modified or untracked differences.

| Tag | Parent | What it holds |
| --- | --- | --- |
| `snapshot/trees-reviewed-2026-11-30` | trees `0763fc5` (local `main`, 6 commits ahead of `origin/main` `92a561b`) | 26 modified files, plus untracked `src/genetics.ts`, `src/phenology.ts`, their tests, and 40 reference AVIFs |
| `snapshot/grass-reviewed-2026-11-30` | grass `ea0d1a6` (equal to `origin/main`) | 15 modified files, plus untracked `src/distance.ts`, `src/transitions.ts`, `mcp/`, `lab/references/`, `.agents/`, `.mcp.json`, and 3 tests |
| `snapshot/biome-reviewed-2026-11-30` | none (biome had no commits) | The whole biome working tree, 136 files, including `tools/scans/raw` (23 MB) |
| `snapshot/trees-ag-species-worktree-2026-11-30` | trees `522c85a` | Uncommitted changes in the `trees/.claude/worktrees/ag-species` worktree. **Not merged.** 49 of its 54 files are identical in trees `main`. The other five hold older content that `0763fc5` later changed, for example the pine cushion looks it removed. Kept for recovery only. |

The trees snapshot's tree object, `d3f244f`, is identical to the tree recorded under `refs/codex/turn-diffs/…` in the trees repository, which independently confirms the captured state.

**History.** All 125 trees commits and 77 grass commits keep their original hashes. The trees branches `claude/palm-boots`, `claude/riviera-fits`, `claude/riviera-fits-seeds`, and `claude/tree-merge` are ancestors of trees `main`, so they are already in this history. Every snapshot is followed by a commit that moves it under `packages/<name>/`, and one merge combines them, so `git log --follow packages/trees/src/engine.ts` reaches the original history.

**Recovering a pre-migration project.**

```bash
git worktree add ../trees-reviewed snapshot/trees-reviewed-2026-11-30
```

No files in the original directories `/Users/jakob/Dev/{trees,grass,webgpu-biome}` were modified. Afterwards, at the owner's request, trees `main` and grass `main` were fast-forwarded to their snapshot commits (`355a57f` and `348e3b9`), so both original repositories are clean and share these exact commits with the workspace. Nothing was pushed: trees `main` is 7 commits ahead of `origin/main`, and grass `main` is 1 ahead. Biome's original directory still has no commits, and the workspace is its history.

**Ignored inputs not carried over.** In trees, `tools/ai-textures/raw/` and `tools/ai-references/` (about 1.4 GB of raw generated sources) are excluded, because only their processed outputs are used at runtime. Grass's `lab/reference/` holds the owner's private reference photographs and is optional to the lab. No test, build, or lab view requires either one.

## What changed to make it a workspace

- `pnpm-workspace.yaml` covers `packages/*`. Biome depends on `webgpu-trees` and `webgpu-grass` through `workspace:*` instead of `link:../trees` and `link:../grass`.
- There is one root `pnpm-lock.yaml`, with three 0.187.0, typescript 7.0.2, @types/three 0.187.0, and vite 8.4.0. Trees and grass previously locked vite 8.3.8 and now use biome's 8.4.0. Nothing else changed version.
- `packageManager` is `pnpm@12.14.0`, and `.node-version` is 22.20.0.
- Biome's dev server `fs.allow` is the workspace root instead of the sibling folders.
- Each lab has a fixed port with `--strictPort`: trees 5173, grass 5174, biome 5175. Each port is the first one its own MCP studio probes. The root `.mcp.json` also pins every studio server to its own lab.
- `packages/biome/tools/reference-scenes.ts` records the fixed-seed reference scenes.

No library source changed.

## Commands

| Purpose | Command |
| --- | --- |
| Install | `pnpm install --frozen-lockfile` |
| Type checks, tests, builds | `pnpm typecheck` · `pnpm test` · `pnpm build` · `pnpm check` |
| Tree lab | `pnpm lab:trees` → <http://localhost:5173/lab/> |
| Grass lab | `pnpm lab:grass` → <http://localhost:5174/lab/> |
| Biome lab (Woodland Meadow) | `pnpm lab:biome` → <http://localhost:5175/lab/> |
| Rock lab | `pnpm lab:rocks` → <http://localhost:5176/lab/> (since step 4's second part; before it, Rock Studio in the biome lab) |
| Flora lab | `pnpm lab:flora` → <http://localhost:5177/lab/> (likewise; Flora Studio is still `/lab/?studio=flora` on 5175) |
| Reference scenes | `pnpm reference:scenes --check docs/reference-scenes.json` |
| MCP studios | `node packages/{trees,grass,rocks,flora,biome}/mcp/server.mjs` (registered in `.mcp.json`) |

Biome lab URL parameters: `biome=<recipeId>` (for example `palmLagoon`), `view=vista|edge|under|floor`, `studio=flora|rocks|nursery`. Tree lab: `look=real` loads the photographed bark and leaves.

## Verification from a fresh checkout

The workspace commit was cloned into a temporary directory with no `trees` or `grass` folders beside it. It was installed with `pnpm install --frozen-lockfile --store-dir <empty store>`, which downloaded all 26 packages from the lockfile. The run used Node 22.20.0, pnpm 12.14.0, and macOS 27.2.1 on a MacBook Pro with an Apple M3 Max and 64 GB of memory.

| Check | Result | Review baseline |
| --- | --- | --- |
| Node tests | **5,933 passed, 0 failed**: trees 5,867 (158 s), grass 20 (5 s), biome 46 (34 s) | 5,933 (5,867 + 20 + 46) |
| `tsc --noEmit` | 3 of 3 passed | 3 passed |
| Production builds | 3 of 3 passed. No `/Users/jakob/Dev` paths in any `dist/` | 3 passed |
| Reference scenes | Match `docs/reference-scenes.json`, and match the output of the same script run against the original `/Users/jakob/Dev/webgpu-biome` with its sibling links | (new) |
| MCP servers | All start from the root paths: trees 8 tools, grass 6, biome 10 | (not in review) |

### Lab views (WebGPU startup)

Every view was started from the fresh checkout through its root `lab:` command and opened in the desktop app's built-in Chromium 156 browser (WebGPU adapter: Apple, `metal-3`). In each one, every `/@fs/` module came from the fresh checkout: trees and grass resolved to `packages/trees` and `packages/grass` through the workspace links. No request failed.

| View | Frame status reached |
| --- | --- |
| Tree lab | `Grove · 400 trees · 63 variants · near 92, mid 32, far 0`. With `?look=real`, 10 of 10 scan AVIFs loaded from `packages/trees/assets`. |
| Grass lab | Opens on its scene picker, drawing 0 plants. After "The green" was chosen: `52.0k of 781k plants drawn · eye at 30 cm`. |
| Biome, Woodland Meadow | `431 rocks · 950 trees · 13679 flora · shelter 19%` |
| Flora Studio | `Common heather (Lyng) (Calluna vulgaris) · cushion · lodDist 22 m` |
| Rock Studio | `Granite erratic · erratic · lodDist 55 m` |

That is five of five views, the same as the review. Biome's dev server returns 200 for trees assets through the workspace path and 403 for the same file under the original `/Users/jakob/Dev/trees`.

### Near and distant reference views

These were captured in the biome lab at the default 320 m plot, in a 1280×960 canvas. Near is `view=floor`; distant is `view=vista`.

| Scene | URL | Counts | Ready | fps |
| --- | --- | --- | --- | --- |
| Woodland Meadow, near (eye 0.62 m) | `/lab/?biome=woodlandMeadow&view=floor` | 431 rocks · 950 trees · 13,679 flora | 32.8 s (first load, cold) | 10 |
| Woodland Meadow, distant (eye 4.50 m) | `/lab/?biome=woodlandMeadow&view=vista` | same | 11.5 s | 15 |
| Palm Lagoon, near (eye 0.62 m) | `/lab/?biome=palmLagoon&view=floor` | 437 rocks · 740 trees · 6,828 flora | 21.1 s | 11 |
| Palm Lagoon, distant (eye 6.40 m) | `/lab/?biome=palmLagoon&view=vista` | same | 10.2 s | 16 |

**Treat the timings as indicative only.** The browser pane was hidden while these ran, which throttles the page. The same views reported 29 to 241 fps once they were visible or settled, and the first view also paid for Vite's cold dependency optimization. The hidden pane also produced 0×0 swap-chain validation errors before it was first sized. Before using these numbers as a performance baseline, re-measure frame time in a visible window on a fixed device.

### Fixed-seed CPU reference scenes

`docs/reference-scenes.json` holds the full digests. The settings match the review: seed 1337 and a 120 m plot.

| | Woodland Meadow | Palm Lagoon |
| --- | --- | --- |
| Trees · rocks · flora (ground + epiphytes) | 241 · 71 · 13,551 (13,500 + 51) | 113 · 76 · 2,071 (2,064 + 7) |
| Turf cells | 57,600 | 57,600 |
| Turf cells changed by export → JSON → import | **6,122** | **9,472** |

The round-trip figures reproduce review finding 2 exactly, and Palm Lagoon's 113 trees match finding 4's "112 survivors" after felling one. At this baseline, these defects were recorded as they were, not fixed.

#### Changed on purpose: one world state (phase 3, November 30, 2026)

The initial solve and the sandbox now share one implementation of each derived layer: turf classification (`src/turf.ts`), turf suppression (`webgpu-flora` `stampTurfSuppression`), tree-hosted epiphytes (`src/epiphytes.ts`), rock cover (the rocks package's own grid), and the shrub collar field. Each tree's lean and collar is stored on its sandbox record. Snapshots are now version 2, and version 1 snapshots still open. `docs/reference-scenes.json` was re-recorded with these results:

| | Woodland Meadow | Palm Lagoon |
| --- | --- | --- |
| Turf cells changed by export → JSON → import | 6,122 → **0** | 9,472 → **0** |
| Survivors whose lean changes when the first tree is felled | — | 112 → **0** |
| Initial turf cells that differ from the baseline | 5 of 57,600 | 61 of 57,600 |
| Epiphyte rows that moved | 44 values, heights only, up by at most 0.115 m | 7 values, heights only, up by at most 0.088 m |
| Trees, rocks, terrain, canopy, soil, ground flora, counts, mean shelter | unchanged | unchanged |

The initial turf and the epiphyte heights changed for two reasons:

- **Turf.** Root heave raises the ground round trunk feet. It used to run after the solve, so the initial turf was classified on unheaved terrain while the sandbox and the renderer used heaved terrain. `solveBiomeStrata({ rootHeave: true })` now raises it before classifying turf.
- **Epiphytes.** They are now placed after root heave too, so they sit on the trunks as drawn, where before they hung below them.

Three per-row arrays are new in the solved biome and its digests: `treeCollars`, `rockCover`, and `groundFloraSuppressesTurf`. `test/world-state.test.ts` checks the round trip by comparing the full typed arrays: turf, trees, leans, flora, canopy, and soil.

Manually planted flora now keeps turf off the ground with the scatterer's disc (centres within 0.82 of its radius). The old sandbox rule used a larger disc (radius plus 0.6 m), so a manual planting now clears a little less turf.

## Differences from the review and checks the environment prevented

- **pnpm 12.14.0 instead of 10.33.0.** pnpm 12 is what is installed on this machine, and the workspace pins it in `packageManager`. The lockfile is still `lockfileVersion: '9.0'`. pnpm 10.33.0 installs it with `--frozen-lockfile` when run with `--config.manage-package-manager-versions=false`. Without that flag, pnpm 10 tries to switch to 12.14.0. On this machine the switch failed with `spawnSync … Unknown system error -8`: the pnpm-managed copy under `~/Library/pnpm/.tools/@pnpm+exe/12.14.0` will not execute. A pnpm 12.14 installed directly works.
- **vite 8.4.0 for trees and grass** instead of their previously locked 8.3.8.
- **The browser** was the desktop app's built-in Chromium with a hidden pane, not a separate Chrome with a fresh profile. Startup checks are equivalent, but the frame timings above are not comparable to a visible-window measurement.
- **Not measured:** long-session GPU memory, visual accuracy across hardware, and image captures through the MCP capture bridge. The MCP servers were started and listed, but no push or capture was exercised.

#### Also in phase 3: listeners, soil, and Biome Studio

None of these changes the reference scenes.

- **Change listeners.** `sandbox.subscribe(listener)` adds a listener and returns a function that removes only that one. `createBiome` keeps its renderer in sync through its own subscription, so `setOnChange` (which still works, as a single handler slot) can no longer disconnect it. `test/engine-sync.test.ts` plants trees through `createBiome` with zero, one, and several listeners, including after one is removed. It checks the sandbox, `biome.stats`, and the rendered placements every time.
- **Soil.** `substrate.refreshEdaphicTexture(soil)` makes that soil current for `sampleCpu` and `grid` as well as for the texture. After a fell on an 80 m woodland, every changed soil post agrees between the CPU sampler and the current solve exactly, and with the texture to within its quantization.
- **Biome Studio.** The bridge keeps durable settings apart from an ordered log of one-time commands (`sandboxActions`, `importSnapshot`), each with a sequence number. A command repeated with the same `commandId` is applied once. A lab tab applies each command once, reports its stand as a snapshot (`POST /__mcp/snapshot`), and after a reload imports that snapshot and replays only later commands. Choosing another recipe starts a new log (`lab/bridge-state.ts`, `test/studio-bridge.test.ts`). In the lab, two plantings and one repeated command gave 952 trees in the open tab, and the reloaded tab rebuilt the same 952 trees and 13,680 flora.
- **Lab identity.** The trees, grass, and biome MCP clients send pushes and captures only to a bridge whose `/__mcp/status` names their own project, and the trees bridge now names itself (`webgpu-trees`). Each package has a test in which another project's lab answers first. Against the old clients, the grass and trees versions of that test fail.

## Library fixes from the review (phase 4, November 30, 2026)

These close the review's remaining library findings, plus two grass issues a game using the packages ran into. None of them changes the fixed-seed reference scenes (`pnpm reference:scenes --check docs/reference-scenes.json` matches). Every new test was run against the old sources and fails there, except where noted.

| Package | What was wrong | What changed | Tests |
| --- | --- | --- | --- |
| flora, rocks | The cullers took the camera's position from its local transform and screen scale from its raw field of view. A camera at the origin of a moved player rig culled around the world origin, and zoom was ignored. | `cameraCullView(camera, bufferHeight)` reads the world pose (refreshing the camera's parents first) and the half-angles from the projection matrix, so zoom counts. | `test/camera.test.ts` in each: a rigged camera against an unparented twin, then at zoom 4. |
| biome | The same local-position reads in the reflection camera, the shadow cascade's focus, the eye clearing, and the moved-camera check. The reflection camera dropped the host camera's zoom. | The engine reads the camera's world pose once per frame. The reflection camera copies `zoom`. `post.ts` refreshes the camera's parents. | `test/pass-restore.test.ts`: a rigged camera gets the same reflection view-projection as an unparented one, and zoom 3 scales the reflection's projection by 3. |
| biome | A reflection or shadow pass that threw left the reflection target bound, grass, flora, particles and water hidden, and tree and rock detail at pass values. | Both passes, and the Hi-Z depth prepass, restore the render target, visibility, and detail settings in `finally`. A failed reflection is marked invalid. | `test/pass-restore.test.ts`: a renderer whose `render` throws in each pass. |
| trees | `scans.base` set a module global, and the picture and painted-atlas caches were keyed by species and size, so a second base fetched nothing new and stands loading at once could swap bases. | Each tree set binds its own `ScanSource` (`scanSource(base)`). Caches are keyed by resolved URL; the painted mips by the pixels loaded. `setScanBase` still sets the default for sets without a base. | `test/scanSource.test.ts`: bases A then B, two stands loading at once, painted marks under two bases, defaults. |
| trees | Teardown disposed the original sheet atlas again and never disposed the painted sheets that replaced it. | Teardown disposes the sheets in use. | `test/scanSource.test.ts`: teardown after and before the painted sheets arrive (the second also passes on the old code). |
| trees, grass | Each refreshed only the camera's own matrix, so a rig moved since the last render gave a stale pose. | `camera.updateWorldMatrix(true, false)`. | Covered by the flora and rocks rig tests' approach; no separate test. |
| grass | The preset validator compared fields with the first starter species, so `soil: 42` or a one-element `soil` passed and then threw in `cloneSpecies`. | `parseSpecies(value)` checks every field from an explicit table (a new `Species` field that is not listed fails to compile), checks optional fields when present, and fills legacy defaults. `checkSpecies` uses it, and so does the lab's import. | `test/species.test.ts`: shipped species round-trip, stripped older presets, legacy blooms, 28 malformed values, and a 4,000-case seeded fuzz that every accepted value clones. |
| grass | The wild meso layer (tussocks and thatch from about 8 m out) was faded only by the global `look.mown`, so it showed on greens and fairways in a field that also has rough. | It is left off where the species is mown: tip `cut` or `square`, or, while `look.mown` is on, a species the roller lays over (`lay > 0`). | `test/wgsl.test.ts` checks the generated fade reads the species' tip and lay. |
| grass | A host reported that the distant hex-tiling path pushed `groundShade` past 16 textures. Hex tiling adds no binding (its taps share the ground picture's). The growth came from `speciesMap`, one texture per four species. | `speciesMap` is one array texture, one binding at any species count. The README lists what `groundShade` binds and how to turn the distance features off. | `test/wgsl.test.ts` pins `groundShade` at 4 textures and 4 samplers for 3 and 16 species, hex tiling on and off (it was 8 and 8 at 16 species). |

Changed on purpose:

- **Grass, mown rough.** A cut species such as "Rough (rye and bluegrass)" no longer gets the wild mottling, and `look.mown` alone no longer thins the layer on unmown species.
- **Trees, shared bases.** One stand's `scans.base` no longer applies to stands made later without one. Use `setScanBase` for a default.

Results: typecheck, tests, and build pass for all five packages (flora 9, grass 28, rocks 8, trees 5,874, biome 55: 5,974 tests). `consumer-check` passes for grass, rocks, flora, and trees. In the built-in browser (hidden pane, so frame rates are throttled), the grass lab drew "A ball in the rough" near and overhead, and the biome lab reached its frame status for Woodland Meadow (950 trees, 13,679 flora) and Palm Lagoon (740 trees, 6,828 flora, water reflecting), all with no console errors.

Found and not fixed: `MORE_TURF.bermuda` has tip `point`, so its blades are drawn unmown although it is a mown turf; its `lay` keeps the wild layer off it while the field is mown.

### Grass tufts: the old defaults back (December 1, 2026)

A game reported unmown rough drawing as a flat carpet where the pinned grass (`ea0d1a6`) drew blades and clumps. The grass lab's Deep rough from the Standing view showed it too, both before and after phase 4, so it came in with the reviewed grass work. Setting the transition values back one group at a time found the cause:
- The tuft widths had become narrower (`tuftWidthScale` 2.4, `tuftMinWidth` 2.2 mm, `tuftWidenMax` 2.2, against 3.1, 5.5 mm and 3), so a thin-leaved rough's tufts left their ground showing.
- `tuftShadeMatch` 1 darkened the tufts' feet at the hand-over.
- `horizonLod` applied its narrower, feathered tufts at every distance.
- A later tuft start (2.6 m) and `unseenTufts` 0.85 flattened it a little more.

The fix:
- The tuft defaults are the values they replaced: 3.1, 5.5 mm, 3, a start at 1.5 m, `unseenTufts` 1, and `tuftShadeMatch` 0.
- The classic tuft width is the old formula again (`tuftWidth` is its CPU twin, tested against it).
- `horizonLod` feathers tufts only from half of `horizonStart` out.

The new leaf fade and `fineFlatten` defaults stay. With these defaults the lab's Deep rough has blades and clumps with the distance features on or off.

## Released: every version on npm (from December 1, 2026)

| Package | Published from | Tag | Tarball sha1 |
| --- | --- | --- | --- |
| `webgpu-grass@0.1.0` | `356aaeb` | `webgpu-grass@0.1.0` | `8511afa137c9256a21025f8ee015989a71c3deb6` |
| `webgpu-trees@0.1.0` | `356aaeb` | `webgpu-trees@0.1.0` | `ab2f4ebd81c1f3e7832c95bb469a5cba94c26d77` |
| `webgpu-rocks@0.1.0` | `0247ed6` | `webgpu-rocks@0.1.0` | `9d5bbdc2822347ce01ad716d8861d1bb43cac992` |
| `webgpu-flora@0.1.0` | `0247ed6` | `webgpu-flora@0.1.0` | `89011752e5294d9f7387a46be09f6eb59c699437` |
| `webgpu-rocks@0.2.0` | `18451e8` | `webgpu-rocks@0.2.0` | `bb9c2306f847502c640d2ed0ca993fe19c1f3a12` |
| `webgpu-flora@0.2.0` | `18451e8` | `webgpu-flora@0.2.0` | `3b3f0037e63a430cb01cd9e25415d5a0dcda62ab` |
| `webgpu-grass@0.1.1` | `c5af556` | `webgpu-grass@0.1.1` | `fc22b7e253b67d3829557a6bd57a6ef1999f4ed5` |
| `webgpu-rocks@0.3.0` | `1b8ccd3` | `webgpu-rocks@0.3.0` | `3fde939061d263158e0e69280bd4dd9383aff564` |
| `webgpu-flora@0.3.0` | `1b8ccd3` | `webgpu-flora@0.3.0` | `3cbf803f9148b76619d39af1faf46582e52d4b1b` |
| `webgpu-flora@0.4.0` | `c2a18f7` | `webgpu-flora@0.4.0` | `5ea63a346026aca13b44c9460d546481be03858c` |
| `webgpu-biome@0.1.0` | `2bab5e8` | `webgpu-biome@0.1.0` | `7321ba59054901741a881aec8c0308fa16985d0a` |
| `webgpu-rocks@0.3.1` | `fbf2263` | `webgpu-rocks@0.3.1` | `0a111330792becc7bb104f7a5204297789c1304d` |
| `webgpu-trees@0.2.0` | `fbf2263` | `webgpu-trees@0.2.0` | `55188931d22cb5e5ae6358eb4c4facaa15dfdc38` |
| `webgpu-biome@0.1.1` | `ad2aa34` | `webgpu-biome@0.1.1` | `96b5831a9ce29e683529dd93c5b352983cc9b441` |
| `webgpu-grass@0.1.2` | `b564c45` | `webgpu-grass@0.1.2` | `995063040dd7e6f125eec4f56651de209f749829` |
| `webgpu-grass@0.1.3` | `52d840c` | `webgpu-grass@0.1.3` | `19bfb25162df5727d2ff664e49ed873f808c1ac6` |
| `webgpu-grass@0.1.4` | `10a0a08` | `webgpu-grass@0.1.4` | `05ddab5176458a0980bb462171403d00d3659248` |
| `webgpu-trees@0.2.1` | `10a0a08` | `webgpu-trees@0.2.1` | `7bb2b256778251c2c76fc499b94953bc2d1d8d8a` |
| `webgpu-grass@0.1.6` | `3b968f8` | `webgpu-grass@0.1.6` | `d6c71222dd0bf935cb31ebf8eba672d55815767b` |
| `webgpu-trees@0.2.2` | `5e2827d` | `webgpu-trees@0.2.2` | `c237c2820e12eb71ec7cac1c534394da6b3526ec` |

Each tarball on npm matches a `pnpm pack` of its tagged commit, byte for byte. All runtime pictures are CC0 (trees: `assets/SOURCES.md`; rocks and flora: `ASSETS.md`). A game (worldgolf) installs grass and trees from npm and passes its own build and tests on them.

## Rocks and flora on their own (masterplan step 4, first part)

- **Placing by hand.** `packRocks` and `packFlora` turn named fields (`x`, `z`, `species`, `scale`, `yaw`, `seed`, and for rocks `sink`) into the packed rows the engines take; `readRock` and `readFlora` read them back. Given the host's ground, `packRocks` seats a stone on a slope exactly as `scatterRocks` does: same height and same added size, tested against scattered stones. The packed path is unchanged.
- **Scan texture lifetime.** The decoded scan pixels are kept for the page. The GPU textures made from them are shared by every rocks or flora instance (and biome's ground, through `acquireRockScanArrays`). The last holder to be disposed disposes them; a later instance makes them again without fetching. Placeholders are disposed once, and `dispose()` can be called twice. Tests in each package mock the image APIs and count every texture's disposals.
- **First scenes.** `examples/rock-on-slope` and `examples/ferns-on-a-bank` use the helpers and read their settings from the page address (`?scale=1.6&yaw=2&sink=0.2&wet=0.8`; `?size=1.5&day=290&wind=7&only=1`). Each package README opens with a "Your first rock" or "Your first plant" walkthrough and a table of placement fields.
- **Real-device check.** Both examples, built from the packed tarballs, take `?cycle=N`: dispose and remake the set N times and record `renderer.info.memory` after each. On this Mac (Apple metal-3, browser pane), 12 cycles each: rocks held 3 geometries and 4 textures throughout; flora held 6 geometries and 4 textures throughout. No console errors.
- **Versions.** `webgpu-rocks` and `webgpu-flora` 0.2.0 are on npm (December 1, 2026); both install from the registry into their examples, type-check and build.

## Rock and flora labs (masterplan step 4, second part, December 1, 2026)

- **One validator per package.** `parseRockSpecies` and `parseFloraSpecies` read a preset (one species or a list) from an explicit rules table (`ROCK_SPECIES_RULES`, `FLORA_SPECIES_RULES`; a field added to the species type that is not in the table fails to compile). Every setting is required and range-checked, ids must differ, and unknown settings are refused. The lab's import, the MCP tools, and the labs' dev-server bridges all use it. Tests: every shipped species round-trips alone, as a list and through JSON; 17 and 18 malformed presets are refused with their reason; a 4,000-case seeded fuzz where every accepted preset is within its rules and packs finite rows. Flora's `pinnate` turned out to be a 0..2 code (hart's-tongue uses 2, an undivided strap frond); its doc said 0 or 1.
- **The labs.** `pnpm lab:rocks` (5176) and `pnpm lab:flora` (5177) start each package's own Vite lab. Both have a species picker (shipped species by form, plus imported ones), a control for every setting (tests check none is missing), the reference plate, a scale reference, preset export, copy, file import and pasted-text import, and the state in the page address. Rocks: near, distant (half the draw distance) and telephoto (the distant camera zoomed to the near framing) views; low, high, backlit and overcast light; flat ground or a 20° slope (stones seated with `packRocks`); one stone or a group; wetness, moss, lichen and snow. A 1.75 m figure and a 2 m pole in 0.5 m bands stand level with the stone. Flora: one plant, a patch, or the plant on four days of its season mode, labelled; four lights; day and wind. A 1 m rule in 10 cm bands and the figure. Brackets and epiphytes are shown on a trunk.
- **Shared studio transport** (`tooling/studio/`): the Vite bridge (`/__mcp/status|state|push|capture|capture-reply`, with the package's validator on push and capture), the lab client, posting to a lab only if its status names the package, the MCP protocol core, the form builder, and the labs' stylesheet. Trees, grass and biome keep their own copies of the bridge for now. A capture draws its own frames instead of waiting for animation frames, so it works in a tab out of view (the browser pane was hidden for these checks).
- **MCP studios.** `packages/rocks/mcp/server.mjs` and `packages/flora/mcp/server.mjs` (in `.mcp.json`): list, get, validate, preview and capture. A preset is checked before it is sent; a lab that names another project is skipped. Tests use a fake set of labs; end to end, an edited basalt preset was validated, shown and captured in the live rock lab, and a malformed one was refused before reaching it.
- **No leak from rebuilding.** Each edit disposes the lab's set and makes a new one. Three rounds of switching between four species (and, in flora, between views, including the four-set seasons view) left the renderer at the same counts after every round: rocks 6 geometries and 4 textures, flora 10 and 4.
- **Reference plates** moved from `packages/biome/lab/references/{rocks,flora}` to `packages/{rocks,flora}/lab/references`; biome's lab and gallery read them from there. Their tests moved to the packages.
- **Versions.** `webgpu-rocks` and `webgpu-flora` 0.3.0 are on npm (December 1, 2026, from `1b8ccd3`, with the stone look fixes below). The plates and labs are not in the tarballs.

Compared with their plates in the labs (this Mac, Apple metal-3, captured through the MCP studios), as the masterplan asks. Follow-up work, also in each package README's known gaps:

| Species | What the lab shows | What the plate shows |
| --- | --- | --- |
| Granite erratic | A rounded boulder, mostly moss-green on top at the default `moss` 1 (fixed, below) | Bare grey granite with lichen and a little moss |
| Alpine schist crag, columnar basalt crag | Rounded, moss-topped domes (fixed, below) | Vertical faces with foliation; columns |
| River cobbles | Green pads: the ground collar paints everything within 0.38 m of the ground moss-green, whatever `moss` is set to (fixed, below) | Grey, water-worn stones |
| Lady fern | Reads as a fern; turns in October; but 38-60% of its size stays up all winter, with a jump on January 1 (the `deciduous` mode, shared with bilberry, foxglove and cloudberry) (fixed, below) | Dies back to the crown |
| Common heather | In full bloom the whole cushion is an even lavender (fixed, below) | Green shoots with pink-purple spikes |
| Chanterelle, fly agaric | None in April, a few in June, a flush in September | (matches) |

## Composition examples (masterplan step 5, December 1, 2026)

Three examples compose the libraries the way an outside project would, each with its own manifest, installed from packed tarballs by `pnpm consumer:<example>` (the check now packs every library an example uses and runs its per-package checks for each):

| Example | Libraries | What it shows | Checked in the browser (this Mac, Apple metal-3) |
| --- | --- | --- | --- |
| `grass-under-trees` | trees, grass | `trees.bakeShade` + `trees.sunAt` as grass's `world.sun` and the host ground's shade; one sun, rebaked when it moves a degree | Shade on vs `?shade=0` from above: the path and rough darken under and beyond the crowns |
| `ferns-around-an-outcrop` | rocks, flora | `rockCoverGrid` and `haloGrid` in a flora site sampler; ground tinted by the halo | 2,423 plants: 0 on rock and 30% of ferns in the halo; `?cover=0` 38 on rock; `?halo=0` 2% in the halo |
| `woodland-by-hand` | all four | One terrain, sun, camera and frame loop, built in the order a host follows: trees, rocks, flora (canopy, cover, halo, turf suppression), grass map, ground | 7 trees, 11 rocks, 4,476 plants, no console errors |

The workspace README has a reading order (one library, two, all four, then a biome recipe); biome's README and each package README link to it. The grass-patch example's comment named its species rows wrongly (rows 2 and 4 are "Rough" and "Fescue in seed"); the new examples look rows up by name.

**Grass frustum cull (0.1.1, published 2026-12-01 from `c5af556`).** The cull's spheres sat at half a plant's mean height with a radius of 1.25 times it, while a blade can reach about 2.4 times the mean (seeding rough) to 3.4 times (a mown sward's leaves past the cut). Seed stems leaning into the picture from plants just outside it were culled: the game's 15 single pixels along straight lines. The spheres are now round each root, as wide as `plantReach` (the product of the compute pass's height factors at their most), for both the coarse and the tight test. In the grass lab's Deep rough from the Standing view, culling keeps 13.3k plants where it kept 12.9k (40.7k unculled). In the game (0.1.1 from npm, tarball sha1 matching; 37 views at 960×600, each variant on its own page): culls on against off differ by at most 3 of 255 per pixel, inside the 7 two culls-off pages differ by; the culls keep 38% of 1.83M plants; at the view that showed the 15 pixels, 0.1.1 draws 8,534 plants where 0.1.0 drew 8,463; the first tee costs 6.08 ms against 0.1.0's 6.04 (culls off 9.6). The 15 pixels did not reproduce with 0.1.0 by that method either, so the check shows 0.1.1 hides nothing and costs nothing, not that it removed them.

## The stone look (December 1, 2026)

Fixes for the three rock shortcomings the labs found, in `webgpu-rocks` 0.3.0 (published December 1, 2026):

- **Moss coverage.** `mossAffinity × environment.moss` now sets the threshold that a place's moss priority (broad patches, pockets, shaded north ledges) must reach, instead of how strongly moss blends over a surface that nearly all passed a fixed threshold. The scans' fine relief only roughens the edge, so partial cover is patches, not specks, and the scan's moss is a little desaturated (it read lime in full sun). Granite erratic (affinity 0.65): moss in pockets and on the shaded side; mossy woodland boulder (0.95): mossed along its top; river cobbles (0.5): a few flecks.
- **Ground collar.** At most a fifth of the stone's drawn height (0.03 to 0.38 m, the height carried to the fragment stage in the normal varying's w), with its contact shade scaled to match, and soil-coloured unless moss is about. River cobbles now read as grey stones.
- **Crags.** The cliff form is a superellipsoid (boxy in plan, near-vertical sides), stepped back in bedding benches, cut by vertical clefts, and faceted by near-vertical joint planes; its crest stays level along the crag (it fell away to one end when the joints were allowed to tilt). Basalt crags draw columnar joints from a cellular pattern in plan, about 0.55 m across. `test/rocks.test.ts` checks the crest (level within 0.25 of the form's height over its middle eight tenths, and above 0.8) and that over half the mid-height surface is near-vertical: the old dome fails all three (crest 0.66 to 0.98, 38% steep).
- **Unchanged:** the CPU placements (`pnpm reference:scenes --check` matches), stone sizes, the depth hulls' transform. The biome lab's Woodland Meadow and Montane Crags (1,200 rocks) draw with no console errors.

## Heather and ferns (December 1, 2026)

Fixes for the two flora shortcomings, in `webgpu-flora` 0.4.0 (published December 1, 2026):

- **Heather bloom.** A shoot's bloom (scanned and drawn looks alike) is now limited to the upper part of the shoot (`uv.y` 0.42 to 0.82) on the outer shoots of the cushion (`part.y` 0.3 to 0.78), with a firmer bud threshold on the scan's bud channel and a lighter tint (0.7, was 0.76). Common and bell heather now show green shoots under pink-purple spikes; a patch reads dusky purple from above.
- **A `herbaceous` season mode** (code 5, CPU and GPU) for lady fern, royal fern and bracken: unfurling from late April (day 95 to 140), turning from September (250 to 290), collapsing by late November (285 to 325) to 12% of their height, brown, until spring. It has no bloom; ferns did not use it.
- **`deciduous` through the new year.** It kept 60% of its size and a full autumn turn on December 31, then 38% and green on January 1. It now goes back to 38% by late November and stays turned until it leafs out. `test/flora.test.ts` checks that no mode jumps between December 31 and January 1 (deciduous failed it on both size and colour).
- The flora lab's seasons view shows the new mode's four days (dead fronds, unfurling, summer, dying back); bilberry's four days were checked on the GPU against the CPU curve.

## Biome as a package (masterplan step 6, December 1, 2026)

- **Packaging.** `webgpu-biome` 0.1.0 builds to `lib/` (`tsconfig.lib.json`, `build:lib`, `prepack`) and publishes `lib/`, README and LICENSE, like the libraries. It depends on them through `workspace:^`, which a pack turns into `^0.1.1` (grass), `^0.1.0` (trees), `^0.3.0` (rocks) and `^0.4.0` (flora). It ships no pictures of its own: its ground uses the rock scans through `acquireRockScanArrays`.
- **Its public face.** Biome no longer re-exports the libraries' functions and catalogues (it re-exported most of the rocks, flora and trees APIs). It exports its own API and, as types only, the 21 library types its declarations name (`Trees`, `TreeLook`, `OcclusionMode`, `Rocks`, `Flora`, `Grass`, `Species as GrassSpecies`, ...), so a host with biome alone can name them. `test/boundary.test.mjs` checks that biome exports no library value and that every library type its sources name in their API is exported (removing `Trees` from the index fails it). The lab and tests import the libraries directly.
- **The last composition example.** `examples/woodland-by-recipe` installs `webgpu-biome` alone and draws Woodland Meadow from one `createBiome()` call; its README maps each recipe field to the woodland-by-hand step it replaces. Built from the packs: 720 trees, 242 rocks, 13,635 plants (`side` 240); felling three trees gives 717 trees and 13,665 plants (nurse logs, fungi, foxgloves), and restoring the snapshot gives 720 and 13,635 again. Photographs loaded, no console errors.
- **Packed installs.** `pnpm consumer:biome` packs biome and its four libraries, installs only biome (the libraries pinned to their packs with overrides in the app's `pnpm-workspace.yaml`), and runs every check on all five packages: 47 pass. `node tooling/consumer-check.mjs biome --libs-from-npm` takes the libraries from npm: all four came from npm, every check passes. The check now writes `minimumReleaseAge: 0` into the app, so a library released the same day installs. All eight consumer checks pass.
- **Released.** `webgpu-biome` 0.1.0 is on npm (December 1, 2026, from `2bab5e8`; staged by npm for review, then live), depending on `^0.4.0` flora, `^0.1.1` grass, `^0.3.0` rocks and `^0.1.0` trees. Its tarball matches a pack of that commit byte for byte. examples/woodland-by-recipe, installed with nothing but npm (biome 0.1.0, grass 0.1.1, trees 0.1.0, rocks 0.3.0, flora 0.4.0), type-checks, builds with its 210 pictures, and in the browser draws 720 trees, 242 rocks and 13,635 plants with photographs and no console errors, fells three trees (717, 13,665) and restores the snapshot (720, 13,635). The first publish attempt timed out at npm's sign-in and published nothing.
- **Release.** `pnpm release` handles biome last: it refuses to publish while a library version biome depends on is not on npm, and runs biome's packed-install check against the published libraries.
- **Six recipes in the lab** (this Mac, Apple metal-3, pane visible; near is `view=floor`, distant is `view=vista`), all with no console errors:

| Recipe | Rocks | Trees | Flora | fps near / distant |
| --- | --- | --- | --- | --- |
| Woodland Meadow | 431 | 950 | 13,679 | 71 / 56 |
| Danish Coastal Heath | 370 | 700 | 17,568 | 120 / 110 |
| Montane Valley & Crags | 1,200 | 711 | 10,929 | 86 / 69 |
| Mediterranean Karst | 1,550 | 720 | 9,548 | 90 / 64 |
| Boreal Taiga | 894 | 1,050 | 14,918 | (near view slow to start; not timed) / 74 |
| Palm Lagoon | 437 | 740 | 6,828 | 93 / 83 |

Woodland Meadow and Palm Lagoon match the counts recorded at the migration exactly (the only two recorded then). Mediterranean Karst's limestone crags read as pale stepped ledges in the new crag form.

**The dark Montane crags (investigated after the release; fixed in `webgpu-rocks` 0.3.1 and `webgpu-biome` 0.1.1, both released December 1, 2026).** Tinting the basalt layer red in the shader showed the near-black stones were all columnar basalt crags. Three causes, measured:

- **The basalt scan.** Generated "charcoal-black": mean linear luminance 0.020 (granite 0.376, schist 0.114, sandstone 0.207, limestone 0.588), 10th to 90th percentile 0.002 to 0.043 (21×, schist 2.5×). The shader's match to the species colour cannot lift a texel below its floor, and the mipmaps (averaged in sRGB) are darker still. The scan build now tones basalt (`ROCK_TONE`: mean 0.08, contrast exponent 0.5; result mean 0.078, 3.4×); its relief map is byte-identical. The columnar basalt crag's colour goes from `#424240` (0.054) to `#5b5a56` (0.10), basalt's real reflectance. And the shader lifts any scan darker on average than its species' colour to it, from each layer's mean measured when the scans are decoded (`scanMeanLuminance`, `RockScanArrays.meanLuminance`): basalt 0.0204 measured in the page before the toning. In the unlit colour, basalt went from about a third of the schist beside it to about two thirds.
- **A biome shadow bug.** The baked sun map stamped each solid rock's cast shadow from inside its own footprint, and the rock's surface samples that map at its own position: every rock outside the near shadow cascade (~40 m) stood in its own shadow, at most 16 to 23% sun. Now a rock does not shade its own footprint; its shadow on the ground beyond, other rocks' shadows on it and the terrain's stay. `test/aaa-world.test.ts` checks both (without the fix, the footprint reads 58 of 255). In this view, distant stones are 20 to 30% brighter; near ones (inside the cascade, which tests real depth) are unchanged.
- **The view.** The vista looks roughly toward a low morning sun (21.6°), so the faces it shows are the shade side: with the fixes the schist there reads about 25 of 255 against lit grass at about 60, which is what a shaded face looks like, not a fault. From the Wood Edge view the same crags show sunlit grey faces. Rock fill light in shade is unchanged; if it should be brighter, that is a look decision for biome's lighting, not a fix.

The crag form also reads as rounded blocks there, a little regular at that distance.

## Three tree species for the game's courses (December 1, 2026)

The game (worldgolf) keeps each course's species to what is known to stand there and asks for what the library cannot draw. `webgpu-trees` 0.2.0 (released December 1, 2026) adds them at the end of `MORE_SPECIES`, so every existing species keeps its index:

| Species | Asked for | Source of the row | Wears for now |
| --- | --- | --- | --- |
| Southern magnolia (*Magnolia grandiflora*), evergreen | Riviera (named by Golf Digest as part of its planting) | UF/IFAS ST-371: 60–80 ft, 30–40 ft across, dense pyramidal to oval, low-branched | the beech's bark and leaves (leaves at 18 cm, narrower) |
| American sweetgum (*Liquidambar styraciflua*), red-purple in autumn | Riviera (likewise) | UF/IFAS ST-358: 60–75 ft, 40–50 ft across, pyramidal on a central leader, oval with age | the willow's furrowed bark, the palmate maple leaves |
| Leyland cypress (*× Cuprocyparis leylandii*), evergreen | Torrey Pines South (one tree at the 14th in 1987, one source, unconfirmed) | RHS: over 12 m, 4–8 m across, dense columnar to narrowly conical | the Monterey cypress's bark (its parent), the western red cedar's flat scale-leaf sprays |

Each bark and leaf set they borrow lists them among its wearers (`recipe.mjs`, `assets/scans.json`, `assets/SOURCES.md`; `test/sprays.test.ts` requires it). In the tree lab's gallery (real look) all three grow and draw with no console errors: the magnolia a dense dark oval-pyramid, the sweetgum a lighter pyramidal oval on a straight leader, the Leyland cypress a dense narrow column-cone. Their own pictures are to be made in Antigravity from the prompts added to `tools/ai-textures/PROMPTS.md` (magnolia bark, leaves and a sprig in flower; sweetgum bark and leaves; Leyland cypress bark and spray only if needed), then wired into `recipe.mjs` and built. Biome's sandbox note about a 64-row species limit was stale (species data is a storage buffer); biome's tests pass with 55 species.

**Their own pictures (same day).** The owner generated the magnolia's and sweetgum's pictures with Gemini in the browser, one prompt for all five run twice (bark, leaves and a sprig in flower for the magnolia; bark and leaves for the sweetgum), 1024 px JPEG, kept as `real-*-1`/`-2` in the trees checkout's `tools/ai-textures/raw/`. Built with `node tools/scans/build.mjs <raw> --only bark:magnolia,bark:sweetgum,leaves:magnolia,leaves:sweetgum`: each leaf set takes its best eight leaves from both runs (three of the magnolia's eight show the rusty underside); each bark is from its first run, the second kept as a spare. The magnolia bark's flaking patch at its foot repeated as a band every 60 cm up the trunk, so the build's crop gained a vertical position (`crop.y`, default the centre, so every other set builds as before) and the magnolia's is cut from its smooth, lichened upper part. The two species now wear their own sets (`magnolia`, `sweetgum`) and are off the borrowed beech, willow and maple sets. In the gallery: under the magnolia, big dark glossy elliptic leaves on smooth grey limbs; under the sweetgum, star-shaped leaves against the sky on furrowed bark; at day 300 the sweetgum is deep red, its crown already thinning (the shared leaf-fall timing; real sweetgums often hold into November). Not done: the magnolia's flowers (its sprig, two variations, would tile as every card); the Leyland cypress's own pictures.


**Released (December 1, 2026).** `webgpu-rocks` 0.3.1 and `webgpu-trees` 0.2.0 from `fbf2263`, then `webgpu-biome` 0.1.1 from `ad2aa34` (biome's files are the same in both commits), depending on `^0.4.0` flora, `^0.1.1` grass, `^0.3.1` rocks and `^0.2.0` trees. Each tarball matches a pack of its commit byte for byte. npm staged rocks and trees for review before they went live. The first rocks attempt was refused with a 404 because the npm sign-in had expired (`pnpm login` fixed it), and the first biome attempt timed out at the sign-in; neither published anything.

## Carrying grass's ground layers over (December 1, 2026)

The game makes a new grass for each hole and bakes each species' ground layer again, so the first frames of every hole show flat ground that then jumps to the relief. `webgpu-grass` adds `groundLayer(row)`, a copy of a species' layer as the grass keeps it, and `setGroundLayer(row, pixels)`, which puts one in at once with nothing read back from the card. `GROUND_LAYER_SIZE` (1,024) is exported. The README's "Carrying the ground over" documents what the bake reads, measured in the grass lab by baking a row again under each change and comparing bytes:

- changes the layer: the species and its row (which seeds where the leaves lie), the leaf picture, `environment.sunTint` (halved, the layer is a fifth darker), `shadeTint` and `sun` (near the horizon, 2%), `look.brightest`, `look.depth` and `style`;
- does not: `look.strains`, `drought`, `mown`, `wet` and the other `look` fields, the wind and the time; a bake repeated with nothing changed is the same bytes.

In the lab with no wind, a frame drawn with carried layers is within 5 of one with freshly baked layers (as one frame is of the next); without layers, 39.6% of pixels are off by more than 8. `test/ground-layer.test.ts` covers the round trip between two grasses, a row the new grass has not yet made room for, `Uint8ClampedArray` input, `null`, and refused sizes and rows. The game changes the light and the species' colours per hole, so it puts the carried layers in before the first frame and bakes every row again behind them. Released as `webgpu-grass` 0.1.2 (December 1, 2026, from `b564c45`; staged by npm for review, then live), a patch so that biome 0.1.1's `^0.1.1` and the game's pin take it. Its tarball matches a pack of that commit byte for byte.

**Scoped release checks.** `pnpm release --only <packages>` now typechecks, tests and builds only those packages and the ones that depend on them (any library brings biome along); a plain `pnpm release` still checks the whole workspace. Releasing grass this way checked grass and biome in 78 s.

**In the game (December 1, 2026).** The game took grass 0.1.2 (its `ccb541c`): it reads the layers from the old grass as it is cleared, sets them into the new one before its first frame wherever the row's species is the same but for its colour, and bakes every row again behind them. Its measurements (course c08, weather off, 960×600, pane hidden; pixels off by more than 8 from the settled picture, the largest difference in brackets, frame by frame):

| Case | Without the layers carried | Carried |
| --- | --- | --- |
| The same hole loaded again, 1st tee | 200,167 (85), 973 (35), 0 | 14 (24) on the first frame, as two takes of the settled picture differ |
| The same hole again, rough from eye height | 94,072 (34) for three frames | 0 |
| 1st hole to 2nd, its tee (a real change; all ten rows carried) | 146,869 (59), 13,294 (39), 0 | 30,442 (76), 3,793 (47), 0 |

What is left on a real change is not the ground layers: something else of a newly loaded hole is two frames late, on the game's side. Frame time at c08's tee: 6.69 ms with 0.1.1, 6.92 with 0.1.2, 6.88 with 0.1.1 again (hidden pane, so not what a player sees); the picture within 1 of 255.

Two things the owner noticed in play, recorded as known gaps, not yet asked for: a ball can lie inside a tree's surface roots, which no host option can leave out or shorten, and a root can cross a cart path (trees README, "Left out, for now"); and only grass's fine leaves are kept out of a thing, so tufts can show through a ball (grass README, "What it does not do yet"; a code reading, not yet matched to a picture).

## GitHub Actions CI (December 1, 2026)

Added [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) to run on standard `ubuntu-latest` runners for every push to `main` and pull request, with concurrency cancelling superseded runs on the same ref: `pnpm install --frozen-lockfile` (Node from `.node-version`, `pnpm` from `packageManager`), `pnpm check`, `pnpm reference:scenes --check docs/reference-scenes.json`, `pnpm consumer:woodland-by-hand`, and `pnpm consumer:biome`.

Verified the full CI command set locally on this machine (`darwin-arm64`, Node `v22.20.0`, pnpm `12.14.0`):

- `pnpm check`: 5 of 5 typechecks (`tsc --noEmit`) passed; 6,393 of 6,393 Node tests passed (flora 47, grass 36, rocks 44, trees 6,212, biome 54); 5 of 5 production lab builds (`vite build`) passed.
- `pnpm reference:scenes --check docs/reference-scenes.json`: matched recorded digests (`0` turf cells changed across snapshot round trip in both `woodlandMeadow` and `palmLagoon`).
- `consumer-check.mjs woodland-by-hand` and `consumer-check.mjs biome`: all checks passed (4-library and biome-only packed installs outside the workspace, single `three` instance, 218 runtime assets emitted, zero workspace path leaks).

A live GitHub Actions run has not been observed yet until pushed to `origin/main`, and WebGPU shader/rendering checks remain local.

## Shared studio bridge across all five labs (December 1, 2026)

Moved `webgpu-trees`, `webgpu-grass`, and `webgpu-biome` onto `tooling/studio/` alongside `webgpu-rocks` and `webgpu-flora`, removing the three duplicate `mcp/protocol.ts` files and the per-package Vite/HMR bridge copies:

- **`tooling/studio/protocol.ts`**: Added MCP `registerResource`, `listResources`, `resources/list`, and `resources/read` (advertising `resources` capability when registered, used by `webgpu-trees`) while keeping the module pure Web APIs.
- **`tooling/studio/bridge.ts`**: Added `stateStore` (`defaultStateStore`, `packages/trees/lab/bridge-state.ts`, and `packages/biome/lab/bridge-state.ts`) and `postRoutes` (`/__mcp/snapshot` for biome) so `trees`, `grass` (validating pushed `species` with `checkSpecies`), `rocks`, `flora`, and `biome` all run on `studioBridge`.
- **`tooling/studio/lab-client.ts` and lab pages**: Added `seq` propagation and `onCatchUp` to `connectStudio` for biome's ordered command replay, switched `trees`, `grass`, and `biome` captures from `setTimeout` to `yieldToPage()` frame pumping so background tabs render reliably, and exposed `window.__biomeLab` on biome's lab page.

Verified on this machine (`darwin-arm64`, Node `v22.20.0`, pnpm `12.14.0`):

- **Stdio MCP smoke check**: All 5 `packages/*/mcp/server.mjs` processes started over stdio and answered `initialize` and `tools/list` (`trees` 8 tools + 3 resources, `grass` 6 tools, `rocks` 5 tools, `flora` 5 tools, `biome` 10 tools).
- **`pnpm check`**: 5 of 5 typechecks (`tsc --noEmit`) passed; **6,395 of 6,395** Node tests passed (flora 47, grass 36, rocks 44, trees 6,213 including `createTreeBridgeState`, biome 55 including HTTP `studioBridge` round-trip); 5 of 5 production lab builds (`vite build`) passed.
- **`pnpm reference:scenes --check docs/reference-scenes.json`**: Matched recorded digests (`0` turf cells changed across snapshot round trip).

## 2026-12-01 — WebGPU visual, frame-time, and memory acceptance baseline (`docs/acceptance/baseline.json`)

Added a local CDP WebGPU acceptance runner (`tooling/acceptance.mjs`, `pnpm acceptance` / `pnpm acceptance:record`) and CI baseline-integrity test (`packages/biome/test/acceptance-baseline.test.mjs`). Recorded and verified on `Apple M3 Max` (`64` GB, `macOS 27.2.1`), `Node v22.20.0`, `Chrome/158.0.8127.38` (`apple` / `metal-3` adapter, `1280x960` `visible` window):

- **Deterministic capture setup:** Standalone examples (`examples/{one-tree,grass-patch,rock-on-slope,ferns-on-a-bank}`) accept `?t=0` and expose `globalThis.__demo`; `packages/biome/lab/main.ts` accepts `?paused=1` and exposes `window.__biomeLab` (`settleAndCapture`, `measureGpuFrames`, `applyViewPose`, `setPaused`) so biome views capture at `t=0` before wall-clock `requestAnimationFrame` frames advance running grass wind phases (`uGust` / `uPhase`).
- **Calibrated repeat-run noise (`acceptance:record`):** `maxMeanAbsDiff: 1.5`, `maxOffByMoreThan8Pct: 1` (measured across reloads: `demo-grass` mean `0` / max channel `1` / `>8`: `0%`; `woodlandMeadow-floor` mean `0` / max channel `7` / `>8`: `0%`; `palmLagoon-vista` mean `0` / max channel `0` / `>8`: `0%`).
- **4 packed standalone demos (`640x480` PNG + `--check` diff & visible `rAF`):**
  - `one-tree` (`webgpu-trees`): recorded `120` fps (median `8.3` ms, p95 `9.1` ms); `--check` `120.1` fps, diff mean `0` (`>8`: `0%`).
  - `grass-patch` (`webgpu-grass`): recorded `120` fps (median `8.3` ms, p95 `8.8` ms); `--check` `120.2` fps, diff mean `0` (`>8`: `0%`).
  - `rock-on-slope` (`webgpu-rocks`): recorded `120` fps (median `8.3` ms, p95 `9.2` ms); `--check` `119.8` fps, diff mean `0` (`>8`: `0%`).
  - `ferns-on-a-bank` (`webgpu-flora`): recorded `120` fps (median `8.3` ms, p95 `9.2` ms); `--check` `120` fps, diff mean `0` (`>8`: `0%`).
- **6 biome recipes (`640x480` PNGs at `floor` + `vista`, counts, GPU mean / median, visible `rAF`, `--check`):**
  - `woodlandMeadow` (rocks `431`, trees `950`, flora `13,679`): `floor` gpu `17.21` ms (median `16.9`), raf `75.8` fps (`--check`: gpu `17.2` ms, raf `71.3` fps, diff `0`); `vista` gpu `20.23` ms (median `18`), raf `52.6` fps (`--check`: gpu `20.09` ms, raf `49.5` fps, diff `0`).
  - `danishCoastalHeath` (rocks `370`, trees `700`, flora `17,568`): `floor` gpu `9.2` ms (median `9.3`), raf `120` fps (`--check`: gpu `9.39` ms, raf `120` fps, diff `0`); `vista` gpu `10.82` ms (median `10.6`), raf `120` fps (`--check`: gpu `11.2` ms, raf `114.3` fps, diff `0`).
  - `montaneValley` (rocks `1,200`, trees `711`, flora `10,929`): `floor` gpu `13.29` ms (median `13.1`), raf `105.9` fps (`--check`: gpu `13.93` ms, raf `82.8` fps, diff `0`); `vista` gpu `16.17` ms (median `16.7`), raf `73.5` fps (`--check`: gpu `17.91` ms, raf `72` fps, diff `0`).
  - `mediterraneanKarst` (rocks `1,550`, trees `720`, flora `9,548`): `floor` gpu `11.41` ms (median `11.1`), raf `118` fps (`--check`: gpu `11.85` ms, raf `98.5` fps, diff `0`); `vista` gpu `18.32` ms (median `18.9`), raf `66` fps (`--check`: gpu `17.45` ms, raf `64.6` fps, diff `0`).
  - `borealTaiga` (rocks `894`, trees `1,050`, flora `14,918`): `floor` gpu `10.25` ms (median `9.9`), raf `120.2` fps (`--check`: gpu `9.97` ms, raf `120` fps, diff `0`); `vista` gpu `16.63` ms (median `16.7`), raf `80` fps (`--check`: gpu `15.56` ms, raf `76.6` fps, diff `0`).
  - `palmLagoon` (rocks `437`, trees `740`, flora `6,828`): `floor` gpu `11.83` ms (median `11.4`), raf `120.1` fps (`--check`: gpu `11.94` ms, raf `98.6` fps, diff `0`); `vista` gpu `14.9` ms (median `14.2`), raf `87.8` fps (`--check`: gpu `13.75` ms, raf `88.9` fps, diff `0`).
- **Repeated load/dispose GPU resource leak checks (`?cycle=N`, zero console/GPU errors):**
  - `rocks` (`?cycle=6`): warmup `3` geo, `4` tex -> final `3` geo, `4` tex (`leaked: false`).
  - `flora` (`?cycle=6`): warmup `6` geo, `4` tex -> final `6` geo, `4` tex (`leaked: false`).
  - `trees` (`?cycle=6`): warmup `13` geo, `11` tex -> final `13` geo, `11` tex (`leaked: false`).
  - `grass` (`?cycle=6`): warmup `7` geo, `12` tex -> final `7` geo, `12` tex (`leaked: false`).
  - `biome` (`?side=120&edit=0&cycle=4`): warmup `33` geo, `36` tex -> final `33` geo, `36` tex (`leaked: false`).
- **`pnpm acceptance`**: Passed (`4` demos, `6` biomes × `2` views, `5` cycle checks, all `diff mean=0`).
- **`pnpm check`**: 5 of 5 typechecks (`tsc --noEmit`) passed; **6,396 of 6,396** Node tests passed (flora 47, grass 36, rocks 44, trees 6,213, biome 56 including `acceptance-baseline.test.mjs`); 5 of 5 production builds (`vite build`) passed.

## 2026-12-01 — `webgpu-grass@0.1.3`: spherical thing avoidance for tall leaning leaves

Fixed fine field leaves passing through spherical things (`Grass.setThings`) in tall grass (reported in Couch Golf Club's lie view at `0.1.2` across 3 of 3 deep rough spots; no public API changes):

- **Causes verified in `packages/grass/src/engine.ts`:** (1) `outOfThings(at)` only adjusted individual ring vertices (`FINE_RINGS` / 5-joint `Near` rings) and left plants rooted beside the sphere (`d > r`) untouched in `amongThings()`, so straight segments between consecutive ring vertices sliced through the sphere; (2) for unmown grass (`mown = 0`), `bladeTall` grew up to `1.5×` `tall` (or `1.2×` `seedStalk`) while `cutAt = 1`, growing straight through the underside of the sphere; (3) wind `freeOfThings` only sampled above `root` rather than along the leaning blade; (4) `bloomSites` did not test stalks/heads against active spheres. Tufts (`far`, `horizon`) keep ignoring things (`tuftMinDist` starts at `1.5 m`).
- **Fix (`packages/grass/src/things.ts`, `packages/grass/src/engine.ts`):** Added two-stage per-blade avoidance (`solveThingNode` parameterized `Fn`, early-out on enclosing sphere bound `uThingsBound`): (1) smooth cheek deflection of leaning blades around nearby spheres, and (2) two-pass exact polygonal ring-segment trimming (`segmentSphereCutNode`) inflated by cross-section half-width + fold + `2.2 mm` margin (`thingCut`), scaling `sEff = gy * thingCut` cleanly and skipping `bloomSites` stalks/heads intersecting spheres.
- **2048×1536 WebGPU front/back sphere verification (`Chrome/158.0.8127.38`, `Apple M3 Max`, `metal-3`):**
  - **Before (`0.1.2`):** `noGrass` `0` inside px; `doubleSphere` (`2×` radius control) `62,495 / 252,071` (`24.793%`); 9 of 9 spots on `10 cm` deep rough (underside `5.5 cm`, `fov = 22°`/`11°`) penetrated (`4,545–54,083` px, `6.238%–20.329%`), plus `rough-6cm` `3,509` px (`5.704%`) and `semi-rough-3cm` `155` px (`0.266%`).
  - **After (`0.1.3`):** `noGrass` `0` (`76,346` front/back px); `doubleSphere` `50,148 / 251,513` (`19.939%`); **0 inside pixels and 0 GPU errors across all 207 tested cases** (9/9 `10 cm` deep rough spots, `semi-rough-3cm`, `rough-6cm`, `deep-rough-10cm`, and 195 exhaustive cases across `near` on/off, stands `0.032–0.20 m`, sphere centres `0.021335–0.12 m`, `keepSeen` `0–1`, winds `3.5–9 m/s`, blooms on/off).
- **Frame time (`benchGpu` over 40 frames at `2048×1536` on `10 cm` deep rough):** `0.1.2` `7.74 ms` (`0` things, median `9.2`) / `7.88 ms` (`1` thing, median `9.1`); `0.1.3` `6.09 ms` (`0` things, median `6.9`) / `6.81 ms` (`1` thing, median `7.9`).
- **Unit & WGSL checks:** Added `packages/grass/test/things.test.ts` (8,000 random blades + away/miss invariance) and leaf-layer WGSL build + `textureSampleLevel === 4` assertion in `packages/grass/test/wgsl.test.ts`.

## 2026-12-01 — Selective acceptance targets & `webgpu-grass@0.1.4` rough-lie calibration

- **Selective acceptance runner (`tooling/acceptance.mjs`, `package.json`):** Added `--only` / positional targets (`grass`, `trees`, `rocks`, `flora`, `biome`, `demos`, `biomes`, `cycles`, `demo:<pkg>`, `cycle:<pkg>`, `<recipe>[/floor|/vista]`) and `--changed` auto-detection from git changes, alongside `pnpm acceptance:{grass,trees,rocks,flora,biome,changed}` scripts and partial `--record` merge into existing `docs/acceptance/baseline.json` (preserving unselected targets).
- **`webgpu-grass@0.1.4` (`packages/grass/src/{engine,field,things,index}.ts`):**
  - Exported `standTop(species)` and set `STAND_TOP = 1` (`archLiftFor`) so grass stands reach `Species.height` cleanly where seated lies expect cover (`thingMiddleFor(grassTall, radius, showing)`).
  - Replaced screen-space `keepSeen` height lowering with 3D perspective sight-wedge trimming (`segmentSightWindowCut`) so leaves already under the sight line stay untouched and plants are never cut below the sphere's underside (`y - r`), while matching requested `keepSeen` visible share `s` (0 when hidden in deep rough).
  - Updated affected grass-containing baseline PNGs (`demo-grass.png`, `mediterraneanKarst-floor.png`, `palmLagoon-floor.png`, `woodlandMeadow-floor.png`) and verified `pnpm acceptance:grass`.

## 2026-12-01 — `webgpu-trees@0.2.1`: host-supplied surface roots and Raile stump foot

- **API (`packages/trees/src/{roots,engine,index,variants,grow,palm,palmGeometry,geometry,tree}.ts`, `packages/biome/src/index.ts`):**
  - `ownRoots?: boolean | Uint8Array | readonly boolean[]` (`TreeInstance.ownRoots`, default `true`): omits library procedural surface roots (`rootLimb` wood) when `false`, and auto-suppresses procedural roots on any tree referenced in `roots` (restoring if cleared via `setRoots(null)`).
  - `TreeRoot` / `ROOT_STRIDE = 18` / `packRoots` / `TreesOptions.roots` / `Trees.setRoots`: draws 2–4 world `[x, y, z, radius]` spine points as instanced 3D tapered capsules with spherical joints, rounded `r_last` tip, `-35°..+215°` cross-section (`ROOT_SEG_ANGLE_STEPS = 20`, `ROOT_SEG_CAP_STEPS = 6`), and inward underground skirt using the owning tree's bark, tint, and light without reading `world.ground` or wind (zero compute/draw cost when empty).
  - `stump?: number | Float32Array` (`TreeInstance.stump`): widens trunked trees below `1.3716 m` inside Raile's (1982, USDA FS NC-224 eq. 2) upright axis-symmetric envelope `r(h) = trunkRadius * (1 + B * (1.3716 - h_c) / (h_c + 0.3048))` with single-stem variants, zero lean/wander below `max(1.3716, crownBase)`, `STUMP_FOOT_SIDES = 40`, and subtle bark fluting tucked strictly `0..5 mm` inside `r(h)` (`0 mm` outside). Shrubs (`architecture === "shrub"`) and `trunkRadius: NaN` trees keep no stump.
- **Verification:**
  - `pnpm --filter webgpu-trees typecheck && pnpm --filter webgpu-trees test`: **6,219 / 6,219 passed** (including exact `< 5 mm` triangle distance & `0.021335 m` sphere checks on 2/3/4-point sloped roots, Raile `0 mm` outside / `< 5 mm` inside checks, and `<= 8` storage-buffer WGSL checks across basic and scanned root pipelines).
  - Live Chrome WebGPU `0.021335 m` sphere contact check (`22°` FOV, `0.45 m`): **0.00%** occluded at contract surface (`root-flank-mid`, `root-joint`, `root-tip`, `stump-foot-0.35m`), and **1.43%–2.18%** clipped when nudged `5 mm` inward.
  - 1,000-tree course benchmark (Chrome WebGPU `1280×720`, 50 synced frames): default `0.2.0` `1811.5 ms` build (`48` variants), `3.0–3.1 ms/frame`; whole-forest `stump: 0.128, ownRoots: false` `1075.3 ms` build (`33` variants), `3.0–3.1 ms/frame`; `+ 1,000` host roots `3.0–3.3 ms/frame` (`+0.2–0.3 ms`); `+ 3,200` host roots `3.5–4.3 ms/frame` (`+0.5–1.3 ms`).
  - `pnpm check`, `pnpm consumer:trees`, and `pnpm acceptance:trees` (`one-tree` `120.2 fps`, `diff mean=0`, `?cycle=6` `13 geo, 11 tex`) all passed.

## 2026-12-01 — Unified UE 5.9 Dynamic Wind across `flora`, `trees`, `grass`, and `biome`

- **Post-release & CI wrap-up (`8295c4f`, tags on `10a0a08`):** Verified `webgpu-grass@0.1.4` (`05ddab5176458a0980bb462171403d00d3659248`) and `webgpu-trees@0.2.1` (`7bb2b256778251c2c76fc499b94953bc2d1d8d8a`) npm tarballs byte-for-byte against `pnpm pack` of `10a0a08`, pushed git tags `webgpu-grass@0.1.4` and `webgpu-trees@0.2.1`, added their SHA-1 rows above, and switched `.github/workflows/ci.yml` to `on: workflow_dispatch:`.
- **`webgpu-flora` (`packages/flora/src/{wind,geometry,engine,index}.ts`, `lab/main.ts`):**
  - Replaced linear vertex shear with UE 5.9-inspired Simulation Groups & procedural bone chains across all 7 archetypes (`aFloraPivot` `vec3` + `aFloraSkin` `vec4`, keeping `deadwood` & `bracket` strictly rigid `sParam = 0` and fitting hanging bell pendulums on `forb` racemes).
  - Implemented `windStepPass` two-layer Sway (2-substep underdamped spring-damper) + Flutter (Strouhal vortex) compute solver over a Shared Ambient Pool (`7 × 32` wave-phase slots) + Promoted Local-Force Pool (`256` hash-promoted slots with damped rebound), rotational vertex & normal skinning (`rotateByBendVecGpu`), `FloraWorld.windShelter?(xz)`, and `Flora.setForces(forces)` (`MAX_WIND_FORCES = 8`: `"radial" | "vortex" | "directional"`). Kept vertex inputs at `6` buffers and storage bindings at `4` (`<= 8` WebGPU limits).
- **`webgpu-trees` (`packages/trees/src/{wind,engine,index}.ts`):**
  - Added pipe-model Simulation Group derivation (`computeVariantWindRig`) from `GrownTree.skeleton` (`trunk` + coupled `limb`/`whip`/`frond` springs), `treePromotedReset` + `treeWindStep` packed into the tail of `treeFrameAttr` (**0 new vertex storage buffers**, preserving `<= 8` storage buffers across all looks & passes), length-preserving rotational `windAt` (holding `0` bend below `1.3716 m` when Raile `stump` is active), `TreeWorld.windShelter?(xz)`, and `Trees.setForces(forces)`.
- **`webgpu-grass` & `webgpu-biome` (`packages/grass/src/{wind,engine,index}.ts`, `packages/biome/src/{wind,engine,index}.ts`, `biome/lab/main.ts`):**
  - Unified the `2π`-periodic travelling gust spectrum (`GUST_ADVECT_RATE = 0.32`, bit-identical `evalGustEnvelopeCpu`/`evalWorldGustPhaseCpu`/`evalLocalForcesCpu` across `flora`, `trees`, `grass`), added stateful `uEffWind` smoothing, `WorldLight.windShelter?(xz)` (compute pass only, keeping `groundShade` at `4` textures / `4` samplers), and `Grass.setForces(forces)`.
  - Added `createBiomeWind` (`evalUnderstoryWindShelterCpu` combining canopy closure `0.32` attenuation with leeward slope shelter `0.48..1.0`), wired `windShelter` into `grass`, `flora`, and `trees`, and added `Biome.setForces(forces)` (re-exporting `WindForce` & `WindForceKind` from `packages/biome/src/index.ts`).
- **Verification:**
  - `pnpm check`: 5/5 typechecks, **6,421 / 6,421** Node tests passed (flora `53`, grass `46`, rocks `44`, trees `6,220`, biome `58`), and 5/5 production builds passed.
  - `pnpm reference:scenes --check docs/reference-scenes.json` and all 5 consumer checks (`consumer:flora`, `consumer:trees`, `consumer:grass`, `consumer:woodland-by-hand`, `consumer:biome`) passed.
  - Live Chrome WebGPU check (`flora` & `biome` labs, `0` WebGPU/console errors): at `wind = 9 m/s`, `heather` (`4458`/`4357`/`1819` px), `ladyFern` (`4211`/`4504`/`3288` px), and `foxglove` (`535`/`695`/`560` px) showed multi-frame animation while `nurseLog` at `12 m/s` showed **`0` changed pixels**; radial `setForces` on calm `ladyFern` patch deflected `14009` px and rebounded back to `383` px after clearing; `woodlandMeadow` GPU median was `22.95 ms` base vs `19.4 ms` with active vortex force.
  - Updated affected `t = 0` equilibrium baselines and verified `pnpm acceptance`: **All 4 demos (`diff mean=0`), 6 biomes × 2 views (`diff mean=0`, floor `9.28–16.21 ms`, vista `10.95–22.68 ms`), and all 5 `?cycle` checks (0 resource leaks) passed.**

## 2026-12-02 — `webgpu-trees@0.2.2`, `webgpu-grass@0.1.6`, two-tier headless acceptance, and 28 new tree scan sets

- **`webgpu-grass@0.1.6` (committed in sync with live npm `0.1.6`, sha1 `d6c71222dd0bf935cb31ebf8eba672d55815767b`):**
  - Added `Species.heightCap?: boolean` so species like close-cut turf treat `height` as a strict ceiling, plus staggered shoulder parting along `keepSeen` 3D sight corridors around spherical things (`packages/grass/src/{engine,mix,species,things}.ts`).
- **`webgpu-trees@0.2.2` (`packages/trees`):**
  - **Plain-number tree feet (`src/foot.ts`):** Added pure-CPU `footOf(species, instance, options?)`, `TreeFoot` (`TREE_FOOT_VERSION = 1`, `TREE_FOOT_HEIGHT = 1.4`), `packFoot` / `unpackFoot` / `packFeet` / `unpackFeet`, `speciesFootFacts` / `allSpeciesFootFacts`, analytical `evalStemCenter` / `evalStemRadiusAndGrad` / `evalStemSurfaceAndNormal` / `evalFootSignedDistance` / `wrapAnglePi`, `TreeInstance.foot`, `TreesOptions.feet`, and `Trees.feet`. Shader renders stored feet without regenerating and pins stems below `stem.top` against wind sway and terrain-drape shear; Rust reference collider documented in `packages/trees/README.md` (`test/foot.test.ts`: `<= 4.14 mm` worst surface error and `<= 2.77 mm` golf-ball contact delta across all 55 species).
  - **Hierarchical 3D `SO(3)` skeleton wind & species realism (`src/skeletonRig.ts`, `src/wind.ts`, `src/grow.ts`, `src/geometry.ts`, `src/species.ts`, `src/referenceCalibration.ts`):** Replaced 2D sway with coupled 3D rotational branch rigs + weeping pendulums, calibrated habits/silhouettes against `lab/references`, eliminated bare outer wire loops (`keepToOutline`, `IN_SPRAY`, `coverEnds`), added volumetric canopy self-shadowing and bough-underside AO, and exposed `calibrate_species` / `referenceCalibration.ts`.
  - **Smooth ground shadow borders (`packages/trees/src/engine.ts`, `packages/biome/src/shadows.ts`):** Eliminated ~1.5 m periodic wave scallops along cast tree shadow borders via angular-radius sampling in `bakeShade` and 4-tap $C^2$ cubic B-spline `sampleShadeBspline` in `sunAt`.
  - **28 new OpenAI ImageGen 2 botanical scan sets across 23 species (`packages/trees/assets/`, `src/scans.ts`, `src/sprays.ts`):** Added 13 new bark sets (`leylandCypress`, `platanusFoot`, `holmOak`, `hawthorn`, `rowan`, `sweetChestnut`, `blackPoplar`, `redCedar`, `subalpineFir`, `elder`, `gorse`, `filiferaPalm`, `queenPalm`) and 15 new leaf/shoot sets (`scotsPineShoot`, `montereyShoot`, `aleppoShoot`, `stonePineShoot`, `leylandSpray`, `redCedarSpray`, `norwaySpruceShoot`, `subalpineFirShoot`, `holmOak`, `sweetChestnut`, `sycMaple`, `rowanSprig`, `hawthornSprig`, `crackWillow`, `blackPoplar`), raising runtime `webgpu-trees` assets to `260` AVIFs (`56` bark sets, `73` leaf sets, `33.80 MB`; `274` emitted AVIFs in `webgpu-biome`).
- **Two-tier headless verification (`tooling/acceptance.mjs`, `AGENTS.md`, `package.json`):** Switched `acceptance.mjs` and `calibrate-references.mjs` to `--headless=new` by default (zero focus stealing), served workspace packages directly via Vite for day-to-day smoke/acceptance checks (reserving packed `.tgz` consumer verification to `pnpm consumer:*` and `pnpm release`), and added `pnpm smoke` / `pnpm smoke:{trees,grass,rocks,flora,biome}`.

## 2026-12-03 — `webgpu-trees@0.2.3`: two-tier wind, split near-foot LOD, and `TreeDetail` quality switches

- **Two-tier GPU wind (`packages/trees/src/{engine,wind,index}.ts`):** Replaced `V × 16 + 64` ambient+promoted 256-bone dispatch (`treeWindStep`) with a compact `V × 4` loop-free `treeAmbientWindStep` spring pass and `64` promoted close slots (`34..42 m` smooth blend on Tier 0; ambient-only on `tier >= 1`), reducing `evalAmbientWindFn` to 4 `vec4` reads/vertex and precomputing Rodrigues basis/trig once per vertex (`makeRotVec3Gpu`).
- **Split near-stem foot LOD (`packages/trees/src/{geometry,palmGeometry,engine}.ts`):** Added `splitNearWoodPieces` / `palmStemSplitInto` at `FOOT_SPLIT_Y = 2.55 m` into `upper` (`evalTreeFootFn` omitted completely), `trees-foot-close` (128-sided exact `TreeFoot` within `footDetailDist = 35 m`), and `trees-foot-far` (20-sided / 12-sided sparse feet beyond `35 m`), plus `|dθ| < σ * 3.8` ridge culling inside `evalTreeFootFn`.
- **Quality switches (`TreeDetail`, `TreesOptions`):** Added live `detail.windMode` (`"off" | "sway" | "skeleton"`, exported `WIND_MODES` & `TreeWindMode`), `detail.footDetailDist` (`35` m default), and `TreesOptions.maxBones` (`64` default).
- **Verification & `worldgolf` `2880×1800` benchmark (`quality=high`, alternating 12-frame blocks):** Restored frame times (`c11` `11.05 → 7.72 ms` calm / `7.74 ms` at `8 m/s` wind, `c09` `9.88 → 7.49 ms`, `c04` `9.34 → 7.48 ms`), `test/foot.test.ts` worst surface error `4.16 mm <= 5 mm`, `test/wgsl.test.ts` (`<= 8` storage buffers) and `test/bole.test.ts` passed.

## 2026-12-06 — `webgpu-rocks` & `webgpu-flora` parity with `webgpu-trees` & `webgpu-grass`

- **`webgpu-rocks` (`packages/rocks/src/{engine,geometry,half,release,scans,placement,styles,presets,collide,index}.ts`, `lab/`):**
  - Unified compute/render architecture: `2` compute passes (`rocks-reset` `1,026` chars, `rocks-cull` `4,493` chars) + `2` indirect multi-draw render meshes (`rocks-mesh` `5,117` vert / `40,313` frag chars, `rocks-depth` `2,602` vert / `852` frag chars), `16-bit` half-float vertex attributes (`normal`, `uv`, `aRockPart`) and `16-bit` indices (`half.ts`), zero retained CPU buffers/pixels (`freedOnceDrawn`, `freedOnceUploaded`, `cardOnly`, `letGoOfNodes`), `courseRocks` / `showRocks` / `setInstances` / `moved` / `createRocksStandIn`.
  - Geometry, looks & collision: `4` lithology cliff shapes (`bedded`, `foliated`, `columnar`, `massive`) with hillside-anchored `-Z` rear flanks + downslope `packRocks` yaw, `3` seeded variants × `2` LOD tiers, `4` looks (`stylized`, `painterly`, `sculpted`, `real`) + mutable `rocks.style` + `ROCK_PRESETS` (`desktop`, `phone`) + `#look-seg` / `#preset-seg` lab controls, and deterministic CPU `extractRockTrianglesCpu` / `createRockCollider` (`heightAt`, `querySphere`, `raycast`).
- **`webgpu-flora` (`packages/flora/src/{engine,geometry,half,release,atlas,placement,styles,presets,things,index}.ts`, `lab/`):**
  - Unified compute/render architecture: `3` compute passes (`flora-reset` `1,335` chars, `flora-cull` `27,521` chars, `flora-wind` `96,756` chars) + `2` indirect multi-draw render meshes (`flora-cutout` `59,577` vert / `58,458` frag chars, `flora-solid` `30,068` vert / `57,977` frag chars) with WGSL-uniform atlas sampling, `16-bit` half-float vertex packing and `16-bit` indices, zero retained CPU geometry/atlas arrays, `courseFlora` / `showFlora` / `setInstances` / `moved` / `createFloraStandIn`.
  - Geometry, looks & gameplay interaction: botanical sub-forms + seeded variants × `2` LOD tiers across all 7 archetypes, `4` looks + mutable `flora.style` + `FLORA_PRESETS` (`desktop`, `phone`) + lab UI, `setThings` / `setTrail` / `setStir` (`evalFloraThingResponseCpu` for ball parting, `flat` crushing, `keepSeen` sightlines, dry/wet trail recovery, rigid immunity for `deadwood`/`bracket`/`epiphyte`), and in-place `flora.setInstances(currentSolved.flora)` updates inside `packages/biome/src/engine.ts`.
- **Verification:** `webgpu-rocks` typecheck + `53/53` tests + build passed; `webgpu-flora` typecheck + `61/61` tests + build passed; `webgpu-biome` typecheck + `62/62` tests + build passed; `pnpm reference:scenes --check docs/reference-scenes.json` matched; headless WebGPU smoke checks (`smoke:rocks` `3 geo, 4 tex`, `smoke:flora` `4 geo, 4 tex`, `smoke:biome` `33 geo, 40 tex`) passed with `0` WebGPU/console errors and `0` leaked resources.
