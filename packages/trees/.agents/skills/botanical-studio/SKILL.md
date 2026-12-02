---
name: botanical-studio
description: Author, validate, visually inspect, and compose trees, shrubs, palms, and forest stands in webgpu-trees using the Botanical Studio MCP server (`webgpu-trees`). Use when asked to invent a new tree species, tune botanical parameters or ScanLook bark/leaf pairings, push live updates to /lab/, or capture multi-angle WebGPU previews.
---

# Botanical Studio Workflow (`webgpu-trees`)

When creating or refining trees in this repository with the `webgpu-trees` MCP server:

1. **Inspect existing vocabulary first:**
   - Call `get_botanical_guide` (`topic: "all"` or `"scans"`) to check valid `BARK_SETS`, `LEAF_SETS`, `SPRAY_KINDS`, and botanical parameter ranges.
   - Call `list_species` to find the closest botanical cousin (`baseSpecies`) so inherited proportions, `crownRatio`, `baseRatio`, and `heightRange` start grounded in reality.

2. **Pair `TreeSpecies` AND `ScanLook` together:**
   - Always pass both architectural parameters (`species`) and realistic texture styling (`scanLook`) to `design_tree`.
   - For pines with needle brushes/cushions, pick an appropriate bark set (`corsicanPine`, `pine`, `aleppoPine`), `leaves` (`whitePine`, `corsicanShoot`, `pine`), `spray: "tufts"`, and `needleCm` / `cushion`.
   - For contrasting lower/upper bark (e.g. birch, eucalyptus, Scots pine, sycamore), set `barkFoot` and `upper: { set, from, to, color }`.

3. **Check quantitative output & GPU cost immediately:**
   - Inspect the returned `metrics` (`nearCards` ideally `<= 520` at course sizes, wood vertices, clumps, fork height) and the ASCII/SVG silhouette before assuming a change worked.

4. **Visual critique & reference calibration loop when `/lab/` is open:**
   - Call `capture_lab_views` with views like `["tee", "foot", "under", "ages"]` (or `"bare-tee"` for leafless branching structure) to examine actual WebGPU renders and iterate on `limbCurve`, `canopyLift`, `pads`, `openness`, `buttress`, and leaf/bark colors.
   - To calibrate against real-world 4-view references with minimal manual trial-and-error, pass extracted `ReferenceProfile` metrics (or raw RGBA8 views) to `calibrate_species`, review the bounded patch, and run `node tools/calibrate-references.mjs --species "<Name>" --wind 0 --contact-sheet ...` (and `--wind 12.5`) to inspect side-by-side contact sheets in Chrome WebGPU.

5. **Export cleanly:**
   - Use `export_preset` to produce a lab-compatible `Preset` JSON (which preserves both `species` and `scanLooks`).
