---
name: grass-studio
description: Author, validate, and visually critique natural grasses, sedges, and rushes in webgpu-grass using the Grass Studio MCP server (`webgpu-grass-studio`) and multi-view botanical reference plates. Use when tuning natural unmown grass morphology, seedheads, tussock spacing, or studio references, and keep cut golf turf calibrated via ball-lie/stripe views rather than AI images.
---

# Grass Studio Critique Workflow (`webgpu-grass`)

## 1. Know Which Path Applies
- **Natural grasses, sedges & rushes** (`redFescueRough`, `fescueInSeed`, `hayMeadow`, `marram`, `sheepsFescue`, `commonBent`, `yorkshireFog`, `sweetVernal`, `wavyHairGrass`, `creepingBent`, `saltmarshRush`, `softRush`): use the **Reference-Backed Visual Critique Loop** (`clump` + `grazing` + `sward`).
- **Cut turf** (`bentGreen`, `ryeFairway`, `bermudaFairway`, `poaGreen`, `kikuyuFairway`, `fescueGreen`, `bluegrassLawn`, etc.): **do NOT generate AI images** (image generators hallucinate tall lawn grass). Use `capture_grass_views` with `["ball-lie", "stripes"]` and inspect cut-end straw (`cutTip`), roller stripe contrast (`lay`), clonal patches, and measured blade width.

## 2. Generating Botanical Reference Cards (Natural Species Only)
For each new or uncalibrated natural species, keep `clump` and `grazing` visuals consistent with `/lab/`:
- **Clump plate (`clump`)**: *"Botanical studio illustration/photo of an isolated clump of \<Common name\> (\<Latin\>) on a small mound of bare dark-brown earth, clean flat pale sky-blue studio backdrop (#c6d6e2), eye slightly above ground at 35°, side lighting showing tussock fan angle, blade width, dead straw at base, and flower/seed panicles."*
- **Grazing plot (`grazing`)**: *"Low eye-height photograph (~30 cm off the ground) across an unmown monotypic stand of \<Common name\> (\<Latin\>) backlit by low morning sunlight (16° elevation), showing panicle seedhead haze, natural height scatter, dry straw underneath, and gentle wind sway."*

## 3. Critique & Iteration Loop
1. Call `get_grass_guide` and `list_grass_species` (`category: "natural"`) to inspect botanical ranges and nearest sibling species.
2. Call `design_grass` (`pushToLab: true`, `studioView: "clump"`) and check `diagnostics`:
   - Natural grasses must have `tip: "point"`, `lay: 0`, `cutTip: 0`, and (`height >= 0.05` → `tufted: true`).
3. Call `capture_grass_views` (`views: ["clump", "grazing", "sward"]`, `includeReferences: true`) and map visual issues to sliders:

| Visual Discrepancy | Parameters to Adjust |
| --- | --- |
| Looks too even / manicured like a lawn | Raise `heightSpread` (`0.6..0.9`), `disorder` (`0.8..1.0`), `dry` (`0.12..0.28`), and `tussock` (`0.25..0.85`). |
| Blades look ribbon-wide or flat where needles/stems belong | Narrow `width` (`0.00045` for rolled fescues), raise `stem` (`0.6..1.0`), and adjust `fold`. |
| Too stiff or upright / spiky | Lower `stiffness` (`0.15..0.4`), raise `splay` (`0.8..1.2`), `droop` (`0.9..1.3`), and `twist` (`0.6..1.0`). |
| Seedheads invisible in grazing light | Raise `seedHead` (`0.6..1.0`), `seedShare` (`0.25..0.45`), brighten `seedTint` (`> 1.3`), or attach tussock spikes via `blooms`. |
| Clumps merge into a carpet or leave wrong gaps | Tune `tussock`, `clump`, `clumpScale`, `density`, and `soil` underlay tint + `groundDetail`. |
