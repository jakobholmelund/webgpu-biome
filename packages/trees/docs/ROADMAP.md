# Roadmap: Botanical Studio MCP, Global Flora, Ecosystem Packages, and Next-Gen WebGPU Rendering

This document records the architecture and near-term execution plan for `webgpu-trees` and its sister WebGPU vegetation packages: accelerating species and scene authoring through a **Botanical Studio MCP server**, scaling to global biomes with AI-grounded botanical references, pushing WebGPU lighting and realism further, modelling root-to-ground and tree-dwelling life, cleanly separating **trees**, **grass**, **flora (undergrowth)**, and **biome**, and pointing toward a living 3D forest-and-garden game inspired by [*Seed Happens*](https://seedhappens.fly.dev).

---

## 0. Shipped Foundation Milestone (Clean Green Baseline)

Before opening the Botanical Studio MCP and global biome tracks, the core WebGPU rendering, scattering, reference, and root-collar foundation is complete and verified:
- **SOTA WebGPU Distant Rendering & Environment**: Octahedral impostor baking (`src/impostor.ts`), GPU Hi-Z depth occlusion & screen-space canopy shadow pyramid (`src/hiz.ts`), tile-culled deferred visibility buffer (`src/visibility.ts` `splat` mode: `8×8` compute patch binning + `16×16` active-tile resolve at 120 fps on 30k-tree courses), physical sky & aerial perspective (`src/atmosphere.ts`), Poisson/biome stand scattering (`src/scatter.ts`), vertical bark seam breaking (`stochasticBark`), and 4-stage ontogeny (`lifeStageSizes()` in `src/age.ts`).
- **References & Botanical Fidelity**: 321 AI-generated reference pictures across all 46 species (`lab/references/manifest.json`), reference-grounded species tuning (`src/species.ts`), natural trunk forks (`src/grow.ts`), and **watertight radiating surface roots + ground-contact soil/moss collar shading** (`src/geometry.ts`, `src/engine.ts`, `test/roots.test.ts`).

---

## 1. Force Multiplier First: "Botanical Studio" MCP Server

Every tree in `webgpu-trees` is pure declarative data ([`TreeSpecies`](../src/species.ts) + [`ScanLook`](../src/scans.ts)), and [`grow.ts`](../src/grow.ts), [`geometry.ts`](../src/geometry.ts), [`checkSpecies`](../src/species.ts), [`grownOutline`](../test/outline.test.ts), and [`variantCosts`](../tools/cost/proxy.ts) all run headless in Node.js in milliseconds. Exposing this pipeline over MCP turns AI assistants into direct 3D botanical collaborators and dramatically speeds up Sections 2–6 below.

### Staged Rollout
1. **Phase 1 — Core Botanical Designer + `ScanLook` Pairing + Live `/lab/` Sync (`mcp/`):**
   - Tools (`list_species`, `get_species_schema`, `design_tree`, `push_to_lab`, `save_species`) that translate a natural-language description (*"wind-sculpted Japanese black pine on a sea cliff"*, *"rainforest Ceiba emergent"*) into a validated `TreeSpecies` row paired with a `ScanLook` (`bark` scan set, tile scale, foot/upper bark colour transition, `leaves` sprite sheet, `leafCm`, `leafWidth`, `leafBend`, `needleCm`, `brush` — with optional custom scan generation via `tools/scans`).
   - Runs `checkSpecies`, grows multiple seeds, and returns exact metrics back to the model in ~20 ms (crown outline profile, limb/fork geometry, clump counts, and GPU card/vertex cost) plus pushes updates live over a Vite dev WebSocket straight into the open `/lab/` session.
2. **Phase 2 — Multimodal Visual Render-and-Critique Loop:**
   - Adds a WebGPU snapshot tool rendering the standard studio camera views (`tee`, `60m`, `under`, `foot`, `ages`, `bare`) and returning the PNGs directly in MCP tool outputs so a vision-capable agent can visually inspect its generated 3D tree and iteratively tune `limbCurve`, `canopyLift`, `pads`, `openness`, and bark/leaf tones until it matches reality.
3. **Phase 3 — Embedded 3D WebGPU MCP App & Biome/Stand Composer:**
   - Packages an interactive 3D WebGPU viewport as an MCP App widget (orbit, wind, Bare Wood, Real/Painterly, Save to library) directly inside the chat/IDE side pane.
   - Adds stand & scene composition tools (`compose_stand`, `scatter.ts`, `stand.ts`, `atmosphere.ts`) to turn landscape descriptions (*"misty Danish coastal dune with Corsican pine, sea buckthorn, and gorse"*) into live multi-species scenes and exportable `Preset` / `TreeInstance[]` buffers.

---

## 2. Global Species & Biome Catalog (AI Reference Pipeline)

Generating multi-angle botanical references (`tee`, `60m`, `under`, `foot`, `bare-*`, `ages`, `ages-bare`) shows that modern image models capture species-specific crown stratification, winter branching, bark plates, and age allometry with remarkable accuracy. Paired with quantitative allometry in [`MORPHOLOGY.md`](MORPHOLOGY.md) and the Section 1 MCP server, this gives us a repeatable pipeline to cover forests, woodlands, and jungles worldwide rather than just temperate parkland trees.

### Planned Biome Packs & Architecture Additions
| Biome | Representative Genera / Forms | Structural Additions Needed in `grow.ts` |
| --- | --- | --- |
| **Temperate Broadleaf & Mixed** | Oaks, beeches, maples, birches, alders, willows, poplars, limes, hawthorns, elders, heathland shrubs | Covered cleanly; refine split-trunk saddles & terrain-draped surface roots |
| **Boreal Taiga & Subalpine** | Spruces, firs, larches, birches, dwarf krummholz pines | Wind-flagged asymmetric leaders, snow-shedding narrow spire deflection |
| **Mediterranean & Chaparral** | Stone pine, Aleppo pine, holm/cork oaks, olive, cypress, arbutus, *garrigue* scrub | Gnarled twist grain, sclerophyllous cushion plates, multi-stem coppice forms |
| **Tropical Lowland & Cloud Rainforest** | *Dipterocarps*, *Ceiba* / kapok emergents, *Ficus* strangler figs, tree ferns, *Cecropia*, bananas, bamboos | Plank buttresses, stilt/prop roots, aerial hanging roots, culm-ringed bamboo clumps, layered emerald emergents |
| **Subtropical Savanna & Monsoon** | *Acacia* flat-topped umbrella thorns, baobabs (*Adansonia*), *Eucalyptus* woodlands | Ultra-wide flat table crowns (`crownRound`), bottle/pachycaul trunks |
| **Wetlands & Mangroves** | *Rhizophora* red mangrove, bald cypress (*Taxodium*), tupelo | Arched stilt-root cages, cypress knees above waterlines |

Every new species pack goes through the same loop: gather primary allometric data + generate the 5–9 reference views -> inspect against the gallery side-by-side (`lab/gallery.html`) -> author/tune via the Botanical Studio MCP and commit to `src/species.ts`.

---

## 3. Package Architecture: Where Undergrowth, Lyng, Ferns, Flowers, and Fungi Live

A clean boundary across libraries keeps each renderer fast, focused, and easy to maintain:

```text
  webgpu-biome   (orchestrates soil, climate, light map, terrain, ecosystems)
   ├── webgpu-trees   (woody trees, palms, tall shrubs + tree-hosted epiphytes)
   ├── webgpu-flora   (discrete undergrowth: heather/lyng, ferns, herbs, forest fungi)
   └── webgpu-grass   (continuous heightfield turf: grass blades + tiny meadow flowers)
```

Why split **`webgpu-flora`** out instead of forcing *lyng* (heather), ferns, or mushrooms into `webgpu-grass` or `webgpu-trees`?

1. **`webgpu-trees`** is built around woody skeletons (`woodLines`), pipe-model taper, seasonal leaf cards/sheets, and `TREE_FIELDS` multi-tier culling (`near` -> `mid` -> `far` -> `impostor` / `splat`). That machinery is ideal for **trees, palms, woody shrubs** (`gorse`, `hawthorn`, `sea-buckthorn`, `scotch-broom`), AND **tree-hosted epiphytes** (bark moss, lichens, climbing ivy/lianas, bracket fungi) because all of those bind directly to the tree's `woodLines` splines, surface normals, and `lightBox`.
2. **`webgpu-grass`** is specialized for high-density continuous heightfield carpets (hundreds of thousands of GPU-instanced ribbon blades driven by dense spatial grids, mowing/trampler maps, and travelling wind waves). **Small meadow & lawn flowers** (daisies, clover, buttercups, dandelions) that grow *inside* the turf carpet and obey the same mowing height and wind waves belong naturally in **`webgpu-grass`**.
3. **`webgpu-flora`** (new sibling package) should own **discrete, mid-scale forest-floor and heathland plants** (roughly 5 cm–1.5 m) that neither mow like grass nor grow pipe-model trunks like trees:
   - **Sub-shrubs / dwarf ericoids**: Heather / *lyng* (*Calluna vulgaris*, *Erica*), bilberry/blueberry (*Vaccinium*), crowberry — dense woody cushion carpets built as 2-tier micro-shrub cards + impostors with late-summer purple bloom driven by `environment.day`.
   - **Ferns & cycads**: Woodland lady fern, bracken (*Pteridium*), sword fern, ostrich fern — radial rosettes of arched pinnate frond strips (`sheetPieces`-style curved quads, far cheaper than woody skeletons).
   - **Woodland forbs & tropical groundcover**: Wood anemone, ramsons, bluebells, clover patches, forest sedges/rushes, tropical *Monstera* / *Philodendron* / ginger clumps.
   - **Fallen deadwood & forest-floor mushrooms / fungi**: Clustered chanterelles, fly agaric (*Amanita*), boletus, inkcaps, and mossy nurse logs placed via moisture, shade (`trees.sunAt(xz)`), and host-tree mycorrhizal proximity.
4. **`webgpu-biome`** composes all three packages over shared GPU resources and ecological rules:
   - Passes `trees.sunAt(xz)` and leaf-litter / mycorrhizal proximity fields into `flora` and `grass` (so heather thrives in bright acidic sandy clearings, ferns thrive in cool dappled shade at 15–45% sky light, meadow grass closes where shade deepens, and fly agaric fruits under silver birch and pines in autumn).
   - Shares one `environment` (`sun`, `wind`, `day`, `air`) and terrain height/moisture/slope/pH/occlusion pyramid (`hiz.ts`).

---

## 4. Root-to-Ground Transition

1. **Radiating Surface Roots & Root Collar Darkening (`Tier 0` — Shipped)**: Mature flared near-tier stems emit `3–6` watertight, buttress-aligned tapering root tubes (`woodPieces` in `src/geometry.ts`) that hug `y ≈ 0` and dive cleanly underground, anchored by ground-contact darkening and collar moss in `woodMaterial` (`src/engine.ts`).
2. **Terrain-Aware Adaptation & Soil Litter Skirt**: Pass a terrain height / slope sampler (CPU or GPU heightmap) to the wood vertex shader so root splines and root flares conform to arbitrary sloped terrain rather than a horizontal plane, paired with a leaf-litter/duff ground apron (`0.3–1.2 m` radius).
3. **High Plank Buttresses, Stilt Roots & Knees**: Extend per-species root forms for tropical rainforest emergents (`Ceiba`, *Dipterocarps*), wetland cypresses (*Taxodium* knees), and *Rhizophora* mangroves.
4. **Host-Supplied Roots That Read as Roots (`webgpu-trees` + `webgpu-grass`)**: Today's `0.2.1` host-supplied roots (`roots` / `setRoots`) read as clean tapered cones stuck onto a smooth Raile trunk foot. Keep the `0.2.1` physics contract (`[x, y, z, radius]` points, tapered capsule chain, drawn within `5 mm` of the collider where a ball can touch), and rework everything the contract leaves free:
   1. **The join with the trunk:** A root grows organically out of the foot — the trunk's bark and colour continue onto it with no seam, and the foot swells smoothly toward each root (staying inside the host's Raile `stump` envelope, or outside it only where the root itself already is).
   2. **The centre line between points:** Draw a smooth curve through the control points rather than straight segments with corners, staying within `5 mm` of the tapered capsule chain (and document how many points per root we can support if raising beyond `0.2.1`'s `4`).
   3. **The cross-section:** Flatter along the top, broader at the ground, and organically irregular along its length — not a uniform half-round tube — while staying within the `5 mm` upper-surface tolerance.
   4. **Bark:** Use the species' own bark texture and relief running continuously along the root, worn smoother and paler on top where feet and mowers pass, and darker in the creases and ground recesses.
   5. **Where it meets the ground:** Blend soil and thin grass against its sides, with the root tip dipping and sinking cleanly into the ground rather than ending in a sharp cone tip resting on top of it.
   6. **Fine roots:** Optional small side roots, surface knuckles, and spur ripples kept under `5 mm` proud (so they never interfere with ball physics) to break up single clean tubes.
   - **Grass root exclusion:** Add a way for the host to pass root locations or a root exclusion mask to `webgpu-grass` (or export one from `webgpu-trees` for the host/game to forward) so grass blades do not poke through exposed root wood.
   - **Done looks like:** From a low camera `2` to `5 m` from a rooted tree with grass enabled, the trunk foot and roots read as one continuous piece of wood; verified with before-and-after captures of the same tree from that view.

---

## 5. Tree-Dwelling Life: Lianas, Ivy, Lichens, Moss & Fungi

A living wood differs from a specimen sculpture mostly in what grows *on* the bark:
- **Crustose & Foliose Bark Lichens + Beard Lichens**: Noise-driven pale grey-green / sulfur-yellow lichen colonies seeded on rough/sun-dappled upper bark alongside the existing groove moss, plus hanging hair-lichen curtains (*Usnea* / Spanish moss) attached as alpha-cutout strips along humid lower limbs.
- **Climbing Vines & Tropical Lianas**:
  - Trunk-hugging woody creepers (*Hedera helix* / ivy) winding helically up `woodLines` splines with their own glossy winter-green leaf cards.
  - Free-hanging rainforest lianas draped in catenary curves between scaffold limbs, animated in the vertex shader using the anchor limbs' `windAt()` displacements.
- **Saprotrophic & Bracket Fungi**: Instanced semicircular shelf/conk brackets (*Fomes fomentarius*, *Trametes*, chicken-of-the-woods) sprouted normal to aged trunk bark, wounds, and deadwood stubs (`boleStubs`), driven by humidity and shade.

---

## 6. Next-Generation WebGPU Lighting & Atmosphere

Moving further with WebGPU compute + TSL gives huge realism gains without breaking real-time budgets:
1. **Cascaded Deep-Opacity / Transmittance Shadow Maps (DOT / Fourier Opacity Maps)**: Real-time wind-animated dappled tree-on-ground and tree-on-tree shadows (replacing static `bakeShade` alone) so sunlight filters visibly through moving leaves onto trunks, undergrowth, and neighbouring crowns.
2. **Dual-Scattering & Micro-Cuticle Specular on Leaves & Needles**: Model forward + backward multiple scattering inside conifer needle pads and waxy broadleaves, plus GGX clearcoat/cuticle specular highlights catching sky/sun glints (and heightened gloss when wet in rain).
3. **World-Space Indirect Canopy Bounce & Horizon AO**: Low-resolution 3D voxel/probe grid propagating green leaf-filtered bounce light onto shaded lower trunks, forest floors, and interior limbs.
4. **Full-Year Phenology & Dynamic Weather**: Drive `environment.day` smoothly across budburst (fresh lime spring shoots), summer maturity, species-by-species autumn colour progression, leaf-fall thinning (`0..1` foliage retention), winter snow pillows on horizontal conifer boughs/pads, and wind gusts coupled cleanly to rigid-limb bending (`windAt` damping large cushions and turning gusts into coherent branch waves rather than per-quad jitter).

---

## 7. Long-Term Vision: A 3D Living Forest & Garden Game

Longer term, these packages can power a serene 3D ecological gardening and forest-building game—taking the spirit of [*Seed Happens*](https://seedhappens.fly.dev) into a living, sunlit 3D WebGPU world:
- Plant seeds, cuttings, and understory companions (*lyng*, ferns, wildflowers, inoculated mycorrhizal fungi) and watch real botanical growth unfold across seasons using `lifeStageSizes()` and species succession rules.
- Sculpt stands and clearings through light, shelter, pruning, and coppicing: opening a canopy gap lets wildflowers and birch seedlings rush in; sheltering an understory lets shade-tolerant beech, ferns, and mosses take hold while lianas and lichens colonize veteran oaks.
- Wander freely from tee/path distance right down under the canopy (`foot` / `under` camera proximity), listening to wind sweeping across distinct species silhouettes in real time.
- Collect seeds from standout specimens and breed heirloom woodland cultivars across generations in an interactive arboretum nursery (Section 8).

---

## 8. Evolutionary Tree Genetics & Interactive Cultivar Breeding ("Arboretum DNA")

Because every tree in `webgpu-trees` is pure declarative data (`TreeSpecies` + `ScanLook` + `TreeSpeciesPhenology`), grown deterministically on the CPU in milliseconds (`growTree`), and bounded by `checkSpecies`, the architecture maps naturally onto interactive evolutionary breeding (a 3D botanical descendant of Dawkins *Biomorphs* and Karl Sims's interactive evolution):

1. **Declarative Genotype (`TreeGenome`) → Phenotype (`TreeSpecies` + `ScanLook`)**:
   - Encode continuous and discrete traits as normalized `[0, 1]` alleles (or diploid `[a, b]` pairs with dominance so hidden recessive traits can resurface later) grouped into **5 linked biological loci** so crossover keeps forms coherent rather than scrambled:
     1. *Architecture & Apical Dominance*: `architecture`, `leader`, `stems`, `scaffolds`, `whorl`, `whorlsPerMetre`
     2. *Crown Allometry & Silhouette*: `shape`, `height`, `crownRadius`, `crownBase`, `crownPeak`, `crownRound`, `lobes`, `foliageDepth`, `openness`
     3. *Tropism & Wood Mechanics*: `branchAngle`, `limbAngle`, `bend`, `limbCurve`, `crooked`, `shed`, `boleStubs`, `trunkRadius` pipe-model taper
     4. *Foliage & Bark Surface*: `leafKind`, `leafCm`, `leafWidth`, `leafBend`, spring/autumn pigment shifts, bark scan family & furrow scale
     5. *Phenology & Niche Tolerance*: budburst/senescence timing and shade, moisture, pH, and wind-exposure envelopes
2. **Interactive $(\mu + \lambda)$ Nursery Breeding Loop**:
   - Plant a cohort of **9–12 trees** in a clearing (mutated off one founder species or crossed between two compatible parents), inspect both full-leaf silhouettes and `bare` winter skeletons side-by-side, pick `1–3` favorites (or keep one elite parent untouched), and breed the next generation.
   - Use linked-locus **BLX-$\alpha$ crossover** (allowing controlled transgressive extremes—deep weeping boughs, flat wind-pruned bonsai plates, cathedral oak domes), an adjustable mutation slider (subtle garden selection vs. wild exploration), per-locus trait locks (e.g., lock bark/foliage and evolve silhouette only), and automatic `checkSpecies` + pipe-model mechanical viability guards.
3. **Environment-Driven Plasticity ($G \times E$)**:
   - `growTree` and `stand.ts` already adapt growth to neighbour shade and wind exposure, so planting identical DNA inside a crowded forest stand vs. a windswept headland produces two distinct, botanically believable forms.
4. **Dual Payoff (Authoring Tool & Living Sandbox)**:
   - Export any evolved beauty as a reusable `TreeSpecies` cultivar preset or compact shareable DNA seed string (also usable inside Botanical Studio MCP workflows), and let the §7 living forest game drive wind cross-pollination and natural seedling recruitment filtered by `webgpu-biome` niche fitness.
