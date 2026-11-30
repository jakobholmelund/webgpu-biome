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

## The contract

```ts
import { FLORA_SPECIES, FLORA_STRIDE, createFlora } from "webgpu-flora";

const species = [FLORA_SPECIES.ladyFern];
//                                 x  y              z  species height                     radius                     yaw  seed
const instances = new Float32Array([0, groundAt(0, 0), 0, 0, species[0].height, species[0].radius, 0.4, 7]);

const flora = createFlora({ instances, species, world: { height: (xz) => ({ height: hNode(xz), normal: nNode(xz) }) } });
flora.environment.day = 140; // day of the year
scene.add(flora.object);
// each frame, before rendering:
flora.update(renderer, camera, timeSeconds);
// when done:
flora.dispose();
```

- **Placements** are packed rows of `FLORA_STRIDE` (8) floats: `[x, y, z, speciesIndex, height, radius, yaw, seed]`. `speciesIndex` points into the `species` list you pass.
- **Species** are plain data (`FLORA_SPECIES`, `ALL_FLORA_SPECIES`). Each has an archetype, size, colours, leaf form, stiffness, how far away it is drawn, and a season mode. There are five season modes: `evergreen`, `heather`, `deciduous`, `vernal`, and `autumnFungi`. `evalFloraSeason(mode, day)` is the CPU twin of what the shader does with `environment.day`.
- **World** hooks are TSL functions of a place, and each one is optional. `height(xz)` returns the terrain's height and normal, which plants stand on and lean with. `sun`, `sky`, and `tint` let a host's shade and canopy reach the plants. `air` applies the host's haze.
- **Environment** (`flora.environment`) holds the sun direction and tints, wind, day of the year, wetness, and snow.
- **Scatter.** `scatterFlora({ ..., sampleAt, rules })` asks the host what each spot is like and how well each species likes it. A spot is a `FloraSiteSample`: moisture, soil pH, shelter, litter, and so on. The result is packed `instances`, plus a 1 m `turfSuppressGrid` that marks where rules with `suppressesTurf` grow. The library draws no grass and does nothing with that grid. A host decides what it means. [webgpu-biome](../biome) clears turf there.
- **Epiphytes and brackets** are drawn wherever their rows say. The library doesn't know about trees. The host decides which trunks carry ivy or a tinder conk, and where on them, and writes those rows.

## Assets

The botanical atlas in `src/assets/` (one albedo and one normal picture) ships with the package. It loads once per page and is shared by every `createFlora` instance. Until it arrives, plants draw with a procedural atlas. `flora.ready` settles when the photographs are in, and `scans: false` skips loading them. `buildFloraCoverageMips` builds the atlas's mipmaps so that cut-out leaves keep their coverage with distance instead of thinning away.

The atlas is located with `new URL("./assets/…", import.meta.url)`, which a bundler's production build follows. In Vite's dev server, exclude the package from dependency pre-bundling (`optimizeDeps: { exclude: ["webgpu-flora"] }`) so the module stays beside its assets.

To rebuild the atlas from its raw inputs, run `node packages/biome/tools/scans/build.mjs --only flora`, which writes it here.

## Install

It is not on a registry yet. Pack it from the workspace and install the tarball, alongside the host's own `three` (a peer, r187):

```bash
pnpm --filter webgpu-flora pack --pack-destination <dir>
pnpm add <dir>/webgpu-flora-0.0.0.tgz three@^0.187.0
```

The smallest working host is [examples/ferns-on-a-bank](../../examples/ferns-on-a-bank), and `pnpm consumer:flora` checks it against the packed tarball. Inside the workspace, the package resolves to its TypeScript source.

## Known gaps

- The renderer culls by the camera's local `position` and raw field of view, so a camera inside a moved parent, or with zoom, is culled around the wrong place ([project review](../biome/docs/PROJECT_REVIEW.md)).
- The shared atlas lasts for the whole page. Disposing every instance leaves it loaded.
- There is no standalone flora lab yet. Flora Studio is a view of biome's lab (`pnpm lab:flora`).

## Licence

The code is MIT (`LICENSE`). The pictures in `assets/` are AI-generated and CC0 1.0 Universal (public domain), dedicated by their owner; `ASSETS.md` lists each one, what it was made from, and the prompt it was generated with.
