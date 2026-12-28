# MCP server for the tree lab

A server for the Model Context Protocol (MCP). Through it an AI assistant can make a tree species for `webgpu-trees`, check it, show it in the open tree lab and take pictures of it there. It is part of the repository, not of the npm package.

## Starting it

1. Install the repository as [CONTRIBUTING.md](../../../CONTRIBUTING.md#setting-up) says.
2. From the root of the repository, start the lab, which opens in your browser:

   ```sh
   pnpm lab:trees
   ```

   Only the tools that show something or take a picture need it.
3. Let your assistant start the server. The [`.mcp.json`](../../../.mcp.json) at the root of the repository registers it, with the servers of the other labs, for programs that read such a file, such as Claude Code.

For any other program, add this to its MCP settings. The path is from the root of the repository; if the program starts elsewhere, give the full path.

```json
{
  "mcpServers": {
    "webgpu-trees": {
      "command": "node",
      "args": ["packages/trees/mcp/server.mjs"],
      "env": { "TREES_LAB_URL": "http://localhost:5173" }
    }
  }
}
```

`TREES_LAB_URL` is where the lab is. Without it the server looks at ports 5173, 5174 and 5175.

To try the server by itself, run `pnpm --filter webgpu-trees mcp`. It then waits for messages on its standard input.

## The tools

| Tool | What it does |
| --- | --- |
| `get_botanical_guide` | Says what each field of a species means, what values are usual, and which bark and leaf pictures there are. |
| `list_species` | Lists the species, those made in this session too, or shows one in full. |
| `design_tree` | Makes or changes a species and its pictures, checks it, grows it from three seeds and at several ages, says what it costs to draw, and shows it in the open lab. |
| `update_lab_scene` | Changes the open lab's scene, camera, look, hour, wind, day of the year and air. |
| `capture_lab_views` | Takes pictures (PNG) in the open lab: from the side (`tee`), the foot, under the crown, from 60 m, several ages, and without leaves. |
| `calibrate_species` | Compares pictures of a species with the measures of a reference, and proposes changes to it. |
| `breed_trees` | Makes new trees from one to four parents, given by name or by a `DNA1` code. |
| `compose_stand` | Scatters a wood of several species and says how many trees stand in the open, at its edge and inside. |
| `export_preset` | Gives the species and settings as a preset (JSON), and can write it to a file in the repository. |

## Comparing with reference pictures

From `packages/trees`, this compares species with the AI-generated reference pictures in `lab/references/`:

```sh
node tools/calibrate-references.mjs --species "Oak,Plane" --wind 0 --json /tmp/calib.json --contact-sheet /tmp/calib.png
```

## Things to ask for

- *"Create an ancient wind-sculpted Japanese black pine on a sea cliff with scaly grey bark, twisting trunk, layered needle cushions, and push it into the lab in Real look."*
- *"Design a savanna Acacia tortilis with an ultra-wide flat table crown and thorny thin foliage, check its card budget, and capture tee + under views."*
- *"Compose a misty Pacific Northwest stand with Douglas fir, Western red cedar, and Western hemlock and inspect its stand competition breakdown."*
