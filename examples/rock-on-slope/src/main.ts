// One granite erratic on a hillside in a plain three.js WebGPU scene, using only the installed
// `webgpu-rocks` package.
//
// The host owns the terrain, the ground mesh, the camera, and the frame loop. Rocks takes placements
// (`packRocks` turns named fields into the packed rows `createRocks` reads), draws them with its own
// lighting, and asks the host's `world.ground` for the terrain height so each stone gets a soil-and-moss
// collar where it meets it.
//
// Try the page with ?scale=1.6&yaw=2&sink=0.2&wet=0.8 to see each setting.

import * as THREE from "three/webgpu";
import { float, max, normalWorld, positionWorld, uniform, vec3, vec4 } from "three/tsl";
import { ROCK_SPECIES, createRocks, packRocks } from "webgpu-rocks";

// --- The host's terrain: a hillside rising 1 m for every 4 m east (about 14°), with a gentle roll. ---
const SLOPE = 0.25;
const heightAt = (x: number, z: number) => SLOPE * x + 0.18 * Math.sin(z * 0.35);

// --- The settings a first scene turns: from the page's address, with sensible defaults. ---
const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);
const scale = num("scale", 1); // size, as a share of the species' typical size
const yaw = num("yaw", 0.6); // turn about the vertical, radians
const sink = num("sink", 0); // sunk this much further into the ground (m), beyond the species' own embed
const wet = num("wet", 0.15); // 0 dry .. 1 streaming
const fixedT = q.has("t") && Number.isFinite(Number(q.get("t"))) ? Number(q.get("t")) : null;
// ?cycle=N: dispose and remake the rock set N times, then report what the renderer still holds (a leak check).
const cycles = Math.max(0, Math.floor(num("cycle", 0)));

// --- One placement: a granite erratic on the slope at the origin. ---
const species = [ROCK_SPECIES.graniteErratic];
const erratic = species[0];
// `packRocks` asks `heightAt` for the ground and seats the stone on the slope as `scatterRocks` would, so
// its uphill side is buried and its downhill side does not float. `seed` picks its own fracture and aspect.
const instances = packRocks([{ x: 0, z: 0, species: erratic, scale, yaw, sink, seed: 17 }], species, heightAt);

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

  const makeRocks = () => {
    const r = createRocks({
      instances,
      species,
      world: { ground: (xz) => xz.x.mul(SLOPE).add(xz.y.mul(0.35).sin().mul(0.18)) },
    });
    r.environment.wetness = wet;
    scene.add(r.object);
    return r;
  };
  let rocks = makeRocks();

  // The host's ground, lit by the same sun the rocks use.
  const SIDE = 40;
  const geo = new THREE.PlaneGeometry(SIDE, SIDE, 80, 80).rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let k = 0; k < pos.count; k++) pos.setY(k, heightAt(pos.getX(k), pos.getZ(k)));
  geo.computeVertexNormals();
  const uSun = uniform(rocks.environment.sun);
  const groundMat = new THREE.MeshBasicNodeMaterial();
  const grassy = vec3(0.16, 0.22, 0.09).mul(float(0.9).add(positionWorld.x.mul(1.7).sin().mul(positionWorld.z.mul(1.3).cos()).mul(0.1)));
  groundMat.colorNode = vec4(grassy.mul(float(0.38).add(max(normalWorld.dot(uSun), 0).mul(0.8))), 1);
  const ground = new THREE.Mesh(geo, groundMat);
  scene.add(ground);

  addEventListener("resize", () => {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  });

  let pictures = "loading pictures";
  void rocks.ready.then((ok) => (pictures = ok ? "pictures loaded" : "pictures unavailable (placeholder look)"));

  // The leak check: after each set has drawn with its pictures, dispose it and make another. The renderer's
  // counts after the second set (warmed up) and after the last should be the same.
  let cycled = 0;
  let cycling = false;
  const counts: { cycle: number; geometries: number; textures: number }[] = [];
  const memory = () => (renderer.info as unknown as { memory: { geometries: number; textures: number } }).memory;
  const cycleOnce = async () => {
    cycling = true;
    await rocks.ready;
    await new Promise((r) => setTimeout(r, 300)); // a few frames drawn with the pictures
    const m = memory();
    counts.push({ cycle: cycled, geometries: m.geometries, textures: m.textures });
    if (cycled < cycles) {
      scene.remove(rocks.object);
      rocks.dispose();
      rocks = makeRocks();
      cycled++;
      cycling = false;
    } else {
      (globalThis as Record<string, unknown>).__cycleReport = counts;
    }
  };

  (globalThis as Record<string, unknown>).__demo = {
    get ready() {
      return rocks.ready;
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
    // Walk slowly around the boulder at eye height.
    const a = (fixedT ?? now / 1000) * 0.12;
    const x = Math.cos(a) * 5.5;
    const z = Math.sin(a) * 5.5;
    camera.position.set(x, heightAt(x, z) + 1.6, z);
    camera.lookAt(0, heightAt(0, 0) + erratic.height * scale * 0.35, 0);
    camera.updateMatrixWorld();
    rocks.update(renderer, camera);
    renderer.render(scene, camera);
    if (cycles > 0 && !cycling) void cycleOnce();
    frames++;
    if (now - lastReport > 1000) {
      const fps = (frames * 1000) / (now - lastReport);
      frames = 0;
      lastReport = now;
      const c = counts.at(-1);
      const cycle = cycles > 0 ? ` · cycle ${cycled}/${cycles}${c ? ` (${c.geometries} geometries, ${c.textures} textures)` : ""}` : "";
      status.textContent = `${erratic.name} ×${scale} · yaw ${yaw} · sink ${sink} m · wet ${wet} · ${pictures}${cycle} · ${fps.toFixed(0)} fps`;
    }
  });

  addEventListener("pagehide", () => {
    renderer.setAnimationLoop(null);
    rocks.dispose();
    geo.dispose();
    groundMat.dispose();
    renderer.dispose();
  });
}

void main().catch((err: unknown) => {
  document.getElementById("status")!.textContent = `Failed: ${err instanceof Error ? err.message : String(err)}`;
  throw err;
});
