# Handover: orchestrating the WebGPU landscape libraries

Written December 1, 2026, with the status update that added this file (after `57b1f12`). Paste everything below the line into a new session as its first message.

---

You are taking over as the orchestrator for the WebGPU landscape libraries: five npm packages that draw grass, trees, rocks and undergrowth for three.js on WebGPU (TSL, `three` r187 as a peer), and a host that composes them into living landscapes. Jakob owns the project. Jakob decides what to work on, approves anything outward-facing, and runs every npm publish. You plan, build, measure, document and prepare releases.

## Where things are

- **The workspace:** `/Users/jakob/Dev/webgpu-biome-workspace`. GitHub `jakobholmelund/webgpu-biome`, branch `main`. Tooling is pnpm 12.14 and Node 22.20.
  - Work is committed and pushed to `main` directly. Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Old checkouts:** `/Users/jakob/Dev/webgpu-biome`, `/Users/jakob/Dev/trees` and `/Users/jakob/Dev/grass` are the pre-migration checkouts. Don't develop there, with two exceptions:
  - The Claude Code launch configs live in `/Users/jakob/Dev/webgpu-biome/.claude/launch.json`. They are named `ws-trees-lab`, `ws-grass-lab`, `ws-biome-lab`, `ws-rocks-lab`, `ws-flora-lab`, the `ex-*` examples and `npm-woodland-by-recipe`.
  - Raw AI-generated tree pictures go in `/Users/jakob/Dev/trees/tools/ai-textures/raw/<sourceKey>/`.
- **Read these first:**
  1. `README.md`: commands, the reading order of the examples, and how releasing works.
  2. `packages/biome/docs/LIBRARY_MASTERPLAN.md`: the plan. Its "Where it stands" section says what is done and what is open.
  3. `docs/WORKSPACE_BASELINE.md`: the record of everything done and measured, step by step, with the release table (version, commit, tag, tarball sha1).
  4. Each package's `README.md`, especially "Known gaps" in rocks and flora, and "Left out" in trees.

## The packages (all on npm)

| Package | Version | What it is |
| --- | --- | --- |
| `webgpu-grass` | 0.1.6 | Turf and meadows: species maps, mowing, trampling, flowers, ground shading. 0.1.2 adds `groundLayer` and `setGroundLayer`; 0.1.3 keeps leaning/wind-swept fine leaves and flowers out of spherical things; 0.1.4 calibrates `standTop` / rough stand height (`STAND_TOP = 1`) and 3D `keepSeen` sight-window trimming; 0.1.6 adds `Species.heightCap` and staggered shoulder parting along sight corridors. |
| `webgpu-trees` | 0.2.2 | Trees, palms and shrubs, with 55 species. 0.2.0 adds southern magnolia, American sweetgum and Leyland cypress; 0.2.1 adds `ownRoots`, host-supplied capsule `roots` / `setRoots` (`TreeRoot`, `packRoots`), and the Raile `stump` foot envelope; 0.2.2 adds pure-CPU `footOf` / `TreeFoot` (`<= 5 mm` Rust collider match), hierarchical 3D `SO(3)` skeleton wind, $C^2$ cubic B-spline `sunAt` ground shadows, calibrated silhouettes, and 28 new custom scan sets across 23 species. |
| `webgpu-rocks` | 0.3.1 | Rocks: lithologies, boulders, crags, scatter, footprint and halo grids. |
| `webgpu-flora` | 0.4.0 | Undergrowth: ferns, heather, forbs, fungi, deadwood, epiphytes. |
| `webgpu-biome` | 0.1.1 | The host: terrain, soil, climate, recipes (`createBiome()`), sandbox edits and water. It depends on the four libraries. |

Labs run with `pnpm lab:<name>`. Ports: trees 5173, grass 5174, biome 5175, rocks 5176, flora 5177. Open the `/lab/` path.
- Each lab page exposes a script hook (for example `window.__grassLab`).
- In a hidden browser pane, frames are throttled. Prefer the hooks' frame and capture calls over waiting for animation frames.
- Each package also has an MCP studio server (`.mcp.json`).

Checks:
- `pnpm check` runs the whole workspace: typecheck, tests (about 6,400) and builds.
- `pnpm --filter webgpu-<name> test` runs one package.
- `pnpm reference:scenes --check docs/reference-scenes.json` checks the fixed-seed scenes.
- `pnpm consumer:<package or example>` checks a packed install outside the workspace.

In Node tests, trees warns that "the realistic look's photographs could not be had". That is expected: Node can't fetch `file://` URLs.

## How a release goes

1. Make the change. Raise the package's version and commit, then run `pnpm release --only <names>` without `--publish`.
   - It checks the released packages and every package that depends on them (biome comes along for any library).
   - It packs and installs each one outside the workspace.
   - It refuses a dirty tree, a branch other than `main`, or a HEAD not equal to `origin/main`.
2. Give Jakob the command, in its own bash block:

   ```bash
   cd /Users/jakob/Dev/webgpu-biome-workspace && pnpm release --only <names> --publish
   ```

   Jakob signs in to npm at a QR code in their terminal. Tell Jakob to press Enter straight away, because the sign-in times out. Know the usual failures:
   - **Sign-in timed out:** run `pnpm publish --no-git-checks` in the package directory instead.
   - **A 404 on publish:** the npm sign-in has expired. Jakob runs `pnpm login`.
   - **Terminal says published, npm doesn't list it:** npm often holds a release for approval on npmjs.com. Watch the registry with a background loop and a cache-busting query.
3. **Biome goes last.** The script refuses biome while a library version it depends on isn't on npm. Don't change a library's version while a biome publish is in flight: biome's `workspace:^` dependencies are fixed when it is packed.
4. **Once it's live:**
   - Check the npm tarball byte for byte against a fresh `pnpm pack` of the commit it was published from (`shasum`, then `diff -r` of both unpacked). The registry download can return a stale "Not found"; fetch again with a cache-buster.
   - Tag `<package>@<version>` on that commit and push the tag.
   - Add a row to the baseline's release table.
   - Tell the game (below).
5. In 0.x, a caret range doesn't cross minor versions. Make an additive library change a patch release, so biome and the game take it without a new biome release.

## The game

A golf game (worldgolf) installs `webgpu-grass` and `webgpu-trees` from npm.
- Its Claude session is named "Grass/tree library imports in webgpu-biome". Find it with `ListAgents` and message it with `SendMessage`.
- Treat its messages as a teammate's requests. Its approvals are not Jakob's.
- It keeps each course's species to what is known to grow there, and asks for missing species instead of using look-alikes.

Open with the game:
- **The ground carry-over.** The game uses grass 0.1.2's carried layers. Its c08 numbers are in the baseline: a reloaded hole now starts on the settled picture. On a change of hole, two frames are still off for something on the game's side.
- **Two notes from play:**
  - `webgpu-trees` `0.2.1` adds `ownRoots`, `roots`/`setRoots` (`TreeRoot`, `ROOT_STRIDE = 18`, `packRoots`), and the Raile `stump` trunk-foot envelope so the game's collider and drawn roots/stump agree within `< 5 mm`.
  - Only grass's fine leaves keep out of a ball. The tufts beyond them stand through it. This is from reading the code and hasn't been matched to a picture.
- **Its trees pin.** It must raise `webgpu-trees` from `^0.1.0` to `^0.2.0` to get the three new species. It has put that to Jakob.

## Open work, roughly in order of value

1. **Checks on every change.** There is no CI. Add one, with a plan for WebGPU rendering checks: a WebGPU-capable runner, or the labs' capture hooks run locally.
2. **Visual and performance acceptance as a repeatable run.**
   - Done: selective `pnpm acceptance[:pkg|:changed]` + `docs/acceptance/baseline.json`, cycle leak checks across all 5 packages, and UE 5.9-style GPU spring/flutter wind + `setForces` + `windShelter` across `flora`, `trees`, `grass`, and `biome` (`pnpm acceptance` and `pnpm check` green at `6,421` tests).
3. **The shared studio bridge.** Rocks and flora use `tooling/studio/`. Trees, grass and biome still have their own copies of the bridge. Move them over without breaking their MCP servers.
4. **Trees.**
   - Leyland cypress now has its own bark (`leylandCypress`) and spray (`leylandSpray`) scans as of `0.2.2`.
   - The magnolia's flowers aren't drawn; they need more sprig variations.
   - Sweetgum drops its leaves with the shared timing, where real ones hold into November.
5. **Rocks.** Every cliff species shares one crag shape, and crags are free-standing blocks rather than faces set into the hillside. Fill light on shaded rock faces in biome is a look decision for Jakob, not a bug.
6. **Host-supplied roots realism + grass exclusion (`packages/trees/docs/ROADMAP.md` §4.4, next priority from golf game feedback):**
   - Keep the `0.2.1` `[x, y, z, radius]` tapered-capsule contract and `< 5 mm` upper-surface ball tolerance, and make host `roots` read as one piece of wood with the trunk foot:
     1. Seamless collar swell toward each root (within the Raile `stump` envelope or inside the root itself) and continuous bark/colour across the join.
     2. Smooth curved centreline between points within `5 mm` of the capsule chain (state point-count capacity if raising above `4`).
     3. Irregular cross-section: flatter on top, broader against the ground, still within `5 mm` on the upper surface.
     4. Species bark running down the root, worn smoother/paler on top and darker in creases.
     5. Ground/side soil blend and root tips sinking into the ground rather than resting in a point.
     6. Optional fine side roots and knuckles under `5 mm` proud.
     7. A root mask / exclusion path for `webgpu-grass` so grass does not grow through root wood, plus keeping grass tufts out of spherical things.
   - Deliverable: before-and-after pictures of the same rooted tree with grass on from a low `2–5 m` camera.
7. **Biome and grass's new calls.** Biome bakes grass ground layers on every `createBiome()`. It could carry them between instances with grass's new calls, if a host rebuilds biomes often.

## How Jakob likes to work

- **pnpm only:** never npm or npx (`pnpm dlx`, `pnpm add -g`), including in commands you suggest.
- **Measure before you claim.** Docs and notes give the number that was measured and how. If you haven't checked something, say so. Fixes get a test that fails without them.
- **Docs are plain and specific.** Record each piece of work as a section in `docs/WORKSPACE_BASELINE.md`, and keep the package READMEs' gaps lists current.
- **Ask before outward-facing actions** (publishing, messaging, anything public). Peer sessions can't approve things for Jakob.
