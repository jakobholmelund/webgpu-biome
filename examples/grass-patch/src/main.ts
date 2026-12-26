// A patch of grass in a plain three.js WebGPU scene, using only the installed `webgpu-grass` package.
//
// The host owns the terrain (a small height grid), the ground mesh, the camera, and the frame loop.
// Grass reads the terrain through `heightGrid`, decides what grows where through `speciesMap`, and
// gives the ground the colour and light its leaves take so the two meet without a seam.

import * as THREE from "three/webgpu";
import { normalWorld, positionWorld, vec2, vec4 } from "three/tsl";
import { NO_GRASS, STARTER_SPECIES, createGrass, heightAt, heightGrid, speciesMap } from "webgpu-grass";

// --- The host's terrain: 24 m square, a post every 0.5 m, one gentle hill. ---
const SIDE = 24;
const CELL = 0.5;
const N = SIDE / CELL + 1;
const X0 = -SIDE / 2;
const Z0 = -SIDE / 2;
const heights = new Float32Array(N * N);
for (let j = 0; j < N; j++) {
  for (let i = 0; i < N; i++) {
    const x = X0 + i * CELL;
    const z = Z0 + j * CELL;
    heights[j * N + i] = 0.8 * Math.exp(-(x * x + (z - 3) * (z - 3)) / 60);
  }
}
const terrain = { heights, nx: N, nz: N, x0: X0, z0: Z0, cell: CELL };

// --- What grows where: rows of STARTER_SPECIES (2 "Rough", 4 "Fescue in seed"), and a bare path. ---
const FAIRWAY = 2; // the short grass round the middle
const ROUGH = 4; // the long grass beyond it
const ids = new Uint8Array(N * N);
for (let j = 0; j < N; j++) {
  for (let i = 0; i < N; i++) {
    const x = X0 + i * CELL;
    const z = Z0 + j * CELL;
    ids[j * N + i] = Math.abs(x - 0.3 * z) < 0.6 ? NO_GRASS : Math.hypot(x, z) < 7 ? FAIRWAY : ROUGH;
  }
}

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);
const fixedT = q.has("t") && Number.isFinite(Number(q.get("t"))) ? Number(q.get("t")) : null;
const cycles = Math.max(0, Math.floor(num("cycle", 0)));

async function main(): Promise<void> {
  const status = document.getElementById("status")!;
  if (!("gpu" in navigator)) {
    status.textContent = "This browser has no WebGPU.";
    return;
  }

  const canvas = document.querySelector("canvas")!;
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  if (innerWidth && innerHeight) renderer.setSize(innerWidth, innerHeight, false);
  await renderer.init();

  const gpuErrors: string[] = [];
  (renderer.backend as unknown as { device?: GPUDevice }).device?.addEventListener("uncapturederror", (e) => {
    if (gpuErrors.length < 5) gpuErrors.push((e as GPUUncapturedErrorEvent).error.message);
  });

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0.62, 0.74, 0.86);
  const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.05, 400);

  // The host's ground mesh, coloured and lit the way the grass is.
  const groundGeo = new THREE.PlaneGeometry(SIDE, SIDE, N - 1, N - 1).rotateX(-Math.PI / 2);
  const pos = groundGeo.attributes.position as THREE.BufferAttribute;
  for (let k = 0; k < pos.count; k++) pos.setY(k, heightAt(terrain, pos.getX(k), pos.getZ(k)));
  groundGeo.computeVertexNormals();
  const ground = new THREE.Mesh(groundGeo, new THREE.MeshBasicNodeMaterial());
  scene.add(ground);

  const makePatch = () => {
    const height = heightGrid(terrain);
    const map = speciesMap({ ids, nx: N, nz: N, x0: X0, z0: Z0, cell: CELL });
    const grass = createGrass({ height, map, species: STARTER_SPECIES });
    scene.add(grass.object);
    const groundMat = new THREE.MeshBasicNodeMaterial();
    groundMat.colorNode = vec4(grass.groundColor(vec2(positionWorld.x, positionWorld.z)).mul(grass.light(normalWorld)), 1);
    (ground.material as THREE.Material).dispose();
    ground.material = groundMat;
    // (The grass's compute pipelines made while the ground's pictures are, not at the first frame: `prepare`.)
    const ready = Promise.all([grass.prepare(renderer), grass.bakeGround(renderer, FAIRWAY), grass.bakeGround(renderer, ROUGH)]).then(() => true);
    return {
      grass,
      ready,
      dispose() {
        scene.remove(grass.object);
        groundMat.dispose();
        grass.dispose();
        map.dispose();
        height.dispose();
      },
    };
  };
  let patch = makePatch();

  addEventListener("resize", () => {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  });

  let cycled = 0;
  let cycling = false;
  const counts: { cycle: number; geometries: number; textures: number }[] = [];
  const memory = () => (renderer.info as unknown as { memory: { geometries: number; textures: number } }).memory;
  const cycleOnce = async () => {
    cycling = true;
    await patch.ready;
    await new Promise((r) => setTimeout(r, 300));
    const m = memory();
    counts.push({ cycle: cycled, geometries: m.geometries, textures: m.textures });
    if (cycled < cycles) {
      patch.dispose();
      patch = makePatch();
      cycled++;
      cycling = false;
    } else {
      (globalThis as Record<string, unknown>).__cycleReport = counts;
    }
  };

  (globalThis as Record<string, unknown>).__demo = {
    get ready() {
      return patch.ready;
    },
    renderer,
    canvas,
    gpuErrors,
  };

  // A slow walk around the patch at eye height.
  let drawn = 0;
  let frames = 0;
  let lastReport = performance.now();
  renderer.setAnimationLoop((now: number) => {
    // A page opened in a hidden or collapsed container has no size yet; WebGPU cannot draw into that.
    if (!innerWidth || !innerHeight) return;
    if (canvas.width === 0) {
      renderer.setSize(innerWidth, innerHeight, false);
      camera.aspect = innerWidth / innerHeight;
      camera.updateProjectionMatrix();
    }
    const t = fixedT ?? now / 1000;
    const a = t * 0.08;
    const x = Math.cos(a) * 9;
    const z = Math.sin(a) * 9;
    camera.position.set(x, heightAt(terrain, x, z) + 1.6, z);
    camera.lookAt(0, 0.4, 0);
    patch.grass.update(renderer, camera, t, { x: 0, z: 0 });
    renderer.render(scene, camera);
    if (cycles > 0 && !cycling) void cycleOnce();
    frames++;
    if (now - lastReport > 1000) {
      const fps = (frames * 1000) / (now - lastReport);
      frames = 0;
      lastReport = now;
      if (cycles === 0) void patch.grass.countDrawn(renderer).then((n) => (drawn = n));
      const c = counts.at(-1);
      const cycle = cycles > 0 ? ` · cycle ${cycled}/${cycles}${c ? ` (${c.geometries} geometries, ${c.textures} textures)` : ""}` : "";
      status.textContent = `${cycles > 0 ? `${(patch.grass.stats.plants / 1000).toFixed(0)}k plants` : `${(drawn / 1000).toFixed(1)}k of ${(patch.grass.stats.plants / 1000).toFixed(0)}k plants drawn`}${cycle} · ${fps.toFixed(0)} fps`;
    }
  });

  addEventListener("pagehide", () => {
    renderer.setAnimationLoop(null);
    patch.dispose();
    groundGeo.dispose();
    renderer.dispose();
  });
}

void main().catch((err: unknown) => {
  document.getElementById("status")!.textContent = `Failed: ${err instanceof Error ? err.message : String(err)}`;
  throw err;
});
