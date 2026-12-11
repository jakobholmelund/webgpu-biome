# Botanical Studio MCP Server (`webgpu-trees-studio`)

An MCP (Model Context Protocol) server for `webgpu-trees` that lets AI assistants author, validate, inspect, and hot-preview custom procedural trees (`TreeSpecies` + realistic `ScanLook` textures) directly in Node.js and over a live WebGPU bridge into `/lab/`.

## Quick Start

1. **Optional live 3D WebGPU preview & capture:** start the Tree Lab dev server in a terminal and open `/lab/` in a WebGPU browser:
   ```sh
   pnpm dev
   ```
2. **Start the MCP stdio server directly (test / standalone):**
   ```sh
   pnpm mcp
   ```

## Client Configuration

This repo includes [`.mcp.json`](../.mcp.json) for project-scoped clients (Claude Code, Cursor, etc.):
```json
{
  "mcpServers": {
    "webgpu-trees": {
      "command": "node",
      "args": ["mcp/server.mjs"]
    }
  }
}
```

For **Antigravity** global setup (`~/.gemini/config/mcp_config.json`), use the absolute path to `mcp/server.mjs`:
```json
{
  "mcpServers": {
    "webgpu-trees": {
      "command": "node",
      "args": ["/Users/jakob/Dev/trees/mcp/server.mjs"]
    }
  }
}
```
Set `"env": { "TREES_LAB_URL": "http://localhost:5174" }` if your Vite server runs on a custom port (by default the server auto-probes `5173`, `5174`, and `5175`).

## Tools Exposed

| Tool | What it does |
| --- | --- |
| `get_botanical_guide` | Returns field semantics, typical botanical ranges, and available `bark` / `leaves` texture sets. |
| `list_species` | Lists built-in + session-created species (`query`, `architecture`, `region`, `leafKind`) or inspects one species + its `ScanLook` in full. |
| `design_tree` | Merges/validates a `TreeSpecies` + `ScanLook`, grows 3 seeds + life stages in ~20 ms, computes GPU card/wood budgets + ASCII/SVG silhouettes, and pushes live to `/lab/`. |
| `update_lab_scene` | Switches the open `/lab/` viewer between scenes (`one`, `ages`, `grove`, `hills`, ...), camera studio views (`tee`, `foot`, `under`, `60m`, `trunk`, `ages`), looks (`real`, `painterly`, `sculpted`, `stylized`), hour, wind, day of year, and atmosphere. |
| `capture_lab_views` | Captures real WebGPU PNG renders (`tee`, `foot`, `under`, `60m`, `ages`, `bare-tee`) from the live `/lab/` tab so vision models can visually critique and self-tune trees. |
| `calibrate_species` | Compares a species' rendered 4-view metrics or base64 RGBA captures against a target `ReferenceProfile`, proposes bounded `TreeSpecies` + `ScanLook` patches, validates them, and optionally saves/pushes to `/lab/`. |
| `compose_stand` | Uses `scatterTrees` + `standsOf` to generate multi-species groves/biomes and reports open/edge/interior stand shares. |
| `export_preset` | Exports a validated `Preset` JSON (`species` + `scanLooks` + style/detail/atmosphere) and optionally writes it to a repo `.json` file. |

## Reference Calibration CLI

Cambium uses [credited photograph outlines](../docs/CAMBIUM_PHOTOS.md) for crown calibration. For a separate four-view comparison with the generated studio artwork in `lab/references/`, run the following command.
```sh
node tools/calibrate-references.mjs --species "Oak,Plane" --wind 0 --json /tmp/calib.json --contact-sheet /tmp/calib.png
```

## Example Prompts
- *"Create an ancient wind-sculpted Japanese black pine on a sea cliff with scaly grey bark, twisting trunk, layered needle cushions, and push it into the lab in Real look."*
- *"Design a savanna Acacia tortilis with an ultra-wide flat table crown and thorny thin foliage, check its card budget, and capture tee + under views."*
- *"Compose a misty Pacific Northwest stand with Douglas fir, Western red cedar, and Western hemlock and inspect its stand competition breakdown."*
