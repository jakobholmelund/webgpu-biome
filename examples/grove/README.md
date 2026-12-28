# The grove, to start from

The grove of [biome.graphics](https://biome.graphics/grove) as a folder of its own: a wood round a pond, with its light, mist, water, shadows, seasons and wild flowers. Run it, walk about in it, then change it into your own place. It uses only [three.js](https://threejs.org) and the `webgpu-*` packages on npm.

## Run it

You need [Node](https://nodejs.org) 22.18 or later, [pnpm](https://pnpm.io), and a browser with WebGPU on a computer. It is tested in Chrome.

[Download the folder](https://biome.graphics/grove-starter.zip), unpack it, and in it:

```bash
pnpm install
pnpm dev
```

Open the address it prints. Drag to look, W A S D to walk, Shift to run, 1 to 6 for other spots, and the two sliders for the hour and the day of the year.

`pnpm build` makes the page for the web, in `dist/`, and `pnpm preview` shows it as it will be there. It can lie in any folder of any site. It is about 80 MB to upload, most of it pictures from the packages. A visitor fetches about 32 MB of that the first time. The first opening on a computer also takes some seconds longer than the next ones, because the browser prepares the graphics card's programs once and keeps them.

## Where to change what

| To change | Look in |
| --- | --- |
| The hour and the day it opens at, the clouds, the spots on the number keys | `src/main.ts` |
| Your own things in it | `src/yours.ts` |
| How the walker moves, or another camera in its place | `src/walk.ts` |
| Which trees there are and where, the hills, the pond's shore, the path | `src/grove/layout.ts` |
| Which wild plants grow where, and the grass | `src/grove/scene.ts`, in `survey` |
| Where stones and dead wood lie | `src/grove/stones.ts` |
| The light of each hour, and what a season does | `src/grove/hours.ts` |
| Sunbeams, mist, glow, colour and exposure | `src/grove/finish.ts` |
| How finely each of the four levels draws | `src/grove/levels.ts` |

Everything is in metres. East is +x, south is +z, and the water stands at y = 0.

## Put something of your own in it

The bench beside the path is an example: see `src/yours.ts`. A model from a file goes in the same way. Put `well.glb` in a folder called `public`, and make `src/yours.ts` this:

```ts
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { addToGrove } from "./belongs.ts";
import { CLEARINGS } from "./grove/layout.ts";
import type { Grove } from "./grove/scene.ts";
import type { Post } from "./walk.ts";

// Nothing grows and no stone lies within 2.5 m of here.
CLEARINGS.push({ x: -4, z: 30, r: 2.5 });

export async function addYours(grove: Grove): Promise<Yours> {
  const { scene: well } = await new GLTFLoader().loadAsync("well.glb");
  addToGrove(grove, well, -4, 30, { yaw: 0.5 });
  return { posts: [{ x: -4, z: 30, r: 1.2 }], update() {} };
}

export interface Yours {
  posts: Post[];
  update(dt: number, seconds: number): void;
}
```

The well stands in the meadow, to the right of the path from where you begin. `addToGrove` stands it on the ground and gives its materials the grove's own light: the sun as it comes through the leaves, the shade, and the haze. It throws its shadow on the grass and is mirrored in the pond. `posts` are what the walker goes round.

- It keeps a material's colour, pictures (colour, relief, roughness, metal, glow), vertex colours, flat shading and cut-outs. It does not take three.js lights, environment maps, clear coat or glass.
- For several of one model, add `well.clone()` as often as you like: they share their materials.
- Models with bones and animations work. With `animations` from the loader, `const mixer = new AnimationMixer(well)` and `mixer.clipAction(animations[0]).play()`, return `update(dt) { mixer.update(dt); }`.
- What moves has a true shadow within about 30 m of the walker. Farther off, its shadow follows only as the sun moves: call `grove.shade.again()` if that matters.
- `heightAt(x, z)` in `src/grove/layout.ts` is the height of the ground, for anything that walks on it.

## Change the trees

Moving, turning, scaling, adding or removing trees is one line each in `SET` in `src/grove/layout.ts`: `[x, z, shape, scale, yaw]`. The wood round the clearing is sown by rule, in `STANDS`.

The shapes themselves are grown beforehand and lie in `src/grove/trees.ctrees`, so that the page opens in seconds. After changing a shape in `SHAPES` or adding one, grow them again:

```bash
pnpm grow
```

It takes under a minute, and the next time only what has changed is grown. For a species that is not in `SPECIES` yet, add its name there: `webgpu-trees` has [59 of them](https://biome.graphics/trees). Until you have run it, the page draws a new or changed shape as the nearest one of its species that it has, and the browser's console names the shape.

## How finely it is drawn

There are four levels: Low, Medium, High and Ultra. It opens at Medium, measures how fast the computer draws, and chooses. To choose yourself, add `?quality=high` to the address, or give `chosen` a level's name in `src/main.ts`. `?time=6.5&date=280&view=3` opens it at an hour, a day of the year and a spot.

## Versions

The `webgpu-*` packages are named here by exact version. The trees' file belongs to one version of `webgpu-trees`, so run `pnpm grow` after moving to another.

## Licence

The code is under the MIT licence: use it in anything, also in what you sell. The packages say where their pictures come from.

This folder is made from the site's own grove, in the repository [webgpu-biome](https://github.com/jakobholmelund/webgpu-biome). Report what is wrong or missing [there](https://github.com/jakobholmelund/webgpu-biome/issues).
