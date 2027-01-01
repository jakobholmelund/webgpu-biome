# A woodland from a recipe

The woodland of [woodland-by-hand](../woodland-by-hand), as one `createBiome()` call from the installed `webgpu-biome` package. It is the last step of the reading order: after one library, two, and four by hand, the same kind of scene from a recipe.

[src/main.ts](./src/main.ts) does three things:

1. **Solves and draws the woodland.** `createBiome({ recipe: "woodlandMeadow", side, look, climate })` builds the terrain, works out soil, moisture and shelter, places trees, rocks, plants and grass, and adds one `object` to the scene. Each frame calls `biome.update(renderer, camera, t)` once, then renders.
2. **Stands where the recipe says.** A recipe names its camera stops (`views.edge`, `under`, `floor`, as `[x, z, eye height, yaw, pitch]`); the page stands at one, on the ground (`biome.substrate.sampleCpu(x, z).height`). The camera sees 20 km, because the sky is a dome 7.4 km away: with a nearer `far` it is cut off and black.
3. **Makes an edit, and restores it.** It keeps `biome.sandbox.exportSnapshot()`, fells the three trees nearest the view after 8 s (`fellTree`: each leaves a nurse log, bracket fungi and foxgloves in its light gap), and after 18 s puts the snapshot back with `importSnapshot`. The status line shows the counts of trees and plants before the edit, after it, and after the restore.

## What the recipe says that the manual example writes out

`woodlandMeadow` is in [packages/biome/src/recipe-specs.ts](../../packages/biome/src/recipe-specs.ts). Each part of it replaces a step of woodland-by-hand:

| woodland-by-hand | The recipe | What biome adds |
| --- | --- | --- |
| A terrain function and its height grid | `terrain: "woodland-meadow"` and `side` | Slope, aspect, concavity, a wetness index, soil pH, fertility and exposure for every cell |
| Seven trees placed by hand | `rules.overstory`: ten species, each with a niche (moisture, pH, fertility, elevation, slope) and a role (canopy, pioneer, mantle), `treeSpacing`, `maxTrees` | Where each species does best, and a daily shelter field from the crowns that the layers below read |
| One `scatterRocks` outcrop on the knoll | `rules.rocks`: boulders, erratics and streambed cobbles, each with a niche | Cobbles only where water runs |
| `scatterFlora` with a site sampler that reads canopy and halo | `rules.flora`: sixteen guilds with niches, `minShelter`/`maxShelter`, mycorrhiza for the fungi | The shelter, moisture and fungal network the guilds ask about |
| — | `rules.epiphytes`: ivy and bracket fungi on named host trees | Placed on the trunks of those trees |
| A species map for grass, kept off rock and from under bracken | `rules.turf`: seven grasses by light, moisture and pH; `pathFn` and `mow` for the rides | Turf kept from under dense canopy and litter (`maxCanopyShelterForGrass`, `maxLitterForGrass`) |
| One sun, set by the hour | `climate` (latitude, day, hour, wind) | Seasons for every layer at once, sky, clouds and water |

What the manual example keeps that a recipe does not: every rule is code you own, so a game that places its own trees and needs exact control writes it by hand; a game that wants a living landscape from a description uses a recipe. The other recipes (`danishCoastalHeath`, `montaneValley`, `palmLagoon` and more) are in the same file.

A recipe of your own builds on the libraries' species lists (`ALL_SPECIES` from `webgpu-trees`, `GRASSES` from `webgpu-grass`, ...), so a host that writes one installs those libraries too. A host that only uses the shipped recipes, like this one, installs `webgpu-biome` alone.

## Settings

`?view=edge|under|floor` (`edge` if left out), `?hour=17` (6 to 20), `?day=290` (1 to 365), `?edit=0` (no edit), `?side=200` (the plot's side in metres).

The page does not answer while it works out the woodland, at the start and at each edit. A smaller `?side` is quicker.

## Run it

Copy this folder anywhere, and in it:

```bash
pnpm install
pnpm dev
```

Then open the address it prints in a browser with WebGPU.

## For work on the libraries

The versions in [package.json](./package.json) are this repository's, and npm has them once they are released. To try the example with the libraries as they are here, run this in the repository's root:

```bash
pnpm consumer:biome
```

It packs `webgpu-biome` and the seven libraries it stands on, installs the packs in a copy of this folder outside the workspace, type-checks and builds it, and checks that every picture of the libraries is in the build. With `--keep` after the command it keeps the copy and prints how to serve it.
