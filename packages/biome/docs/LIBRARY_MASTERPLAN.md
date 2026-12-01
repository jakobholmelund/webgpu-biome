# Masterplan for the WebGPU landscape libraries

**Outcome.** A developer can install grass, trees, flora, or rocks, add the first specimen or patch to an existing Three.js scene, and own its lifetime. A developer who wants a whole landscape can install biome and call `createBiome()`. A developer who wants to build their own landscape can run biome's examples, follow the data between the libraries, and replace any part with their own terrain, lighting, or placement.

Use **one Git repository, one pnpm workspace, four independently installable rendering libraries, and one installable biome host**. This is the implementation plan for that structure. The ecology roadmap still describes what the landscapes should eventually do. The November 2026 review records the starting point and the defects this migration should close. [Ecology roadmap](./MASTERPLAN.md) · [Project review](./PROJECT_REVIEW.md)

## Where it stands (December 1, 2026)

Steps 1 to 5 are done, and step 6 is done except for its automated visual and performance acceptance. Every library and biome is on npm. What was done and measured, step by step, is in the [workspace baseline](../../../docs/WORKSPACE_BASELINE.md), which also holds the release table (every published version, its commit, tag and tarball sha1).

| Step | State | Where it is recorded |
| --- | --- | --- |
| 1. Reproducible starting point | Done (November 30). Snapshot tags for the three reviewed trees, history imported, one frozen lockfile, root commands, fixed-seed reference scenes (`pnpm reference:scenes --check docs/reference-scenes.json`). | Baseline: "Where everything came from" to "Fixed-seed CPU reference scenes" |
| 2. Consumer build, rocks and flora promoted | Done. Each library builds `lib/` and installs from its tarball into an app outside the workspace (`pnpm consumer:<name>`). Rocks, then flora, extracted. Biome's forwarding exports were kept at first and dropped in step 6 (biome now exports its own API and the library types that API names). | Baseline: "Released" (the release table), "Biome as a package" |
| 3. Trustworthy world state | Done. One turf classification for solve, edits and restore (export then import changes no turf cell); lean kept with its tree; `sandbox.subscribe` with unsubscribe; current soil for CPU and GPU; the studio's durable state apart from its one-time commands. | Baseline: "Changed on purpose: one world state" (6,122 and 9,472 changed turf cells down to 0; 112 survivors' lean changes down to 0), "Also in phase 3: listeners, soil, and Biome Studio" |
| 4. Flora and rocks at product quality | Done. `packRocks` / `packFlora`, first-scene examples, scan textures freed with their last holder, standalone labs with a species picker, every setting editable and one validator for the lab, MCP and import; plates compared and the shortcomings fixed (moss, collar, crags, basalt, heather, ferns). Trees: per-instance scan sources. Grass: strict preset parsing. Biome: pass state restored on failure. Shared studio bridge across all five labs (`tooling/studio/`). | Baseline: "Rocks and flora on their own", "Rock and flora labs", "The stone look", "Heather and ferns", "Library fixes from the review", "Shared studio bridge across all five labs" |
| 5. Biome as the guide to composition | Done. Four standalone starts (`one-tree`, `grass-patch`, `rock-on-slope`, `ferns-on-a-bank`), `grass-under-trees`, `ferns-around-an-outcrop`, `woodland-by-hand`, `woodland-by-recipe`; the reading order is in the workspace README. | Baseline: "Composition examples", "Biome as a package" |
| 6. Verify and release | Released: grass 0.1.4, trees 0.2.1, rocks 0.3.1, flora 0.4.0, biome 0.1.1. `pnpm release` checks, packs and installs each package outside the workspace (biome alone, and all four libraries directly in `woodland-by-hand`), checks asset provenance, releases biome last against the published libraries, and with `--only` checks only the packages released and those that depend on them. Each tarball was compared byte for byte with a pack of its commit. | Baseline: release table and the sections after it |

Done in acceptance tooling:

- **Visual, frame-time, and memory acceptance (`pnpm acceptance` / `pnpm acceptance:record`).** `tooling/acceptance.mjs` drives a visible `1280x960` Chrome window (`Apple M3 Max`, `Chrome/158.0.8127.38`, `apple` `metal-3` adapter) over CDP to capture and diff all 4 packed standalone demos (`?t=0`) and all 6 biome recipes (`floor` near and `vista` distant views at `t=0`), record GPU and visible `requestAnimationFrame` timings in `docs/acceptance/baseline.json` (16 `640x480` PNGs), and verify `?cycle=N` create/dispose GPU memory stability across all 5 packages (`rocks`, `flora`, `trees`, `grass`, `biome`). CI verifies baseline integrity via `packages/biome/test/acceptance-baseline.test.mjs`.

Not done yet:

- **WebGPU rendering checks on remote CI.** GitHub Actions (`.github/workflows/ci.yml`) runs `pnpm check` (including `acceptance-baseline.test.mjs`), `pnpm reference:scenes --check docs/reference-scenes.json`, `pnpm consumer:woodland-by-hand` and `pnpm consumer:biome` on every push to `main` and pull request; WebGPU rendering acceptance runs locally via `pnpm acceptance` since no GitHub-hosted WebGPU GPU runner submits shaders remotely yet.
- **Look follow-ups,** listed in each package README: one crag shape for every cliff species, and crags as free-standing blocks rather than faces in the hillside (rocks); the Leyland cypress's own pictures, the magnolia's flowers, sweetgum keeping its leaves into November, and host-supplied `roots` reworked within the `5 mm` capsule contract so the foot swells seamlessly into curved, worn-bark roots with sunk tips, `< 5 mm` knuckles, and a grass exclusion mask (`packages/trees/docs/ROADMAP.md` §4.4) (trees + grass).

## Package ownership

| Package | What someone installs it for | What it owns |
| --- | --- | --- |
| `webgpu-grass` | Draw a turf surface or a meadow on their terrain | Continuous cover, species maps and mixes, mowing, trampling, blades, turf flowers, and the contribution of grass to ground shading. |
| `webgpu-trees` | Grow one tree or render a stand | Woody structure, palms and shrubs, variants and measured sizes, tree rendering, and canopy shade queries. Keep the existing public atmosphere API usable. |
| `webgpu-flora` | Place or scatter ferns, heather, forbs, fungi, and deadwood | Discrete plant geometry, species and seasonal behavior, rendering, deterministic scatter, and its turf-suppression output. Flora draws ivy and bracket fungi. Biome chooses their tree hosts and attachment positions. |
| `webgpu-rocks` | Place a boulder or generate an outcrop | Lithologies, rock geometry and materials, slope embedding, scatter, depth geometry, and footprint and habitat masks. |
| `webgpu-biome` | Run a complete ecosystem or learn how to assemble one | Terrain, soil, climate, canopy fields, placement order, cross-layer ecological rules, sandbox edits, water, and render-pass coordination. |

The dependency direction is **biome → the four libraries**. A terrain sample or shade function can come from any host. For example, rocks produces a footprint and a halo. Biome decides that the footprint excludes grass and the halo favors ferns. Neither the rock renderer nor the fern renderer needs to know which other packages are installed. The current scatter results already expose the data needed for this example. [Rock scatter outputs](../../rocks/src/scatter.ts#L49) · [Flora scatter inputs and outputs](../../flora/src/scatter.ts#L36)

### Proposed workspace

```text
packages/{grass,trees,flora,rocks}/   public libraries, assets, tests, and package READMEs
packages/biome/                      public ecosystem host, recipes, and integration tests
apps/                                the four standalone labs and the integrated biome lab
examples/                            small, runnable consumer projects with their own manifests
tooling/                             shared lab bridge, capture tools, asset builders, and test fixtures
internal/                            small runtime helpers used by multiple packages
```

Keep `three` as a peer and externalize `three` and its subpaths in library builds. Compile JavaScript modules and TypeScript declarations for consumers. Give each library a package-relative asset layout and include its runtime assets in its tarball. Lab reference plates, raw scan inputs, and authoring tools belong with the workspace. A private runtime helper can be bundled into its consuming library when it is stateless. Any runtime import that survives the build must resolve for a user installing the tarball.

## What to share

| Concern | Decision |
| --- | --- |
| Camera and culling | Start with one helper for world-space camera position, orientation, and effective projection. Use it in flora, rocks, and biome's camera-relative passes. Keep each renderer's visibility algorithm. Exercise equivalent parented and unparented cameras and zoom with one test fixture. |
| Labs and authoring | Share project identification, MCP discovery, push/capture transport, and the WebGPU test harness. Keep species editing, rock material controls, and biome actions with the studio that understands them. Each lab must start directly and retain its identity when several labs are open. |
| Placement and math | Compare deterministic hashing, packing helpers, and scatter quotas where implementations overlap. Extract functions with the same input, output, and seed behavior. Keep species distributions, colony shapes, and geological placement rules local. Check fixed-seed output before and after each extraction. |
| Terrain, light, and assets | Document world units, coordinate conventions, CPU samples, shader callbacks, time units, and resource ownership. Adapt existing `HeightSource`, `TreeWorld`, `FloraWorld`, and `RockWorld` at the host. Share decoding or caching only where URL identity, filtering, color space, and disposal semantics agree. |

A shared abstraction earns its place when two real callers can use it and a test describes what must stay the same. Sometimes the right shared artifact is the test. For example, the tree and rock renderers should agree where the camera is even though they choose different geometry at a distance.

## Delivery sequence

### 1. Capture a reproducible starting point

Start from the reviewed working trees, including untracked source, scans, reference manifests, tests, and studio tooling. Biome currently has no commit and uses sibling exports newer than the committed trees and grass APIs. Inventory those inputs and record a recoverable snapshot of each project, with its source revision and outstanding changes. Import trees and grass with their history into a migration checkout. Use the existing biome project as the proposed workspace home. Keep the original checkouts available until the combined checkout verifies. [Current dependency declarations](../package.json#L27)

Place trees, grass, and biome under `packages/` in the migration checkout. Replace the sibling directory links with workspace dependencies, reconcile the lockfiles, and add root commands for the existing builds, tests, and labs. Record the public exports, lab entry points, MCP commands, runtime asset requests, and representative views. Capture fixed-seed outputs for Woodland Meadow and Palm Lagoon. The review baseline was 5,933 passing Node tests, three passing type checks and production builds, and five lab views reaching WebGPU startup on one machine. Capture counts and timings for a near and a distant view on a named device so future comparisons use the same scene and settings.

**Done when** a clean checkout reproduces the baseline from recorded inputs and a frozen lockfile, with one documented command for each lab. A developer can get back to the pre-migration snapshot.

### 2. Establish a consumer build, then promote rocks and flora

1. Add a library build that produces the JavaScript, declarations, and runtime assets consumed by external apps. Keep the existing lab, Node-based MCP, and CPU tests working alongside it. Use a packed grass install as the first end-to-end check of module resolution, types, and the shared Three.js instance.
2. Extract **rocks first**. Its footprint and depth outputs make a useful test of the package boundary. Move runtime scans, lithologies, scatter, geometry, renderer, and focused tests together. Switch biome's ground material, shadows, solver, sandbox, and studio to the package's public exports. Check that ground and rocks can share scan resources and dispose safely. Fix the default-range rock transform that currently produces non-finite coordinates. [Ground scan consumer](../src/ground.ts#L12) · [Rock public API](../../rocks/src/index.ts)
3. Extract **flora** the same way. Move the botanical atlas and mip generation, species, seasonal curves, geometry, scatter, renderer, and focused tests. Keep host selection and turf policy in biome. Retain the combined lab's Flora and Rocks views as well as giving each package a directly launchable lab. [Flora public API](../../flora/src/index.ts) · [Current host wiring](../src/engine.ts#L287)
4. Preserve existing biome re-exports as forwarding exports and keep existing grass and trees import names. Update the import-boundary tests to enforce the new graph. Keep integrated recipe tests in biome and move standalone behavior tests to the package they exercise. Update dev-server roots, worker builds, scan-builder destinations, and reference URLs as their files move.

**Done when** a fresh consumer can install each packed library with Three.js, type-check and render a specimen or patch, and load its assets from a production build served under a subdirectory. Inspect the installed dependency graph and browser requests. A standalone rocks demo should require only rocks and its declared dependencies. Run the old biome import examples as compatibility checks.

### 3. Make biome's world state trustworthy

Implement these changes in small, independently testable steps. Add the regression for each observed failure before changing its behavior.

| Change | Acceptance check |
| --- | --- |
| Use one turf classification and suppression implementation for initial generation, edits, and restore. | On the reviewed 120 m seed-1337 plots, exporting and immediately importing changes **zero** turf cells in both Woodland Meadow and Palm Lagoon. Compare the full typed arrays. |
| Store lean with its tree or a stable instance ID. Pack GPU rows from those records. Version the snapshot if new fields are needed and define defaults or reconstruction for older saves. | Felling the first tree preserves the previous lean of every survivor. Reordering records, saving, and reloading preserves identity. A fixture from the existing version still opens. |
| Keep the engine's edit synchronization separate from public subscriptions. Preserve the existing listener API for callers and add an unsubscribe path. | Planting and felling update sandbox records, render placements, and public counts with zero, one, and multiple subscribers. Removing one subscriber leaves the other consumers active. |
| Make current soil arrays the source for CPU sampling and texture refresh. | After an edit, public CPU samples agree with the current solve, and the corresponding GPU texture values agree within quantization precision. |
| Separate durable studio state from one-time commands. Restore a snapshot and replay only later sequence numbers. Verify the project identity before sending updates. | Two successive planting commands yield the same stand in an open tab and a reloaded tab. A repeated command is applied once. Starting labs in a different order still sends each command to the intended project. |

**Done when** these checks pass through public APIs and the studio bridge. Keep these fixtures as integration tests for all future package upgrades. [Review evidence and reproduction figures](./PROJECT_REVIEW.md)

### 4. Bring flora and rocks to standalone product quality

Use **place one → author one → scatter many → integrate → dispose** as the user journey for all four libraries. Match the quality of the workflow while keeping the domain controls specific to each library.

| Deliverable | Flora | Rocks |
| --- | --- | --- |
| First scene | Place a single lady fern on host terrain. Show how to identify a species and adjust height, season, and wind. | Place a single granite erratic on a slope. Show scale, orientation, embed depth, and wetness. |
| Authoring and visual review | Give the standalone lab species selection, editable traits, seasonal comparison, preset import/export, and reference views at plant and patch scales. Compare a fern, heather, and a ground fungus across their relevant seasons. | Give the lab lithology selection, editable traits, preset import/export, a scale reference, and near and distant lighting views. Compare an erratic, a cliff face, and a cobble bed with their reference plates. |
| Host integration | Show manual placement and deterministic scatter using a host-provided site sampler. Expose turf suppression and demonstrate an epiphyte attached at a host-supplied position. | Show manual placement and deterministic outcrop scatter. Document the cover grid, halo grid, and optional depth group with units and ownership. |
| Runtime behavior | Test seasonal transitions, culling with camera rigs and zoom, atlas loading and fallback, and disposal while scans are loading. | Test slope alignment, finite transforms, matching visible and depth geometry, camera rigs and zoom, and scan lifetime across two instances. |

Both low-level engines currently take packed arrays. Add a small public typed placement helper where the first example would otherwise require someone to memorize eight float slots. Keep the packed path for large scenes. Let each lab list, validate, preview, and capture a preset through the shared studio transport. Use the same package validator for presets loaded in the UI and through MCP. Use the existing species, lithologies, scans, and reference galleries for the first release. Record specific visual shortcomings found with those comparisons as follow-up work.

Apply the same ownership discipline to the existing libraries. In trees, resolve scan URLs per instance, cache by resolved source, and dispose the active painted atlas. In grass, validate optional preset fields before cloning them and retain support for older presets. Extract ground baking, flower rendering, or shadow code in isolated changes with before-and-after tests. In biome, scope temporary render targets, visibility, and detail settings so a failed reflection or shadow pass restores the host's state. [Renderer and preset findings](./PROJECT_REVIEW.md)

**Done when** someone can complete each package's first scene and authoring workflow from its own README. Exercise repeated create, load, render, and dispose cycles on a real WebGPU device and compare resource counts after warm-up.

### 5. Make biome the guide to composition

Publish runnable examples with a short explanation beside the code. Each example declares its own dependencies, uses public package imports, and explains which inputs a game can supply.

| Example | What the reader learns |
| --- | --- |
| Four standalone starts | Add one tree, a patch of turf, a fern, or a boulder to an existing scene. Each example covers initialization, per-frame updates, and teardown. |
| Grass under trees | Use one terrain and sun direction. Place the trees, call `bakeShade` for the terrain bounds, and pass `trees.sunAt` to the grass lighting hook. Move the sun, rebake, and observe the grass. Distinguish direct shade from the daily shelter field that biome derives for habitat. |
| Ferns around an outcrop | Scatter rocks, read their cover and halo grids, exclude turf inside solid rock, and use the halo in a fern suitability function. Switch off each rule to show which visible effect the host owns. |
| A small woodland built by hand | Compose all four packages with a single renderer, camera, terrain, and frame loop. Show where canopy and soil get sampled and which resources the host releases. Keep this source readable enough to copy into a game. |
| The same woodland as a biome recipe | Run the equivalent scene through `createBiome()`. Link each recipe field back to the manual example and show one edit and snapshot restore. Use the existing larger recipes as further reading. |

**Done when** a reader can go from a single package to either the manual woodland or the high-level recipe, and both composition examples run from packed artifacts outside the workspace. Link the appropriate example from every package README and provide the complete reading order in biome's README.

### 6. Verify and release the package family

- **On a change**, run type checks, relevant package tests, boundary checks, builds, and downstream biome integration tests. Keep seeded CPU comparisons in the fast suite. Use a WebGPU-capable runner for shader submission and rendering checks.
- **For a release candidate**, pack all public packages. Install them into isolated consumers outside the workspace, including one with only biome and one that imports all four libraries directly. Verify public exports, declarations, asset URLs, peer resolution, and the absence of workspace paths in the packages. Check the provenance and redistribution terms for the runtime assets included in each tarball.
- **For visual and performance acceptance**, run the fixed near and distant camera views, all four standalone demos, and the six existing biome recipes. Compare image captures, frame time, memory across repeated loads, and GPU errors against the recorded baseline. Give any intentional visual change a named fixture and an explanation.
- **For distribution**, confirm the registry scope and final package names, record compatible versions and migration notes, release the four libraries, then release biome against those versions. Re-run the documented installs using the released artifacts.

## First three pull requests

1. **Reproducible workspace baseline.** Import the reviewed sources and history, establish the lockfile and root commands, and record the reference scenes. Success is a green clean checkout.
2. **Packed grass consumer.** Set up the library build and an external example with a tiny height grid and species map. Success is a patch of grass rendered by an app that has access only to installed packages.
3. **Standalone rocks.** Move the existing implementation and scans, switch biome to public imports, preserve forwarding exports, and ship the boulder-on-a-slope example. Use the same extraction checklist for flora in the next change.

The first usable milestone is four independent demos plus a combined scene people can read and modify. The release milestone adds repeatable editing, standalone authoring for flora and rocks, and verification of the exact artifacts users install.
