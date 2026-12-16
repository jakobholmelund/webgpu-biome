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
