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

async function main(): Promise<void> {
  const status = document.getElementById("status")!;
  if (!("gpu" in navigator)) {
    status.textContent = "This browser has no WebGPU.";
    return;
  }

  const canvas = document.querySelector("canvas")!;
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  if (innerWidth && innerHeight) renderer.setSize(innerWidth, innerHeight, false);
  await renderer.init();

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0.62, 0.74, 0.86);
  const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.05, 400);

  const grass = createGrass({
    height: heightGrid(terrain),
    map: speciesMap({ ids, nx: N, nz: N, x0: X0, z0: Z0, cell: CELL }),
    species: STARTER_SPECIES,
  });
  scene.add(grass.object);

  // The host's ground mesh, coloured and lit the way the grass is.
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(SIDE, SIDE, N - 1, N - 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicNodeMaterial(),
  );
  const pos = ground.geometry.attributes.position as THREE.BufferAttribute;
  for (let k = 0; k < pos.count; k++) pos.setY(k, heightAt(terrain, pos.getX(k), pos.getZ(k)));
  ground.geometry.computeVertexNormals();
  (ground.material as THREE.MeshBasicNodeMaterial).colorNode = vec4(
    grass.groundColor(vec2(positionWorld.x, positionWorld.z)).mul(grass.light(normalWorld)),
    1,
  );
  scene.add(ground);

  addEventListener("resize", () => {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  });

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
    const t = now / 1000;
    const a = t * 0.08;
    const x = Math.cos(a) * 9;
    const z = Math.sin(a) * 9;
    camera.position.set(x, heightAt(terrain, x, z) + 1.6, z);
    camera.lookAt(0, 0.4, 0);
    grass.update(renderer, camera, t, { x: 0, z: 0 });
    renderer.render(scene, camera);
    frames++;
    if (now - lastReport > 1000) {
      const fps = (frames * 1000) / (now - lastReport);
      frames = 0;
      lastReport = now;
      void grass.countDrawn(renderer).then((n) => (drawn = n));
      status.textContent = `${(drawn / 1000).toFixed(1)}k of ${(grass.stats.plants / 1000).toFixed(0)}k plants drawn · ${fps.toFixed(0)} fps`;
    }
  });

  addEventListener("pagehide", () => {
    renderer.setAnimationLoop(null);
    grass.dispose();
    renderer.dispose();
  });
}

void main().catch((err: unknown) => {
  document.getElementById("status")!.textContent = `Failed: ${err instanceof Error ? err.message : String(err)}`;
  throw err;
});
