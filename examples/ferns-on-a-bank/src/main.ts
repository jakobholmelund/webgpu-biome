// A lady fern and a scatter of undergrowth on a woodland bank in a plain three.js WebGPU scene, using
// only the installed `webgpu-flora` package.
//
// The host owns the terrain, the ground mesh, the camera, and the frame loop. Flora takes packed
// placements (FLORA_STRIDE floats each): one placed by hand, the rest from `scatterFlora`, which asks the
// host what each spot is like (`sampleAt`) and how well each species likes it (`suitability`).

import * as THREE from "three/webgpu";
import { cos, float, max, normalWorld, normalize, positionWorld, sin, uniform, vec3, vec4 } from "three/tsl";
import { FLORA_SPECIES, FLORA_STRIDE, type FloraSiteSample, createFlora, scatterFlora } from "webgpu-flora";

// --- The host's terrain: a bank rising gently to the north, with a soft roll across it. ---
const heightAt = (x: number, z: number) => -0.12 * z + 0.3 * Math.sin(x * 0.25);

// --- Which plants. Placements name them by their index in this list. ---
const species = [FLORA_SPECIES.ladyFern, FLORA_SPECIES.heather, FLORA_SPECIES.bluebell, FLORA_SPECIES.chanterelle];
const [FERN, HEATHER, BLUEBELL, CHANTERELLE] = [0, 1, 2, 3];

// One lady fern placed by hand at the foot of the bank: [x, y, z, speciesIndex, height, radius, yaw, seed].
const fern = species[FERN];
const handPlaced = new Float32Array([0, heightAt(0, 0), 0, FERN, fern.height * 1.1, fern.radius * 1.1, 0.4, 7]);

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
const instances = new Float32Array(handPlaced.length + scattered.count * FLORA_STRIDE);
instances.set(handPlaced);
instances.set(scattered.instances.subarray(0, scattered.count * FLORA_STRIDE), handPlaced.length);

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
  scene.background = new THREE.Color(0.66, 0.76, 0.86);
  const camera = new THREE.PerspectiveCamera(45, innerWidth / Math.max(1, innerHeight), 0.05, 400);

  const flora = createFlora({
    instances,
    species,
    world: {
      // The same terrain as `heightAt`, with its normal, for plants to stand on and lean with.
      height: (xz) => ({
        height: xz.y.mul(-0.12).add(sin(xz.x.mul(0.25)).mul(0.3)),
        normal: normalize(vec3(cos(xz.x.mul(0.25)).mul(-0.075), 1, 0.12)),
      }),
    },
  });
  flora.environment.day = 140; // late May: bluebells in flower, bracken-green ferns
  scene.add(flora.object);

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

  let scans = "loading scans";
  void flora.ready.then((ok) => (scans = ok ? "scans loaded" : "scans unavailable (drawn look)"));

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
    // Crouch near the fern and drift slowly around it.
    const a = t * 0.1;
    const x = Math.cos(a) * 3.2;
    const z = Math.sin(a) * 3.2;
    camera.position.set(x, heightAt(x, z) + 1.1, z);
    camera.lookAt(0, heightAt(0, 0) + 0.3, 0);
    camera.updateMatrixWorld();
    flora.update(renderer, camera, t);
    renderer.render(scene, camera);
    frames++;
    if (now - lastReport > 1000) {
      const fps = (frames * 1000) / (now - lastReport);
      frames = 0;
      lastReport = now;
      status.textContent = `${flora.totalCount} plants (1 by hand, ${scattered.count} scattered) · ${scans} · ${fps.toFixed(0)} fps`;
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
