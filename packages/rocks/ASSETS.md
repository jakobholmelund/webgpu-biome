# Where the rock pictures come from

`webgpu-rocks` ships twelve pictures in `assets/` (`src/assets/` in the workspace): a colour (`.albedo.avif`) and a relief (`.normal.avif`, worked out from the colour's brightness) for five rocks and the moss laid on them.

**Licence.** Every source picture below is **AI-generated**: the project's owner made them for this project with
Nano Banana via Antigravity on 2026-11-29, from text prompts alone (given in full below; no reference images), and dedicates them, and
the pictures built from them, to the public domain under [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/). The code is MIT (`LICENSE`).

**How they are made.** The generated pictures are kept as PNGs in the workspace at
`packages/biome/tools/scans/raw/` (each identical, pixel for pixel, to the picture the tool returned).
`packages/biome/tools/scans/build.mjs` keys, tiles, grades and packs them into the `.avif` files shipped here.
The basalt colour is also toned there (since 0.3.1): its source came out far darker and more contrasty than basalt
(mean linear luminance 0.020, the 10th to 90th percentile 21× apart), so the build sets its mean to 0.08 and flattens
its contrast to 3.4× (`ROCK_TONE` in `build.mjs`); the relief is made from the untoned source, as before.

| Shipped files | Made from | Generated as |
|---|---|---|
| `granite.albedo.avif`, `granite.normal.avif` | `raw/granite.png` | `granite` |
| `slate_schist.albedo.avif`, `slate_schist.normal.avif` | `raw/slate_schist.png` | `slate_schist` |
| `sandstone.albedo.avif`, `sandstone.normal.avif` | `raw/sandstone.png` | `sandstone` |
| `limestone.albedo.avif`, `limestone.normal.avif` | `raw/limestone.png` | `limestone` |
| `basalt.albedo.avif`, `basalt.normal.avif` | `raw/basalt.png` | `basalt` |
| `bryophyte_moss.albedo.avif`, `bryophyte_moss.normal.avif` | `raw/bryophyte_moss.png` | `bryophyte_moss` |

## Prompts

- `granite` (2026-11-29T06:49:14Z, aspect 1:1): "Seamless-style orthographic straight-on PBR albedo surface texture photograph of coarse grey-buff crystalline granite rock face, filling the entire square frame edge-to-edge. Speckled pale pink and white feldspar crystals, glassy grey quartz, crisp black biotite mica flecks, and fine micro-pitting. Perfectly flat, even, shadowless diffuse overcast lighting, zero directional shadows, zero ambient occlusion vignette, zero perspective distortion, zero borders, zero text, sharp macro focus uniformly across the entire surface."
- `slate_schist` (2026-11-29T06:49:14Z, aspect 1:1): "Seamless-style orthographic straight-on PBR albedo surface texture photograph of dark blue-grey cleaved metamorphic slate and schist rock surface, filling the entire square frame edge-to-edge. Sharp laminar foliation cleavage plates, subtle angular micro-steps, fine mineral grain and subtle mineral sheen. Perfectly flat, even, shadowless diffuse overcast lighting, zero directional cast shadows, zero vignette, zero perspective distortion, zero borders, zero text, sharp focus edge-to-edge."
- `sandstone` (2026-11-29T06:49:14Z, aspect 1:1): "Seamless-style orthographic straight-on PBR albedo surface texture photograph of warm reddish-ochre stratified sedimentary sandstone rock surface, filling the entire square frame edge-to-edge. Crisp fine horizontal bedding laminae, visible fine quartz sand grain texture, subtle iron-oxide bands and warm terracotta-ochre mineral variations. Perfectly flat, even, shadowless diffuse overcast lighting, zero directional cast shadows, zero vignette, zero perspective distortion, zero borders, zero text, sharp macro detail uniformly across the frame."
- `limestone` (2026-11-29T06:49:14Z, aspect 1:1): "Seamless-style orthographic straight-on PBR albedo surface texture photograph of weathered pale grey-cream karst limestone rock surface, filling the entire square frame edge-to-edge. Crisp micro-fissures, fine solution pitting, delicate hairline white calcite veins, subtle matte chalky mineral texture. Perfectly flat, even, shadowless diffuse overcast lighting, zero directional cast shadows, zero vignette, zero perspective distortion, zero borders, zero text, uniform sharp focus across the entire frame."
- `basalt` (2026-11-29T06:49:14Z, aspect 1:1): "Seamless-style orthographic straight-on PBR albedo surface texture photograph of dark charcoal-black fine-grained vesicular basalt rock surface, filling the entire square frame edge-to-edge. Crisp fine fracture facets, dense aphanitic texture, and tiny scattered mineral vesicles and pores. Perfectly flat, even, shadowless diffuse overcast lighting, zero directional cast shadows, zero vignette, zero perspective distortion, zero borders, zero text, sharp focus uniformly edge-to-edge."
- `bryophyte_moss` (2026-11-29T06:49:14Z, aspect 1:1): "Seamless-style orthographic top-down macro botanical photograph of dense forest cushion moss (Polytrichum and Hypnum) filling the entire square frame edge-to-edge. Thousands of crisp tiny vibrant and deep green star-shaped moss shoots and fine feathery fronds packed tightly together with zero soil gaps. Perfectly flat, even, shadowless diffuse overcast lighting, zero directional cast shadows, zero depth-of-field blur, zero vignette, zero perspective distortion, zero borders, zero text."
