# Where the floor and bark pictures come from

`webgpu-biome` ships four `.avif` PBR texture files in `assets/` (`src/assets/` in the workspace, copied to `lib/assets/` by `build:lib`): a colour (`.albedo.avif`) and a relief/material (`.normal.avif`) map at `512 × 512` for two seamless forest surfaces (`woodland_floor` and `oak_moss_bark`), loaded at runtime by `src/floor-scans.ts` into `512 × 512 × 2` `DataArrayTexture`s (`WOODLAND_FLOOR_LAYER = 0`, `OAK_MOSS_BARK_LAYER = 1`) for `cbtTerrain.ts` and `litter.ts`.

**Licence.** Every source picture below is **AI-generated**: the project's owner made them for this project and added them in commit `498733e` (2026-12-10), and dedicates them, and the pictures built from them, to the public domain under [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/). The code is MIT (`LICENSE`).

**How they are made.** The raw PNG sources live in the workspace at `packages/biome/tools/scans/raw/` alongside the raw PNG sources used to build `webgpu-rocks` (`packages/rocks/ASSETS.md`) and `webgpu-flora` (`packages/flora/ASSETS.md`).
`packages/biome/tools/scans/build.mjs` (`buildBiomeFloorTile`) resizes each raw PNG to `544 × 544`, converts to linear space, tiles it seamlessly with Efros–Freeman minimum-error-boundary quilting (`quiltTile`, 32 px overlap), equalizes broad luminance variation, computes multi-scale tangent-space normals (`multiScaleNormals`, strength `4.6`), packs `(nx, ny, luminance, mossMask)` into `.normal.avif`, and encodes both `.albedo.avif` and `.normal.avif` with `avifenc` (`YUV 4:4:4`, quality `74`, alpha quality `84`).

The same two raw PNGs also feed `buildFloraLabTile` in `tools/scans/build.mjs` to produce the `1024 × 1024` dev-lab staging tiles in `lab/assets/` (`lab_woodland_floor.{albedo,normal}.avif` and `lab_oak_moss_bark.{albedo,normal}.avif`, not included in the published npm tarball).

| Shipped files | Made from | Builder | Notes |
|---|---|---|---|
| `woodland_floor.albedo.avif`, `woodland_floor.normal.avif` | `tools/scans/raw/lab_woodland_floor.png` | `buildBiomeFloorTile("lab_woodland_floor", "woodland_floor", 512)` | Original generation prompt not recorded in repository (`498733e`, 2026-12-10). |
| `oak_moss_bark.albedo.avif`, `oak_moss_bark.normal.avif` | `tools/scans/raw/lab_oak_moss_bark.png` | `buildBiomeFloorTile("lab_oak_moss_bark", "oak_moss_bark", 512)` | Original generation prompt not recorded in repository (`498733e`, 2026-12-10). |

## The ground's pictures (`src/assets/ground/`)

Seven tiles of ground at `1024 × 1024` (`<layer>.albedo.avif`, its colour with its height in alpha, and `<layer>.normal.avif`, relief, roughness and openness to the sky) and a sheet of loose leaves, twigs and cones (`leaves.avif`). `src/ground-scans.ts` and `src/ground-litter.ts` load them on request: nothing else does.

**Origin.** Every picture is **AI-generated** (Nano Banana via Antigravity, 2026-12-26). The raw pictures are in `tools/scans/raw/ground/`. The project's owner dedicates them, and the pictures built from them, to the public domain under [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/).

| Shipped files | Made from | Asked for |
|---|---|---|
| `oak-litter.*` | `oak-litter.jpg` | "a seamless tileable photographic texture scan of the ground seen straight from above, under perfectly even overcast light", of a deep layer of last autumn's oak and beech leaves, twigs, acorn cups, a little moss |
| `needles.*` | `needles.jpg` | the same, of Scots pine needles, twigs, small open cones, flakes of bark |
| `moss.*` | `moss.jpg` | the same, of a soft carpet of feather moss and star moss |
| `path.*` | `path.jpg` | the same, of a trodden path: pale brown earth, grit, half-buried stones |
| `thatch.*` | `thatch.jpg` | the same, of the bottom of a meadow: green shoots, straw, clover, plantain, bits of soil |
| `shore.*` | `shore.jpg` | the same, of the wet edge of a pond: dark mud with smooth rounded pebbles |
| `soil.*` | `soil.jpg` | the same, of dark crumbly forest soil, fine roots, small stones |
| `leaves.avif` | `leaves-brown.jpg`, `litter-bits.jpg` | single dead leaves, twigs, cones and acorns laid apart on a plain ground (`tools/scans/build-litter.mjs`) |

Built by `node tools/scans/build-ground.mjs` and `node tools/scans/build-litter.mjs`.

## What the ground maker drops (`src/assets/ground/bits/`)

Ten sheets of loose things, `1024 × 1024` with their outlines in the alpha. `src/ground-maker/` cuts the things out of them, one by one, and lets them fall on a ground; its leaves come from `webgpu-trees`' own sheets, the faces of its stones from `webgpu-rocks`'. A sheet is fetched when a recipe asks for it.

**Origin.** Every picture is **AI-generated** (Nano Banana via Antigravity, 2026-12-26). The raw pictures are in `tools/scans/raw/ground/bits/`. The project's owner dedicates them, and the pictures built from them, to the public domain under [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/).

Each was asked for as "nine separate" things "arranged in a neat 3 by 3 grid with wide even gaps, on a pure flat magenta background, seen from straight above, perfectly even soft overcast light, no cast shadows" (the twigs: eight, one above another).

| Shipped files | Made from | Asked for |
|---|---|---|
| `moss-feather.avif` | `moss-feather.jpg` | shoots of woodland feather moss, flat, finely branched |
| `moss-star.avif` | `moss-star.jpg` | tufts of star moss and cushion moss from above |
| `cones.avif` | `cones.jpg` | fallen cones on their sides: Scots pine open and closed, Norway spruce, larch, alder, Douglas fir, hemlock, a weathered grey one, one gnawed by a squirrel |
| `nuts.avif` | `nuts.jpg` | an acorn in its cup, a bare one, a cup, a beech husk, beech nuts, a hazelnut, a horse chestnut, a sweet chestnut's burr, a maple's winged seed |
| `bark.avif` | `bark.jpg` | flakes of pine bark, oak bark, a curl of birch bark, splinters, rotten wood, bark with lichen |
| `shells.avif` | `shells.jpg` | weathered shells of a North Sea beach: mussel, cockle, limpet, periwinkle, razor clam, scallop, whelk, oyster, tellin |
| `twigs.avif` | `twigs.jpg` | thin broken fallen twigs, brown and grey, one with lichen, one peeling |
| `tropic.avif` | `tropic.jpg` | dead leaves of a rainforest's floor: fig, cecropia, mango, one eaten to holes, a skeleton |
| `seaweed.avif` | `seaweed.jpg` | bladderwrack, kelp, sea lettuce, dulse, cord weed, driftwood, a skate's egg case, coralline weed |
| `rosettes.avif` | `rosettes.jpg` | low plants from above: plantains, dandelion, daisy, clover, a moss cushion, silverweed, a tuft of grass, thyme |

Built by `node tools/scans/build-bits.mjs`. The thumbnails of `lab/assets/ground/` are grounds made by the maker (`tools/scans/ground-cards.mjs`).
