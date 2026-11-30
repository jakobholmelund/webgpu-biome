# Grass Studio MCP Server (`webgpu-grass-studio`)

Model Context Protocol server for authoring, validating, and visually critiquing **natural grasses & rushes** in `webgpu-grass`, plus photometric calibration views for cut turf.

## Quick Start

1. **Optional live 3D WebGPU preview & capture:** start the Grass Lab dev server and open `/lab/` in a WebGPU browser:
   ```sh
   pnpm dev
   ```
2. **Start the MCP stdio server:**
   ```sh
   pnpm mcp
   ```

## Why Natural Grasses and Cut Turf Separate Here

- **Natural grasses & rushes (`clump`, `tuft`, `grazing`, `sward`)**: Works cleanly with generated botanical reference plates showing tussock silhouettes, drooping rolled or flat blades, straw litter (`dry`), and seed panicles (`seedHead`, `seedTint`).
- **Cut turf (`ball-lie`, `stripes`)**: Generative image models draw 5–8 cm lawn blades even when prompted for 3–12 mm greens and fairways. Calibrate cut turf quantitatively with roller lay contrast (`lay`), `cutTip`, clonal `mosaic`/`patch`, and `ball-lie` views.

## Tools Exposed

| Tool | Purpose |
| --- | --- |
| `get_grass_guide` | Lists natural vs cut-turf keys, `STUDIO_VIEWS`, `FLOWERS`, parameter ranges, and natural grass AI prompt template. |
| `list_grass_species` | Filters `GRASSES` + session-designed species or inspects one species + ASCII tussock silhouette. |
| `design_grass` | Validates overrides via `checkSpecies`, computes `aspectRatio`, `fineSeenAt3m`, `tuftWidthMm`, and optionally pushes live to `/lab/`. |
| `update_grass_lab` | Pushes live camera/studio views, species updates, sun, wind, style, distance, or transition tuning into `/lab/`. |
| `capture_grass_views` | Captures live WebGPU PNGs (`clump`, `grazing`, `sward`, `tuft`, `ball-lie`, `stripes`) with optional paired reference images from `lab/references/`. |
| `compose_grass_mix` | Validates multi-species `GrassMix` ground cover ratios (`mixChances`, `mostCover`) and optionally exports a preset JSON. |
