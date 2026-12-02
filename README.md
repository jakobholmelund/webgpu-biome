# WebGPU landscape workspace

One pnpm workspace for the landscape libraries and their reference host:

| Package | Path | What it is |
| --- | --- | --- |
| `webgpu-trees` | [packages/trees](./packages/trees) | Trees, palms, and shrubs for three.js on WebGPU, with the tree lab. |
| `webgpu-grass` | [packages/grass](./packages/grass) | Turf and meadows for three.js on WebGPU, with the grass lab. |
| `webgpu-rocks` | [packages/rocks](./packages/rocks) | Boulders, cliffs, talus, and cobble beds for three.js on WebGPU, with scatter and ground-cover grids. |
| `webgpu-flora` | [packages/flora](./packages/flora) | Ferns, heather, forbs, fungi, deadwood, and epiphytes for three.js on WebGPU, with seasons and scatter. |
| `webgpu-biome` | [packages/biome](./packages/biome) | The ecosystem host and reference implementation that composes the four libraries. |

[examples/](./examples) holds small apps with their own manifests that use the libraries the way an outside project would (see [Reading order](#reading-order)). [tooling/](./tooling) holds scripts shared across packages.

Biome depends on trees, grass, rocks, and flora through `workspace:^`, so it builds against them here and is published against their released versions. It exports its own API and the library types that API names; for a library's functions and species, a host installs that library. The plan for shipping each library on its own is in the [library masterplan](./packages/biome/docs/LIBRARY_MASTERPLAN.md). The state this workspace was built from, how to get back to it, and every step since (with the release table), is in the [workspace baseline](./docs/WORKSPACE_BASELINE.md). Where the plan stands is in its "Where it stands" section; a new session starts from [docs/HANDOVER.md](./docs/HANDOVER.md).

## Reading order

Each example is a small app with its own manifest that uses the libraries the way an outside project would. Start with one library, then see how they meet:

1. **One library at a time.** Add one tree ([examples/one-tree](./examples/one-tree)), a patch of turf ([examples/grass-patch](./examples/grass-patch)), a fern ([examples/ferns-on-a-bank](./examples/ferns-on-a-bank)) or a boulder ([examples/rock-on-slope](./examples/rock-on-slope)) to a scene: setup, the per-frame update, teardown.
2. **Grass under trees** ([examples/grass-under-trees](./examples/grass-under-trees)). One terrain and one sun: the trees bake their shade (`trees.bakeShade`), and the grass and the host's ground take it as their sunlight (`trees.sunAt`). Move the sun and bake again.
3. **Ferns around an outcrop** ([examples/ferns-around-an-outcrop](./examples/ferns-around-an-outcrop)). The rocks' cover and halo grids, and a host deciding what they mean for plants: nothing on rock, ferns in the halo. Each rule can be switched off to see what it does.
4. **A small woodland by hand** ([examples/woodland-by-hand](./examples/woodland-by-hand)). All four libraries on one terrain, one sun, one camera and one frame loop, built in the order a host has to follow. Written to be copied into a game.
5. **The same woodland as a recipe** ([examples/woodland-by-recipe](./examples/woodland-by-recipe)). One `createBiome()` call from [webgpu-biome](./packages/biome), installed alone: it solves where everything grows and wires the same hand-offs. A table maps each recipe field to the manual step it replaces, and the page makes an edit and restores a snapshot.

`pnpm consumer:<example>` packs the libraries an example uses, installs them into a copy of it outside the workspace, type-checks, builds and checks the result. `pnpm consumer:biome` does it for woodland-by-recipe with only `webgpu-biome` installed (its libraries come in as its dependencies, from their packs); `node tooling/consumer-check.mjs biome --libs-from-npm` takes the libraries from npm instead.

## Requirements

Node 22.20 or later (see `.node-version`) and pnpm 12.14 (pinned in `packageManager`). The labs need a browser with WebGPU.

```bash
pnpm install --frozen-lockfile
```

## Commands

| Command | What it does |
| --- | --- |
| `pnpm typecheck` | `tsc --noEmit` in each package |
| `pnpm test` | Each package's Node tests, one package at a time |
| `pnpm build` | Each package's production lab build into `packages/*/dist` |
| `pnpm check` | All three of the above |
| `pnpm reference:scenes` | Fixed-seed Woodland Meadow and Palm Lagoon digests (`--check docs/reference-scenes.json` to compare) |
| `pnpm consumer:trees` | Packs `webgpu-trees`, installs it into [examples/one-tree](./examples/one-tree) outside the workspace, then type-checks, builds, and checks the result, including its 260 photographs |
| `pnpm consumer:grass` | The same for `webgpu-grass` and [examples/grass-patch](./examples/grass-patch) |
| `pnpm consumer:rocks` | The same for `webgpu-rocks` and [examples/rock-on-slope](./examples/rock-on-slope), including its 12 scan pictures |
| `pnpm consumer:flora` | The same for `webgpu-flora` and [examples/ferns-on-a-bank](./examples/ferns-on-a-bank), including its botanical atlas |
| `pnpm consumer:grass-under-trees` | The same for the examples that compose several libraries: also `consumer:ferns-around-an-outcrop` and `consumer:woodland-by-hand` |
| `pnpm consumer:biome` | Packs `webgpu-biome` and its four libraries, installs only biome into [examples/woodland-by-recipe](./examples/woodland-by-recipe) outside the workspace (the libraries come in as its dependencies), and checks all five packages and the build, with its 274 pictures |
| `pnpm smoke` | Fast (~5 s) headless WebGPU smoke check (`tooling/acceptance.mjs --smoke --changed`): verifies `0` WebGPU/console errors and `0` leaked geometries/textures on touched packages without PNG diffs (`smoke:trees`, `smoke:grass`, `smoke:rocks`, `smoke:flora`, `smoke:biome`) |
| `pnpm acceptance` | Runs the local WebGPU visual, frame-time, and memory acceptance suite headlessly (`--headless=new`; pass `--headed` for a visible window) against workspace Vite sources (pass `--packed` to test packed `/tmp` consumer tarballs) and `docs/acceptance/baseline.json` (4 demos, 6 biome recipes × `floor`/`vista`, and `?cycle=N` create/dispose checks across all 5 packages). Also accepts selective targets: `pnpm acceptance:grass` (`trees`, `rocks`, `flora`, `biome`), `pnpm acceptance grass`, or `pnpm acceptance:changed` |
| `pnpm acceptance:record` | Re-records `docs/acceptance/baseline.json`, PNG captures, GPU/rAF timings, and repeat-run pixel-noise tolerances on the current machine (pass targets such as `pnpm acceptance:record grass` to merge only selected entries) |
| `pnpm pack:local` | Builds and packs grass, trees, rocks, flora and biome into `packs/webgpu-<name>.tgz` (no version in the name), for a project on this machine to install with `file:` |
| `pnpm release` | Checks everything (workspace, packed installs, a clean tree level with `origin/main`) and shows what each library would publish to npm. Publishes nothing |
| `pnpm release --publish` | The same checks, then publishes each library whose version is not on npm yet. `--only grass,trees` limits either to those packages. See [Releasing](#releasing) |
| `pnpm lab:trees` | Tree lab at <http://localhost:5173/lab/> |
| `pnpm lab:grass` | Grass lab at <http://localhost:5174/lab/> |
| `pnpm lab:biome` | Biome lab (Woodland Meadow) at <http://localhost:5175/lab/> |
| `pnpm lab:rocks` | Rock lab at <http://localhost:5176/lab/>: pick, edit, compare and export rock species |
| `pnpm lab:flora` | Flora lab at <http://localhost:5177/lab/>: pick, edit, compare and export plant species |

Each lab has a fixed port with `--strictPort`, so all five dev servers can run side by side. The biome lab still has its own Flora and Rock Studio views (`/lab/?studio=flora`, `/lab/?studio=rocks` on 5175), which show the species in biome's world.

Each lab has an MCP studio server (`.mcp.json`: `webgpu-trees`, `webgpu-grass`, `webgpu-rocks`, `webgpu-flora`, `webgpu-biome`) that pushes presets into the open lab and captures views of it. A studio sends only to a lab whose `/__mcp/status` names its own package. All five labs and MCP studios share their transport and protocol from `tooling/studio/`; the rock and flora labs also share its form controls and stylesheet.

Run a single package's commands with a filter, for example `pnpm --filter webgpu-grass test`. See [AGENTS.md](./AGENTS.md) for the two-tier verification policy (`pnpm smoke:*` for everyday shader/disposal edits; `pnpm acceptance` and `pnpm consumer:*` before releases or when requested).

On GitHub, [.github/workflows/ci.yml](./.github/workflows/ci.yml) runs `pnpm check`, `pnpm reference:scenes --check docs/reference-scenes.json`, `pnpm consumer:woodland-by-hand` and `pnpm consumer:biome` on `ubuntu-latest` for every push to `main` and pull request.

## Releasing

The four libraries (`webgpu-grass`, `webgpu-trees`, `webgpu-rocks`, `webgpu-flora`) and `webgpu-biome` are versioned separately and published to npm. Biome is released after the libraries, against their published versions: `pnpm release` refuses to publish it while a library version it depends on is not on npm, and checks it installs and builds with the libraries taken from npm.

1. Raise the version in each package that changed (a published version cannot be reused).
2. Commit and push to `main`.
3. `pnpm release` and read its summary. It lists anything that would stop a publish.
4. `pnpm login`, then `pnpm release --publish`.

`--only grass,trees` limits a release (its checks, what can block it, and what it publishes) to those packages, so one that is ready need not wait for another. For example, `pnpm release --only grass,trees --publish`. Its typecheck, tests and builds then cover those packages and every package that depends on them, and skip the rest, which use none of them: releasing grass checks grass and biome (about a minute and a half), not the trees' 6,000 tests. Without `--only`, the whole workspace is checked.

A fresh release cannot be installed everywhere on the day it is published: pnpm 12 refuses packages less than a day old by default. A project that needs it sooner lists the package under `minimumReleaseAgeExclude` in its `pnpm-workspace.yaml`, as the game does for `webgpu-grass` and `webgpu-trees`.

A package that ships pictures or scans is published only once it says where they came from and under what terms they may be redistributed: trees in `assets/SOURCES.md`, rocks and flora in `ASSETS.md` beside their `package.json` (all CC0).

## MCP studios

The root [.mcp.json](./.mcp.json) registers the five studio servers and pins each one to its own lab port (`TREES_LAB_URL`, `GRASS_LAB_URL`, `BIOME_LAB_URL`, `ROCKS_LAB_URL`, `FLORA_LAB_URL`), so a push or capture reaches the intended lab when several are open. Each package's own `.mcp.json` still works when you open that package on its own.
