// The woodland of examples/woodland-by-hand, as a webgpu-biome recipe: one `createBiome()` call instead of
// placing trees, rocks, plants and grass by hand, using only the installed `webgpu-biome` package.
//
// What the manual example does step by step, the recipe's fields say once (see this example's README):
// the terrain shape, the overstory, rock, flora and turf guilds, and the climate. Biome solves the soil,
// moisture and the daily shelter field from them, places everything, and draws it with one `update`.
//
// Then one edit and a restore, the sandbox's own: the page keeps a snapshot, fells the trees nearest the
// view (each leaves a nurse log, bracket fungi and foxgloves in its light gap), and after a while restores
// the snapshot, so the woodland is as it was.
//
// Try ?view=edge|under|floor (the recipe's camera stops), ?hour=17 (6..20), ?day=290 (1..365),
// ?edit=0 (no edit), or ?side=200 (the plot's side, m; smaller is quicker to solve).

import * as THREE from "three/webgpu";
import { type BiomeSandboxSnapshot, createBiome } from "webgpu-biome";

const q = new URLSearchParams(location.search);
const num = (k: string, d: number, lo: number, hi: number) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Math.min(hi, Math.max(lo, Number(q.get(k)))) : d);
const view = (["edge", "under", "floor"] as const).find((v) => v === q.get("view")) ?? "edge";
const hour = num("hour", 10, 6, 20);
const day = num("day", 172, 1, 365);
const side = num("side", 240, 120, 320);
const cycles = Math.max(0, Math.floor(num("cycle", 0, 0, 50)));
const doEdit = cycles === 0 && q.get("edit") !== "0";

async function main(): Promise<void> {
  const status = document.getElementById("status")!;
  if (!("gpu" in navigator)) {
    status.textContent = "This browser has no WebGPU.";
    return;
  }
  const canvas = document.querySelector("canvas")!;
  // Reversed depth keeps distant leaves and stones from flickering (see the trees README).
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: false, reversedDepthBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  if (innerWidth && innerHeight) renderer.setSize(innerWidth, innerHeight, false);
  await renderer.init();

  const gpuErrors: string[] = [];
  (renderer.backend as unknown as { device?: GPUDevice }).device?.addEventListener("uncapturederror", (e) => {
    if (gpuErrors.length < 5) gpuErrors.push((e as GPUUncapturedErrorEvent).error.message);
  });

  const scene = new THREE.Scene();
  // (A far plane past biome's sky, a dome 7.4 km out: nearer than that, the sky is cut away and stays black.)
  const camera = new THREE.PerspectiveCamera(55, innerWidth / Math.max(1, innerHeight), 0.05, 20000);
  camera.rotation.order = "YXZ";

  // 1. The whole woodland: terrain, soil, climate, trees, rocks, plants, grass, sky and water, from a recipe.
  status.textContent = "Solving the woodland…";
  await new Promise((r) => setTimeout(r, 0)); // let the status show before the solve
  const makeBiome = () => {
    const b = createBiome({ recipe: "woodlandMeadow", side, look: "real", climate: { hour, day } });
    scene.add(b.object);
    return b;
  };
  let biome = makeBiome();

  // 2. Stand where the recipe says this view is: [x, z, eye height, yaw, pitch].
  const [px, pz, eye, yaw, pitch] = biome.recipe.views?.[view] ?? biome.recipe.vista;
  const ground = (x: number, z: number) => biome.substrate.sampleCpu(x, z).height;
  camera.position.set(px, ground(px, pz) + eye, pz);
  camera.rotation.set(pitch, yaw, 0);
  // The place the view looks at, about 18 m ahead: where the edit fells trees.
  const focus = { x: px - Math.sin(yaw) * 18, z: pz - Math.cos(yaw) * 18 };

  addEventListener("resize", () => {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  });

  let pictures = "loading pictures";
  void biome.ready.then((ok) => (pictures = ok ? "pictures loaded" : "drawn look"));

  // 3. The edit and the restore: a snapshot before, three trees felled after 8 s, the snapshot back after 18 s.
  const counts = () => `${biome.stats.treeCount} trees, ${biome.stats.floraCount} plants`;
  const before = counts();
  let snapshot: BiomeSandboxSnapshot | null = null;
  let phase = doEdit ? "as solved" : "as solved (no edit)";
  const startedAt = performance.now();
  const edit = () => {
    snapshot = biome.sandbox.exportSnapshot("woodlandMeadow");
    const felled: string[] = [];
    for (let i = 0; i < 3; i++) {
      const res = biome.sandbox.fellTree({ x: focus.x, z: focus.z, radius: 25 });
      if (res.ok) felled.push(res.note.replace(/ ->.*/, ""));
    }
    phase = `edited: ${felled.length ? felled.join("; ") : "no tree within 25 m"} (was ${before})`;
  };
  const restore = () => {
    if (!snapshot) return;
    const res = biome.sandbox.importSnapshot(snapshot);
    phase = res.ok ? `restored from the snapshot (as before: ${before})` : `restore failed: ${res.note}`;
    snapshot = null;
  };
  let edited = false;
  let restored = false;

  let cycled = 0;
  let cycling = false;
  const countsLog: {
    cycle: number;
    geometries: number;
    textures: number;
    rawBuffers: number;
    rawTextures: number;
    rawQuerySets: number;
    afterDisposeRawBuffers?: number;
    afterDisposeRawTextures?: number;
    afterDisposeRawQuerySets?: number;
  }[] = [];
  const memory = () => (renderer.info as unknown as { memory: { geometries: number; textures: number } }).memory;
  const cycleOnce = async () => {
    cycling = true;
    await biome.ready;
    await Promise.race([biome.groundBaked, new Promise((r) => setTimeout(r, 15000))]);
    await new Promise((r) => setTimeout(r, 250));
    const m = memory();
    const rawCbtBefore = biome.cbt.getGpuResourceCounts();
    const rawVsmBefore = biome.vsm.getGpuResourceCounts();
    const entry: (typeof countsLog)[number] = {
      cycle: cycled,
      geometries: m.geometries,
      textures: m.textures,
      rawBuffers: rawCbtBefore.buffers + rawVsmBefore.buffers,
      rawTextures: rawCbtBefore.textures + rawVsmBefore.textures,
      rawQuerySets: rawCbtBefore.querySets + rawVsmBefore.querySets,
    };
    countsLog.push(entry);
    if (cycled < cycles) {
      const disposedBiome = biome;
      scene.remove(disposedBiome.object);
      disposedBiome.dispose();
      const rawCbtAfter = disposedBiome.cbt.getGpuResourceCounts();
      const rawVsmAfter = disposedBiome.vsm.getGpuResourceCounts();
      entry.afterDisposeRawBuffers = rawCbtAfter.buffers + rawVsmAfter.buffers;
      entry.afterDisposeRawTextures = rawCbtAfter.textures + rawVsmAfter.textures;
      entry.afterDisposeRawQuerySets = rawCbtAfter.querySets + rawVsmAfter.querySets;
      biome = makeBiome();
      cycled++;
      cycling = false;
    } else {
      (globalThis as Record<string, unknown>).__cycleReport = countsLog;
    }
  };

  (globalThis as Record<string, unknown>).__demo = {
    get ready() {
      return biome.ready;
    },
    renderer,
    canvas,
    gpuErrors,
  };

  let frames = 0;
  let lastReport = performance.now();
  renderer.setAnimationLoop((now: number) => {
    if (!innerWidth || !innerHeight) return;
    if (canvas.width === 0) {
      renderer.setSize(innerWidth, innerHeight, false);
      camera.aspect = innerWidth / innerHeight;
      camera.updateProjectionMatrix();
    }
    const t = (now - startedAt) / 1000;
    if (doEdit && !edited && t > 8) ((edited = true), edit());
    if (doEdit && edited && !restored && t > 18) ((restored = true), restore());
    camera.updateMatrixWorld();
    biome.update(renderer, camera, now / 1000);
    renderer.render(scene, camera);
    if (cycles > 0 && !cycling) void cycleOnce();

    frames++;
    if (now - lastReport > 1000) {
      const fps = (frames * 1000) / (now - lastReport);
      frames = 0;
      lastReport = now;
      const s = biome.stats;
      const c = countsLog.at(-1);
      const cycle = cycles > 0 ? ` · cycle ${cycled}/${cycles}${c ? ` (${c.geometries} geometries, ${c.textures} textures)` : ""}` : "";
      status.textContent = `${biome.recipe.title} · ${view} · ${s.treeCount} trees, ${s.rockCount} rocks, ${s.floraCount} plants · ${phase} · ${pictures}${cycle} · ${fps.toFixed(0)} fps`;
    }
  });

  // For checking the page by script (a page out of view draws no frames of its own).
  (globalThis as Record<string, unknown>).__recipe = {
    get biome() {
      return biome;
    },
    edit,
    restore,
    counts,
    before: () => before,
  };

  addEventListener("pagehide", () => {
    renderer.setAnimationLoop(null);
    biome.dispose();
    renderer.dispose();
  });
}

void main().catch((err: unknown) => {
  document.getElementById("status")!.textContent = `Failed: ${err instanceof Error ? err.message : String(err)}`;
  throw err;
});
