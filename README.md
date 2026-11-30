# WebGPU landscape workspace

One pnpm workspace for the landscape libraries and their reference host:

| Package | Path | What it is |
| --- | --- | --- |
| `webgpu-trees` | [packages/trees](./packages/trees) | Trees, palms, and shrubs for three.js on WebGPU, with the tree lab. |
| `webgpu-grass` | [packages/grass](./packages/grass) | Turf and meadows for three.js on WebGPU, with the grass lab. |
| `webgpu-rocks` | [packages/rocks](./packages/rocks) | Boulders, cliffs, talus, and cobble beds for three.js on WebGPU, with scatter and ground-cover grids. |
| `webgpu-flora` | [packages/flora](./packages/flora) | Ferns, heather, forbs, fungi, deadwood, and epiphytes for three.js on WebGPU, with seasons and scatter. |
| `webgpu-biome` | [packages/biome](./packages/biome) | The ecosystem host and reference implementation that composes the four libraries. |

[examples/](./examples) holds small apps with their own manifests that use the libraries the way an outside project would, from packed tarballs. [tooling/](./tooling) holds scripts shared across packages.

Biome depends on trees, grass, rocks, and flora through `workspace:*`, and it still re-exports the rocks and flora APIs it exported before they became their own packages. The plan for shipping each library on its own is in the [library masterplan](./packages/biome/docs/LIBRARY_MASTERPLAN.md). The state this workspace was built from, and how to get back to it, is in the [workspace baseline](./docs/WORKSPACE_BASELINE.md).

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
| `pnpm consumer:trees` | Packs `webgpu-trees`, installs it into [examples/one-tree](./examples/one-tree) outside the workspace, then type-checks, builds, and checks the result, including its 196 photographs |
| `pnpm consumer:grass` | The same for `webgpu-grass` and [examples/grass-patch](./examples/grass-patch) |
| `pnpm consumer:rocks` | The same for `webgpu-rocks` and [examples/rock-on-slope](./examples/rock-on-slope), including its 12 scan pictures |
| `pnpm consumer:flora` | The same for `webgpu-flora` and [examples/ferns-on-a-bank](./examples/ferns-on-a-bank), including its botanical atlas |
| `pnpm pack:local` | Builds and packs grass, trees, rocks, and flora into `packs/webgpu-<name>.tgz` (no version in the name), for a project on this machine to install with `file:` |
| `pnpm release` | Checks everything (workspace, packed installs, a clean tree level with `origin/main`) and shows what each library would publish to npm. Publishes nothing |
| `pnpm release --publish` | The same checks, then publishes each library whose version is not on npm yet. `--only grass,trees` limits either to those packages. See [Releasing](#releasing) |
| `pnpm lab:trees` | Tree lab at <http://localhost:5173/lab/> |
| `pnpm lab:grass` | Grass lab at <http://localhost:5174/lab/> |
| `pnpm lab:biome` | Biome lab (Woodland Meadow) at <http://localhost:5175/lab/> |
| `pnpm lab:flora` | Flora Studio (a view of the biome lab, which uses `webgpu-flora`) at <http://localhost:5175/lab/?studio=flora> |
| `pnpm lab:rocks` | Rock Studio (a view of the biome lab, which uses `webgpu-rocks`) at <http://localhost:5175/lab/?studio=rocks> |

Each lab has a fixed port with `--strictPort`, so the three dev servers can run side by side. The biome, flora, and rocks views are pages of the same biome dev server; start one of those commands and open the other URLs in the same server.

Run a single package's commands with a filter, for example `pnpm --filter webgpu-grass test`.

## Releasing

The four libraries (`webgpu-grass`, `webgpu-trees`, `webgpu-rocks`, `webgpu-flora`) are versioned separately and published to npm. `webgpu-biome` stays private for now.

1. Raise the version in each package that changed (a published version cannot be reused).
2. Commit and push to `main`.
3. `pnpm release` and read its summary. It lists anything that would stop a publish.
4. `pnpm login`, then `pnpm release --publish`.

`--only grass,trees` limits a release (its checks, what can block it, and what it publishes) to those packages, so one that is ready need not wait for another. For example, `pnpm release --only grass,trees --publish`.

A fresh release cannot be installed everywhere on the day it is published: pnpm 12 refuses packages less than a day old by default. A project that needs it sooner lists the package under `minimumReleaseAgeExclude` in its `pnpm-workspace.yaml`, as the game does for `webgpu-grass` and `webgpu-trees`.

A package that ships pictures or scans is published only once it says where they came from and under what terms they may be redistributed: trees in `assets/SOURCES.md`, rocks and flora in `ASSETS.md` beside their `package.json` (all CC0).

## MCP studios

The root [.mcp.json](./.mcp.json) registers the three studio servers and pins each one to its own lab port (`TREES_LAB_URL`, `GRASS_LAB_URL`, `BIOME_LAB_URL`), so a push or capture reaches the intended lab when several are open. Each package's own `.mcp.json` still works when you open that package on its own.
