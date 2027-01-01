# Contributing

Reports of faults are welcome, and so are small, focused pull requests. For a new feature, open an issue first, so that nobody works in vain.

## Reporting a fault

Please say:

- your browser and its version, your graphics card and your operating system
- the versions of three.js and of the packages
- what you see in the browser's console, and a picture if it is something you can see
- the smallest piece of code that shows it, or which page of [biome.graphics](https://biome.graphics) does

## Setting up

You need Node 22.20 or later, pnpm 12.14, and a browser with WebGPU.

```bash
git clone --depth 1 https://github.com/jakobholmelund/webgpu-biome.git
cd webgpu-biome
pnpm install --frozen-lockfile
```

`--depth 1` leaves out the history, which is large and which you do not need for a change. To only use the libraries, install them from npm: a clone is not needed.

| Folder | What is in it |
| --- | --- |
| `packages/` | The eight libraries, each with its source, its lab and its tests |
| `examples/` | Small apps that use the libraries as an outside project does |
| `tooling/` | Scripts that all packages share |
| `docs/` | Plans, records of past work, and the pictures that the READMEs show and the checks compare with |

`webgpu-biome` uses the other seven, `webgpu-clusters` uses `webgpu-stage`, and that uses `webgpu-clouds`. In the repository they use each other's source as it stands.

## The labs

Each lab is a page for looking at one library, with a control for every setting. Each has a port of its own, so they can run side by side.

| Command | Opens |
| --- | --- |
| `pnpm lab:trees` | <http://localhost:5173/lab/> |
| `pnpm lab:grass` | <http://localhost:5174/lab/> |
| `pnpm lab:biome` | <http://localhost:5175/lab/>; the site's pages are at <http://localhost:5175/> |
| `pnpm lab:rocks` | <http://localhost:5176/lab/> |
| `pnpm lab:flora` | <http://localhost:5177/lab/> |
| `pnpm lab:clusters` | <http://localhost:5178/lab/> |
| `pnpm lab:clouds` | <http://localhost:5179/lab/> |

The site's grove, jungle, lake and studio need trees that are grown beforehand: see [webgpu-biome's README](packages/biome/README.md#the-lab-and-the-site-from-a-clone).

## Checking a change

For the package you changed:

```bash
pnpm --filter webgpu-rocks typecheck
pnpm --filter webgpu-rocks test
```

If you changed shaders, what is sent to the graphics card, or a `dispose()`, also run `pnpm smoke:rocks` (`clouds`, `stage`, `trees`, `grass`, `rocks`, `flora`, `biome` or `clusters`). It opens the package's pages in a headless Chrome and fails on an error or a leak.

| Command | What it does |
| --- | --- |
| `pnpm check` | Typecheck, tests and build of every package |
| `pnpm smoke` | The headless check, for the packages you changed |
| `pnpm acceptance` | Compares pictures and frame times with `docs/acceptance/`. The figures there hold for the computer they were recorded on; `pnpm acceptance:record` records them anew |
| `pnpm reference:scenes --check docs/reference-scenes.json` | Checks that two recipes still place everything where they did |
| `pnpm consumer:trees` | Packs the library as npm would get it, installs it into its example outside the repository, and type-checks, builds and checks the result. The same for `stage`, `clusters`, `grass`, `rocks`, `flora`, `biome`, `grass-under-trees`, `ferns-around-an-outcrop` and `woodland-by-hand` |

Scripts that open a page do it with `openPage` in `tooling/browser.mjs`, which shares one headless, muted Chrome between them all. "Waiting for a place" is no fault.

The checks on GitHub ([ci.yml](.github/workflows/ci.yml)) do not run by themselves: a maintainer starts them by hand. So run them here, and say in the pull request which you ran.

## Pictures and models

Every picture or model that a package ships has a line in its `ASSETS.md` (for trees, `assets/SOURCES.md`) that says where it came from and under what terms. A change that adds one adds the line.

## Letting an assistant use the labs

`.mcp.json` registers an MCP server for each of the trees, grass, rocks, flora and biome labs. Through it an assistant can check a preset, show it in the open lab and take pictures of it. Each is tied to its lab's port above, so start the lab first.

## Releasing

For maintainers. The packages have versions of their own, and each is published after the ones it depends on:

1. `webgpu-clouds`
2. `webgpu-stage`
3. `webgpu-clusters`, `webgpu-grass`, `webgpu-rocks`, `webgpu-flora`, `webgpu-trees`
4. `webgpu-biome`

The steps:

1. In each package that changed, raise the version (a published one cannot be used again) and give it a heading in the package's `CHANGELOG.md`. `pnpm examples:versions --write` sets the examples to the new versions.
2. Commit, and push to `main`.
3. `pnpm release --plan` shows what npm does not have yet, in order, and the commands to publish it.
4. `pnpm release` runs every check and shows what would be published. It publishes nothing. Read what it says stands in the way.
5. `pnpm login`, then the libraries: `pnpm release --only clouds,stage,clusters,grass,rocks,flora,trees --publish`.
6. When they are on npm, biome: `pnpm release --only biome --publish`. It takes a run of its own, because it is checked against the libraries as npm has them.
7. Install the examples from npm as a reader would: `--plan` prints the commands for this too (`node tooling/consumer-check.mjs trees --as-written`, and so on).

`--only` limits a release, and its checks, to the packages it names and those that depend on them.

Publish at least a day before you announce it. During the first day, pnpm 12 passes over a new version by default, and `pnpm add webgpu-trees` quietly installs the one before.
