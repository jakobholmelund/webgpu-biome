# A woodland from a recipe

The woodland of [woodland-by-hand](../woodland-by-hand), as one `createBiome()` call from the installed `webgpu-biome` package. It is the last step of the reading order: after one library, two, and all four by hand, the same kind of scene from a recipe.

[src/main.ts](./src/main.ts) does three things:

1. **Solves and draws the woodland.** `createBiome({ recipe: "woodlandMeadow", side, look, climate })` builds the terrain, works out soil, moisture and shelter, places trees, rocks, plants and grass, and adds one `object` to the scene. Each frame calls `biome.update(renderer, camera, t)` once, then renders.
2. **Stands where the recipe says.** A recipe names its camera stops (`views.edge`, `under`, `floor`, as `[x, z, eye height, yaw, pitch]`); the page stands at one, on the ground (`biome.substrate.sampleCpu(x, z).height`).
3. **Makes an edit, and restores it.** It keeps `biome.sandbox.exportSnapshot()`, fells the three trees nearest the view after 8 s (`fellTree`: each leaves a nurse log, bracket fungi and foxgloves in its light gap), and after 18 s puts the snapshot back with `importSnapshot`. The status line shows the counts: on this Mac, 720 trees and 13,635 plants, then 717 and 13,665 after the edit, then 720 and 13,635 again.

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

What the manual example keeps that a recipe does not: every rule is code you own, so a game that places its own trees and needs exact control writes it by hand; a game that wants a living landscape from a description uses a recipe. The other recipes (`danishCoastalHeath`, `montaneCrags`, `palmLagoon` and more) are in the same file.

A recipe of your own builds on the libraries' species lists (`ALL_SPECIES` from `webgpu-trees`, `GRASSES` from `webgpu-grass`, ...), so a host that writes one installs those libraries too. A host that only uses the shipped recipes, like this one, installs `webgpu-biome` alone.

## Settings

`?view=edge|under|floor`, `?hour=17` (6 to 20), `?day=290` (1 to 365), `?edit=0` (no edit), `?side=200` (the plot's side in metres; smaller solves faster).

## Run it against the packed packages

From the workspace root:

```bash
pnpm consumer:biome
```

That packs `webgpu-biome` and its four libraries, installs only `webgpu-biome` into a copy of this example outside the workspace (the libraries come in as its dependencies), then type-checks and builds it. `node tooling/consumer-check.mjs biome --libs-from-npm` does the same with the libraries as published on npm.
