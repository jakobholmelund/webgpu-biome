# Flora

Undergrowth for three.js on WebGPU, written in TSL. It draws 28 species in seven archetypes:

- cushions, such as heather and bilberry
- rosettes, such as lady fern and bracken
- forbs, such as bluebell and foxglove
- ground fungi, such as fly agaric and chanterelle
- deadwood
- bracket fungi
- epiphytes, such as ivy and beard lichen

Each species follows its own season through the year. A compute pass culls plants and sizes them for distance on the graphics card, and a deterministic scatterer places colonies on a host's terrain.

It was developed inside [webgpu-biome](../biome), which still uses it for its forest floors and Flora Studio. It imports only `three`.

## Your first plant

One lady fern on your terrain, in a scene you already have. [examples/ferns-on-a-bank](../../examples/ferns-on-a-bank) is this, runnable, with a scattered bank around it.

```ts
import { FLORA_SPECIES, createFlora, packFlora } from "webgpu-flora";

// Your terrain's height, on the CPU (to place the plant) and in TSL (with its normal, to stand and lean on).
const groundAt = (x: number, z: number) => -0.12 * z;
const species = [FLORA_SPECIES.ladyFern]; // see FLORA_SPECIES / ALL_FLORA_SPECIES for the 28 species

const instances = packFlora([{ x: 0, z: 0, species: species[0], scale: 1.2, yaw: 0.4, seed: 7 }], species, groundAt);
const flora = createFlora({
  instances,
  species,
  world: { height: (xz) => ({ height: xz.y.mul(-0.12), normal: vec3(0, 1, 0.12).normalize() }) },
});
flora.environment.day = 290; // day of the year: mid October, the fern turning
flora.environment.wind.set(0.8, 0.6, 6); // heading (x, z) and speed in m/s
scene.add(flora.object);

// Each frame, before rendering:
flora.update(renderer, camera, timeSeconds);
// When done:
flora.dispose();
```

What each placement field does:

| Field | Meaning | Default |
| --- | --- | --- |
| `x`, `z` | Where it stands (m). | Required |
| `species` | An index into the `species` list, or one of its species. | Required |
| `y` | The ground height it stands on (m). | Asked of `groundAt`; else 0 |
| `scale` | Size as a share of the species' typical size. | 1 |
| `height`, `radius` | Size outright (m), instead of `scale`. | Species size × `scale` |
| `yaw` | Turn about the vertical (radians). | From `seed` |
| `seed` | Picks the plant's own shape and variation. | From its place in the list |

`readFlora(instances, i)` reads a row back as named fields.

## The contract

- **Placements** are packed rows of `FLORA_STRIDE` (8) floats: `[x, y, z, speciesIndex, height, radius, yaw, seed]`. `packFlora` writes them from named fields; `scatterFlora` writes them for large scenes. `speciesIndex` points into the `species` list you pass.
- **Species** are plain data (`FLORA_SPECIES`, `ALL_FLORA_SPECIES`). Each has an archetype, size, colours, leaf form, stiffness, how far away it is drawn, and a season mode. There are five season modes: `evergreen`, `heather`, `deciduous`, `vernal`, and `autumnFungi`. `evalFloraSeason(mode, day)` is the CPU twin of what the shader does with `environment.day`.
- **World** hooks are TSL functions of a place, and each one is optional. `height(xz)` returns the terrain's height and normal, which plants stand on and lean with. `sun`, `sky`, and `tint` let a host's shade and canopy reach the plants. `air` applies the host's haze.
- **Environment** (`flora.environment`) holds the sun direction and tints, wind, day of the year, wetness, and snow.
- **Scatter.** `scatterFlora({ ..., sampleAt, rules })` asks the host what each spot is like and how well each species likes it. A spot is a `FloraSiteSample`: moisture, soil pH, shelter, litter, and so on. The result is packed `instances`, plus a 1 m `turfSuppressGrid` that marks where rules with `suppressesTurf` grow. The library draws no grass and does nothing with that grid. A host decides what it means. [webgpu-biome](../biome) clears turf there.
- **Epiphytes and brackets** are drawn wherever their rows say. The library doesn't know about trees. The host decides which trunks carry ivy or a tinder conk, and where on them, and writes those rows.

## Assets

The botanical atlas in `assets/` (one albedo and one normal picture) ships with the package; `ASSETS.md` says where each part came from. It is fetched and decoded once per page, and every `createFlora` instance shares the textures made from it. The last instance to be disposed disposes them, and an instance made after that has them made again from the decoded pixels, with no second fetch. Until it arrives, plants draw with a procedural atlas. `flora.ready` settles when the photographs are in, and `scans: false` skips loading them. `buildFloraCoverageMips` builds the atlas's mipmaps so that cut-out leaves keep their coverage with distance instead of thinning away.

The atlas is located with `new URL("./assets/…", import.meta.url)`, which a bundler's production build follows. In Vite's dev server, exclude the package from dependency pre-bundling (`optimizeDeps: { exclude: ["webgpu-flora"] }`) so the module stays beside its assets.

To rebuild the atlas from its raw inputs, run `node packages/biome/tools/scans/build.mjs --only flora`, which writes it here.

## Install

From npm, alongside the host's own `three` (a peer, r187):

```bash
pnpm add webgpu-flora three@^0.187.0
```

`packFlora` and `readFlora` are new in 0.2.0. The smallest working host is [examples/ferns-on-a-bank](../../examples/ferns-on-a-bank), and `pnpm consumer:flora` checks it against the packed tarball. Inside the workspace, the package resolves to its TypeScript source. With other libraries: [examples/ferns-around-an-outcrop](../../examples/ferns-around-an-outcrop) and [examples/woodland-by-hand](../../examples/woodland-by-hand), and the reading order in the [workspace README](../../README.md#reading-order).

## Known gaps

- There is no standalone flora lab yet. Flora Studio is a view of biome's lab (`pnpm lab:flora`).

## Licence

The code is MIT (`LICENSE`). The pictures in `assets/` are AI-generated and CC0 1.0 Universal (public domain), dedicated by their owner; `ASSETS.md` lists each one, what it was made from, and the prompt it was generated with.
