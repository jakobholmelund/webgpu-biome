// One granite erratic on a hillside in a plain three.js WebGPU scene, using only the installed
// `webgpu-rocks` package.
//
// The host owns the terrain, the ground mesh, the camera, and the frame loop. Rocks takes packed
// placements (ROCK_STRIDE floats each), draws them with its own lighting, and asks the host's
// `world.ground` for the terrain height so each stone gets a soil-and-moss collar where it meets it.

import * as THREE from "three/webgpu";
import { float, max, normalWorld, positionWorld, uniform, vec3, vec4 } from "three/tsl";
import { ROCK_SPECIES, ROCK_STRIDE, createRocks } from "webgpu-rocks";

// --- The host's terrain: a hillside rising 1 m for every 4 m east (about 14°), with a gentle roll. ---
const SLOPE = 0.25;
const heightAt = (x: number, z: number) => SLOPE * x + 0.18 * Math.sin(z * 0.35);

// --- One placement: [x, y, z, speciesIndex, height, radius, yaw, seed]. ---
const species = [ROCK_SPECIES.graniteErratic];
const erratic = species[0];
const instances = new Float32Array(ROCK_STRIDE);
instances.set([
  0, heightAt(0, 0), 0, // where it stands: on the ground at the origin
  0, // index into `species`
  erratic.height, // metres; the species' typical size
  erratic.radius,
  0.6, // yaw, radians
  17, // seed: picks this stone's own fracture and aspect
]);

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

  const rocks = createRocks({
    instances,
    species,
    world: { ground: (xz) => xz.x.mul(SLOPE).add(xz.y.mul(0.35).sin().mul(0.18)) },
  });
  rocks.environment.wetness = 0.15;
  scene.add(rocks.object);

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

  let scans = "loading scans";
  void rocks.ready.then((ok) => (scans = ok ? "scans loaded" : "scans unavailable (placeholder look)"));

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
    const a = now / 1000 * 0.12;
    const x = Math.cos(a) * 5.5;
    const z = Math.sin(a) * 5.5;
    camera.position.set(x, heightAt(x, z) + 1.6, z);
    camera.lookAt(0, heightAt(0, 0) + erratic.height * 0.35, 0);
    camera.updateMatrixWorld();
    rocks.update(renderer, camera);
    renderer.render(scene, camera);
    frames++;
    if (now - lastReport > 1000) {
      const fps = (frames * 1000) / (now - lastReport);
      frames = 0;
      lastReport = now;
      status.textContent = `${erratic.name} · ${rocks.totalCount} rock · ${scans} · ${fps.toFixed(0)} fps`;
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
