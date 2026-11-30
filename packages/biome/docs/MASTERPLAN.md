# `webgpu-biome` Masterplan & Technical Architecture

The ecology and rendering roadmap below records the original incubator layout. The library masterplan supersedes its sibling-repository proposal and defines the migration to four independently installable libraries with biome as their reference host. [Library masterplan](./LIBRARY_MASTERPLAN.md)

A unified blueprint for realistic WebGPU ecosystems in `three.js` (`three/webgpu` + TSL), growing out of Couch Golf Club (`worldgolf`), [`webgpu-trees`](../trees), [`webgpu-grass`](../grass), and the planned `webgpu-flora` undergrowth package.

---

## 1. Extracted Foundation from `webgpu-trees` Roadmap

Everything below synthesizes and advances the architecture already captured in [`trees/docs/ROADMAP.md`](../trees/docs/ROADMAP.md):

### 1.1 Shipped Baseline (`trees` §0)
- **Distant Rendering & Environment**: GPU-baked hemi-octahedral impostors (`impostor.ts`), GPU Hi-Z depth & canopy occlusion pyramid (`hiz.ts`), tile-culled deferred visibility splatting (`visibility.ts` `splat`: `8x8` compute patch binning + `16x16` active-tile resolve at 120 fps on 30k-tree scenes), physically based Rayleigh/Mie/Ozone sky & height-integrated aerial perspective (`atmosphere.ts`), CPU/GPU terrain scattering (`scatter.ts`), vertical bark seam breaking (`stochasticBark`), and 4-stage ontogeny (`lifeStageSizes()` in `age.ts`).
- **Botanical Fidelity**: 321 studio reference photographs across 46 species (`lab/references/manifest.json`), TALLO-calibrated species allometry (`MORPHOLOGY.md`, `species.ts`), natural trunk forks (`grow.ts`), and watertight radiating surface roots with moss/soil collar shading (`geometry.ts`, `engine.ts`, `test/roots.test.ts`).
- **Turf & Meadow Flowers (`webgpu-grass`)**: Multi-tier camera-centred blades (`near` -> `peak` -> `mid` -> `far` tufts -> `horizonLod`), hex-tiled ground relief, mowing stripes, trample memory, multi-species `GrassMix` colony math (`mixshare.ts`), and 19 turf/meadow `FLOWERS` gated by `world.shelter(xz)` and Ellenberg light values.

### 1.2 The Five-Package Ecosystem Split (`trees` §3 + Geology)
```text
webgpu-biome   (orchestrates soil, climate, canopy light, macro mountain terrain, niche rules)
 ├── webgpu-trees   (woody trees, palms, tall shrubs + tree-hosted epiphytes)
 ├── webgpu-rocks   (3D fractured geology: cliff slabs, boulders/erratics, talus scree, cobbles)
 ├── webgpu-flora   (discrete undergrowth: heather/lyng, ferns, forbs, forest fungi, deadwood)
 └── webgpu-grass   (continuous heightfield turf: grass blades + tiny meadow/lawn flowers)
```

Boundary rationale:
1. **`webgpu-trees`** owns woody skeletons (`woodLines`), pipe-model taper, palms, tall shrubs (`Gorse`, `Hawthorn`, `Sea buckthorn`, `Scotch broom`, `Blackthorn`, `Elder`), and **tree-hosted epiphytes** (bark moss, crustose/foliose/beard lichens, helical climbing ivy, catenary lianas, bracket fungi on `boleStubs`) because all of those bind directly to trunk/limb splines, bark normals, `windAt()`, and `lightBox`.
2. **`webgpu-grass`** owns dense continuous heightfield carpets driven by spatial grids, mowing/trampler maps, and travelling wind waves, plus **small turf/meadow flowers** (daisy, buttercup, clover, harebell, knapweed, thrift, sea aster) that obey mowing height and turf wind.
3. **`webgpu-flora`** owns **discrete mid-scale plants (`5 cm - 1.5 m`)** that neither mow like turf nor grow pipe-model trunks:
   - Dwarf ericoids / sub-shrubs: heather / *lyng* (*Calluna vulgaris*, *Erica*), bilberry (*Vaccinium*), crowberry.
   - Ferns & cycads: lady fern, bracken (*Pteridium*), sword fern, ostrich fern.
   - Woodland forbs & tropical groundcover: wood anemone, ramsons, bluebells, forest sedges, *Monstera* / *Philodendron* clumps.
   - Fallen deadwood & forest-floor fungi: chanterelles, *Amanita* fly agaric, boletus, inkcaps, mossy nurse logs.
4. **`webgpu-biome`** is the sole composition layer above them, sharing climate, terrain, edaphic fields, canopy feedback, unified forest-floor rendering, and ecological niche rules.

### 1.3 Parallel Tracks from `trees` Roadmap (§1, §2, §4–§7)
- **Botanical Studio MCP (`trees` §1)**: Headless ~20 ms tree/look authoring + live `/lab/` WebSocket sync -> multimodal PNG render-and-critique (`tee`, `60m`, `under`, `foot`, `ages`, `bare`) -> embedded 3D WebGPU MCP App & multi-species Biome/Stand Composer.
- **Global Biome Packs (`trees` §2)**: Temperate Broadleaf & Mixed, Boreal Taiga & Subalpine, Mediterranean & Chaparral (*garrigue*), Tropical Lowland & Cloud Rainforest, Subtropical Savanna & Monsoon, and Wetlands & Mangroves.
- **Root-to-Ground & Epiphytes (`trees` §4–§5)**: Terrain-sloped root splines + `0.3-1.2 m` leaf-litter/duff ground aprons, plank buttresses/stilt roots/cypress knees, bark & beard lichens, climbing ivy/lianas, and bracket fungi.
- **Next-Gen WebGPU Lighting & Phenology (`trees` §6)**: Cascaded deep-opacity/Fourier transmittance shadow maps for real-time wind-dappled sun, dual-scattering + GGX micro-cuticle leaf specular (including rain gloss), world-space green canopy bounce probes, and 365-day phenology (budburst, autumn colour, `0..1` leaf retention, winter snow pillows, coherent branch-wave gusts).
- **Long-Term Game & Breeding Vision (`trees` §7–§8)**: A living 3D forest-and-garden ecological sandbox inspired by *Seed Happens* — planting seeds, cuttings, and mycorrhizal fungi, opening canopy gaps via pruning/coppicing, watching real succession unfold across seasons, and interactively breeding heirloom tree cultivars via a `TreeGenome` evolutionary pipeline.

---

## 2. Codebase Seam & GPU Budget Analysis

Inspecting `trees/src/engine.ts`, `grass/src/engine.ts`, `grass/src/field.ts`, and `grass/src/flowers.ts` establishes the exact contracts `webgpu-biome` bridges:

| Seam | Current State | `webgpu-biome` Responsibility |
| --- | --- | --- |
| **Zero-Coupling Walls** | `trees` and `grass` import only `three` (`^0.187.0`). | Keep `trees`, `grass`, and `flora` strictly independent; `webgpu-biome` imports only their `src/index.ts` public faces. |
| **Direct Sun & Haze** | `trees.sunAt(xz)` -> `grass` `WorldLight.sun(xz)`. `atmosphere.air(colour, at)` -> both `TreeWorld.air` and `WorldLight.air`. | Derive `sun`, `sunTint`, `shadeTint` from one `climate` ephemeris + `atmosphere`, and trigger `trees.bakeShade` automatically when sun angles shift. |
| **Canopy Shelter, Sky & Litter** | `grass` already accepts `world.shelter(xz)`, `world.sky(xz)`, `world.tint(xz)`, `world.light(xz)`, while `trees` only exported `sunAt(xz)`. | `canopy.ts` computes sun-invariant `shelter(xz)`, hemispherical `sky(xz)`, `litter(xz)`, `coniferShare(xz)`, and `mycorrhiza(xz)` from placed `TreeInstance[]`. |
| **Unified Terrain & Soil** | `grass` uses `HeightSource` (SSBO) + `MapSource`; `trees` uses CPU `heightAt` or `terrainTex`. | `substrate.ts` implements `HeightSource` directly via a read-only `StorageBufferAttribute` (`vec4`: height + normal) and packs `moisture`, `soilPh`, `fertility`, `exposure` into one `RGBA8` `edaphicTex`. |
| **16-Texture WebGPU Ceiling** | WebGPU guarantees 16 sampled textures per shader stage; `grass.groundShade(xz)` consumes 3–4 slots (plus shared `noise`). | Store height/normals in SSBOs (0 texture slots), share one 4-channel `noise` texture across `grass` and `ground.ts`, and pack `edaphicTex` (1 slot) + `canopyTex` (1 slot). |
| **Forest Floor Seam** | Where `NO_GRASS` sits under woods or on dunes/crags, `grass` draws nothing. | `ground.ts` renders the unified terrain & forest floor (sand, peat, loam, rock scree, deciduous duff, pine needle mat, bryophyte moss) blended seamlessly with `grass.groundColor(xz)` and `grass.light(normalWorld)`. |

---

## 3. `webgpu-biome` Core Architecture (`src/`)

```text
BiomeRecipe ──► climate.ts    (solar ephemeris, atmosphere LUT, coherent wind, 365-day phenology)
                    │
                    ▼
                substrate.ts  (height/normal SSBO, TWI moisture, soil pH, fertility, exposure)
                    │
                    ▼
                ecotone.ts ──► Stage 1: Overstory (trees + shrubs + age cohorts) ──► webgpu-trees
                    │                                                                    │
                    ▼                                                                    │
                canopy.ts  ◄─────────────────────────────────────────────────────────────┘
                (shelter, sky, litter, coniferShare, mycorrhiza, green canopy bounce)
                    │
                    ├──► Stage 2 (Phase 1): Undergrowth ──► webgpu-flora (cushions, ferns, fungi)
                    │
                    ├──► Stage 3: Turf & Blooms ──────────► webgpu-grass (FieldMap + GrassMix)
                    │
                    └──► Stage 4: Forest Floor ───────────► ground.ts (mineral + duff + moss + grass blend)
```

### Module Breakdown
1. **`src/substrate.ts`**: Computes multi-scale concavity and Topographic Wetness Index (`moisture`), `soilPh`, `fertility`, and `exposure`; implements `HeightSource` via SSBO + `edaphicTex` RGBA8; exports deterministic CPU twin `sampleSubstrateCpu`.
2. **`src/canopy.ts`**: Spatially hashed canopy baker computing daily optical `shelter`, hemispherical `sky`, `litter` apron + `coniferShare`, and ectomycorrhizal `mycorrhiza` fields; exports `canopyTex` RGBA8 + TSL `WorldLight` hooks (`shelterAt`, `skyAt`, `tintAt`, `lightAt`).
3. **`src/climate.ts`**: Exact solar azimuth/elevation (`evalSolarDirection`), continuous 365-day `evalPhenology` (`foliageRetention`, `springFlush`, `autumnTurn`, `strains`, `heatherBloom`, `fungiSeason`), physically grounded `evalDaylightTints`, and wind vector utilities.
4. **`src/ecotone.ts`**: Declarative `NicheEnvelope` suitability scoring (`nicheScore`) and deterministic 3-stage `solveBiomeStrata` converting `(SubstrateGrid, EcotoneRules)` into `TreeInstance[]` (`TREE_STRIDE`), `CanopyFields`, and a canopy/litter/slope-aware `GrassMap`.
5. **`src/recipes.ts`**: Curated `BIOME_RECIPES` (`woodlandMeadow`, `danishCoastalHeath`, `montaneValley`) using real species from `webgpu-trees` `ALL_SPECIES` and `webgpu-grass` `GRASSES` / `FLOWERS`.
6. **`src/ground.ts`**: Shared 4-channel tiling `noise` texture + TSL `MeshBasicNodeMaterial` rendering mineral soils, steep fractured rock, deciduous/conifer duff, shaded moss, and seamless transitions into `grass.groundColor`.
7. **`src/engine.ts` & `src/index.ts`**: `createBiome` orchestrator managing lifecycle, automatic sun-tracked `trees.bakeShade`, `grass.bakeGround`, live climate/season/look updates, stats, and disposal.

---

## 4. Planned `webgpu-flora` Architecture (Phase 1)

`webgpu-flora` will be prototyped during Phase 1 before graduating to its own sibling repo (`/Users/jakob/Dev/flora`):
- **4 Parametric Archetypes** (pure plain-data `FloraSpecies`, GPU compute frustum/Hi-Z compaction, TSL vertex animation):
  1. `cushion` — *Calluna* heather / *lyng*, *Erica*, *Vaccinium* bilberry, crowberry (hemisphere of layered micro-sprig cards + seasonal bloom color, melting to normal-mapped domes beyond 25 m).
  2. `rosette` — Bracken, lady fern, sword fern, ostrich fern, forest sedges, *Monstera* (radial arched pinnate frond strips with spring crosier unfurl & autumn russet dieback).
  3. `forb` — Bluebells, wood anemone, ramsons, foxglove (basal leaf rosette + instanced nodding bell/spike/umbel stalks).
  4. `fungi` & `deadwood` — *Amanita*, chanterelles, boletus, mossy nurse logs placed via `canopy.mycorrhiza` + `substrate.moisture` + `climate.fungiSeason`.

---

## 4.5 Planned `webgpu-rocks` Architecture (Shipped Incubator in `src/rocks/`)

While macro mountain relief (`montane-ridge`), hydrology, and triplanar stratified cliff/scree shading live inside `substrate.ts` + `ground.ts`, discrete 3D geology lives in zero-coupled `src/rocks/` (`three` only, ready to graduate to `/Users/jakob/Dev/rocks` and drop standalone into Couch Golf):
- **4 Procedural Archetypes (`ROCK_ARCHETYPES`)**:
  1. `erratic` — granite erratics, mossy woodland boulders, coastal granite outcrops (`162`-vertex Voronoi-planed forms, sunk base `embed` so boulders never float on slopes).
  2. `cliff` — contour-aligned `alpineSchistCrag` & `limestoneKarstLedge` stepped slabs anchored on `-Z` into the hillside with overhanging strata ledges jutting downslope on `+Z`, also feeding `depthScene` for hardware Hi-Z occlusion.
  3. `talus` — compound angular fractured `screeTalus` aprons settling in concave cliff-foot hollows (`minConcavity`).
  4. `cobble` — water-worn `riverCobbles` and `coastalShingle` across streambeds and dune blowouts.
- **Tactile Ecological Coupling**: rocks suppress grass (`BARE_GROUND`) and tree trunks inside `rockCoverGrid`, and stamp a damp/sheltered `haloGrid` around boulders & cliffs so woodland ferns naturally hug rock bases.

---

## 5. Phased Execution Roadmap

- **Phase 0 — `webgpu-biome` Foundation & `trees` + `grass` Unification** *(Shipped)*
  - Core engine (`substrate`, `canopy`, `climate`, `ecotone`, `recipes`, `ground`, `engine`) + 3 ecological lab scenes + unit & boundary test suite.
- **Phase 1 — `webgpu-flora` Undergrowth Integration** *(Shipped inside `src/flora/`)*
  - Isolated `src/flora/` module (`species`, `geometry`, `scatter`, `engine`) with 16 species across 5 parametric TSL archetypes (`cushion`, `rosette`, `forb`, `fungi`, `deadwood`), GPU compute frustum/season compaction, Thomas-cluster colony scattering, turf suppression under *lyng* cushions, and edge-feathered `ground.ts` transitions. Ready to graduate to `/Users/jakob/Dev/flora`.
- **Phase 2 — Sloped Surface Roots, Epiphytes, Shared Prepass & Biome Studio MCP** *(Shipped)*
  - Sloped-terrain root conformity (`TreeWorld.ground`) and crustose bark lichens (`TreeStyle.lichen`) in `webgpu-trees`; zero-SSBO `HalfFloatType` `heightTex` (`sampleHeightTex`), root-collar humus/moss aprons, 3D tree-hosted epiphytes (`tinderConk`, `sulphurShelf`, `climbingIvy`, `beardLichen`), drifting cloud shadows (`cloudSunAt`), `256×128` terrain Hi-Z depth prepass (`trees.setDepthTexture`), and unified Biome Studio MCP server (`mcp/`) with `/__mcp/` live push & capture bridge.
- **Phase 2.5 — `webgpu-rocks` 3D Geology & Triplanar Mountain Strata** *(Shipped inside `src/rocks/`)*
  - Zero-coupled `src/rocks/` incubator (`species`, `geometry`, `scatter`, `engine`) with 8 lithologies across 4 procedural archetypes (`erratic`, `cliff`, `talus`, `cobble`), triplanar mountain cliff strata & scree transitions in `ground.ts`, contour-aligned cliff placement, boulder-base fern micro-habitat halos, tree/turf footprint masks, and `cliff`/`erratic` inclusion in the `256×128` Hi-Z depth prepass. Ready to graduate alongside `src/flora/`.
- **Phase 3 — Wind-Dappled Shadows, Cuticle Specular, Seasonal Bounce & 365-Day Phenology** *(Shipped)*
  - Botanical per-species 365-day phenology in `webgpu-trees` (`src/phenology.ts`: spring budburst flush, oak/beech/birch/maple/*Larix* autumn senescence, twig-by-twig winter leaf-drop across near/mid/far tiers, impostors, and `bakeShade`), wind-animated penumbra & leaf-gap fleck `trees.sunAt(xz)`, waxy leaf cuticle specular + rain-wet bark sheen, dynamic green → amber → winter-snow canopy bounce in `canopy.ts`, and winter snow accumulation across `ground.ts`, `trees`, `rocks`, `flora`, and frosted turf.
- **Phase 4 — Botanical Studio & Biome Composer MCP** *(Shipped)*
  - Headless MCP authoring (`get_biome_guide`, `inspect_biome`, `design_tree_for_biome`), `compose_biome` custom ecosystem validation + live `/__mcp/push` creation, and `capture_biome_views` multimodal WebGPU PNG capture.
- **Phase 5 — Global Biome Packs & WebGPU Water** *(Shipped)*
  - Lightweight Beer-Lambert + Fresnel TSL `src/water.ts` surface (animated wind ripples, shoreline darkening & wet-shore snow ice), `karst-gorge` / `glacial-tarn` / `palm-lagoon` terrain morphologies, and 6 starter biomes: `woodlandMeadow`, `danishCoastalHeath`, `montaneValley`, `mediterraneanKarst`, `borealTaiga`, and `palmLagoon`.
- **Phase 6 — Living 3D Forest & Garden Sandbox**
  - Dynamic multi-season succession, seed/mycorrhiza planting, pruning/coppicing canopy gaps, and `foot`/`under` exploration inspired by *Seed Happens*.
- **Phase 7 — Evolutionary Tree Genetics & Interactive Cultivar Breeding ("Arboretum DNA")**
  - Add a declarative 5-locus `TreeGenome` layer (Architecture, Crown Allometry, Tropism & Wood Mechanics, Foliage & Bark Surface, Phenology & Niche Tolerance) decoding cleanly into `TreeSpecies` + `ScanLook` + `TreeSpeciesPhenology`, guarded by `checkSpecies` and pipe-model mechanical viability.
  - Build a 9–12 tree interactive $(\mu + \lambda)$ nursery clearing where users plant/cross founder trees, inspect leafed and `bare` skeletons, select `1–3` favorites, and iterate generations using linked-locus BLX-$\alpha$ crossover, adjustable mutation, and per-locus trait locks.
  - Pair genetic DNA with $G \times E$ phenotypic plasticity across `canopy.ts` / `substrate.ts` / `stand.ts`, shareable DNA / `TreeSpecies` cultivar export, and natural cross-pollination + niche selection in `ecotone.ts`.
