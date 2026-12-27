// A lady fern and a scatter of undergrowth on a woodland bank in a plain three.js WebGPU scene, using
// only the installed `webgpu-flora` package.
//
// The host owns the terrain, the ground mesh, the camera, and the frame loop. Flora takes placements: one
// placed by hand (`packFlora` turns named fields into the packed rows `createFlora` reads), the rest from
// `scatterFlora`, which asks the host what each spot is like (`sampleAt`) and how well each species likes it
// (`suitability`).
//
// Try the page with ?size=1.5&day=290&wind=7, or ?only=1 for the hand-placed fern alone.

import * as THREE from "three/webgpu";
import { cos, float, max, normalWorld, normalize, positionWorld, sin, uniform, vec3, vec4 } from "three/tsl";
import { FLORA_SPECIES, FLORA_STRIDE, type FloraSiteSample, createFlora, packFlora, scatterFlora } from "webgpu-flora";

// --- The host's terrain: a bank rising gently to the north, with a soft roll across it. ---
const heightAt = (x: number, z: number) => -0.12 * z + 0.3 * Math.sin(x * 0.25);

// --- Which plants. Placements name them by their index in this list. ---
const species = [FLORA_SPECIES.ladyFern, FLORA_SPECIES.heather, FLORA_SPECIES.bluebell, FLORA_SPECIES.chanterelle];
const [FERN, HEATHER, BLUEBELL, CHANTERELLE] = [0, 1, 2, 3];

// --- The settings a first scene turns: from the page's address, with sensible defaults. ---
const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);
const size = num("size", 1.1); // the fern's size, as a share of its species' typical size
const day = num("day", 140); // day of the year: 140 late May (bluebells out), 290 mid October (bracken turning)
const windSpeed = num("wind", 2.5); // m/s
const only = q.get("only") === "1"; // the hand-placed fern alone
const fixedT = q.has("t") && Number.isFinite(Number(q.get("t"))) ? Number(q.get("t")) : null;
// ?cycle=N: dispose and remake the flora set N times, then report what the renderer still holds (a leak check).
const cycles = Math.max(0, Math.floor(num("cycle", 0)));

// One lady fern placed by hand at the foot of the bank, standing on the host's ground (`heightAt`).
const fern = species[FERN];
const handPlaced = packFlora([{ x: 0, z: 0, species: fern, scale: size, yaw: 0.4, seed: 7 }], species, heightAt);

// The rest scattered over a 16 m square. The bank is drier and more open the higher it goes.
const sampleAt = (x: number, z: number): FloraSiteSample => {
  const up = Math.min(1, Math.max(0, (-z + 8) / 16)); // 0 at the wet foot (south), 1 at the dry top (north)
  return {
    x, z, height: heightAt(x, z), slopeDeg: 7,
    moisture: 0.75 - 0.5 * up, soilPh: 4.6 + 1.2 * (1 - up), fertility: 0.55 - 0.25 * up,
    exposure: 0.3 + 0.5 * up, shelter: 0.6 - 0.4 * up, litter: 0.5, coniferShare: 0.1, mycorrhiza: 0.5,
  };
};
const scattered = scatterFlora({
  x0: -8, z0: -8, width: 16, depth: 16, maxInstances: 600, seed: 1337, species,
  sampleAt,
  rules: [
    { speciesIndex: FERN, spacing: 1.6, colonyRadius: 2.5, suitability: (s) => s.moisture * s.shelter * 1.6 },
    { speciesIndex: HEATHER, spacing: 0.7, colonyRadius: 3, suitability: (s) => s.exposure * (1 - s.moisture) * 2.2, suppressesTurf: true },
    { speciesIndex: BLUEBELL, spacing: 0.35, colonyRadius: 2, suitability: (s) => s.shelter * s.fertility * 2.4 },
    { speciesIndex: CHANTERELLE, spacing: 0.5, colonyRadius: 0.8, suitability: (s) => s.mycorrhiza * s.litter * 0.8 },
  ],
});
const instances = only ? handPlaced : new Float32Array(handPlaced.length + scattered.count * FLORA_STRIDE);
if (!only) {
  instances.set(handPlaced);
  instances.set(scattered.instances.subarray(0, scattered.count * FLORA_STRIDE), handPlaced.length);
}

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
  scene.background = new THREE.Color(0.66, 0.76, 0.86);
  const camera = new THREE.PerspectiveCamera(45, innerWidth / Math.max(1, innerHeight), 0.05, 400);

  const makeFlora = () => {
    const f = createFlora({
      instances,
      species,
      photographed: true, // fern fronds built from leaflet pictures, not the simple shapes
      world: {
        // The same terrain as `heightAt`, with its normal, for plants to stand on and lean with.
        height: (xz) => ({
          height: xz.y.mul(-0.12).add(sin(xz.x.mul(0.25)).mul(0.3)),
          normal: normalize(vec3(cos(xz.x.mul(0.25)).mul(-0.075), 1, 0.12)),
        }),
      },
    });
    f.environment.day = day;
    // Wind: its heading (x, y: unit, in the ground's x and z) and its speed in m/s (z).
    f.environment.wind.set(0.8, 0.6, windSpeed);
    scene.add(f.object);
    return f;
  };
  let flora = makeFlora();

  // The host's ground: leaf litter, lit by the same sun as the plants.
  const geo = new THREE.PlaneGeometry(30, 30, 60, 60).rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let k = 0; k < pos.count; k++) pos.setY(k, heightAt(pos.getX(k), pos.getZ(k)));
  geo.computeVertexNormals();
  const uSun = uniform(flora.environment.sun);
  const groundMat = new THREE.MeshBasicNodeMaterial();
  const litter = vec3(0.19, 0.14, 0.08).mul(float(0.85).add(sin(positionWorld.x.mul(2.3)).mul(cos(positionWorld.z.mul(1.9))).mul(0.15)));
  groundMat.colorNode = vec4(litter.mul(float(0.4).add(max(normalWorld.dot(uSun), 0).mul(0.75))), 1);
  const ground = new THREE.Mesh(geo, groundMat);
  scene.add(ground);

  addEventListener("resize", () => {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  });

  let pictures = "loading pictures";
  void flora.ready.then((ok) => (pictures = ok ? "pictures loaded" : "pictures unavailable (drawn look)"));

  // The leak check: after each set has drawn with its pictures, dispose it and make another. The renderer's
  // counts after the second set (warmed up) and after the last should be the same.
  let cycled = 0;
  let cycling = false;
  const counts: { cycle: number; geometries: number; textures: number }[] = [];
  const memory = () => (renderer.info as unknown as { memory: { geometries: number; textures: number } }).memory;
  const cycleOnce = async () => {
    cycling = true;
    await flora.ready;
    await new Promise((r) => setTimeout(r, 300)); // a few frames drawn with the pictures
    const m = memory();
    counts.push({ cycle: cycled, geometries: m.geometries, textures: m.textures });
    if (cycled < cycles) {
      scene.remove(flora.object);
      flora.dispose();
      flora = makeFlora();
      cycled++;
      cycling = false;
    } else {
      (globalThis as Record<string, unknown>).__cycleReport = counts;
    }
  };

  (globalThis as Record<string, unknown>).__demo = {
    get ready() {
      return flora.ready;
    },
    renderer,
    canvas,
    gpuErrors,
  };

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
    // Crouch near the fern and drift slowly around it.
    const a = t * 0.1;
    const x = Math.cos(a) * 3.2;
    const z = Math.sin(a) * 3.2;
    camera.position.set(x, heightAt(x, z) + 1.1, z);
    camera.lookAt(0, heightAt(0, 0) + 0.3, 0);
    camera.updateMatrixWorld();
    flora.update(renderer, camera, t);
    renderer.render(scene, camera);
    if (cycles > 0 && !cycling) void cycleOnce();
    frames++;
    if (now - lastReport > 1000) {
      const fps = (frames * 1000) / (now - lastReport);
      frames = 0;
      lastReport = now;
      const c = counts.at(-1);
      const cycle = cycles > 0 ? ` · cycle ${cycled}/${cycles}${c ? ` (${c.geometries} geometries, ${c.textures} textures)` : ""}` : "";
      status.textContent = `${cycle ? cycle.slice(3) + " · " : ""}${flora.totalCount} plants (1 by hand${only ? "" : `, ${scattered.count} scattered`}) · fern ×${size} · day ${day} · wind ${windSpeed} m/s · ${pictures} · ${fps.toFixed(0)} fps`;
    }
  });

  addEventListener("pagehide", () => {
    renderer.setAnimationLoop(null);
    flora.dispose();
    geo.dispose();
    groundMat.dispose();
    renderer.dispose();
  });
}

void main().catch((err: unknown) => {
  document.getElementById("status")!.textContent = `Failed: ${err instanceof Error ? err.message : String(err)}`;
  throw err;
});
