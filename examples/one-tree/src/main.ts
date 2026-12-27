// One oak in a plain three.js WebGPU scene, using only the installed `webgpu-trees` package.
//
// The host owns the ground, the camera, and the frame loop. Trees grows the oak from its species'
// data to the size a survey would give, draws it in the realistic look (bark and leaf pictures,
// fetched from the package's own assets), and sways it in the host's wind.

import * as THREE from "three/webgpu";
import { float, max, normalWorld, positionWorld, sin, uniform, vec3, vec4 } from "three/tsl";
import { STARTER_SPECIES, createTrees } from "webgpu-trees";

const oak = STARTER_SPECIES.find((s) => s.name === "Oak")!;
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
  // Reversed depth keeps neighbouring leaves from flickering at any distance (see the trees README).
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: false, reversedDepthBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  if (innerWidth && innerHeight) renderer.setSize(innerWidth, innerHeight, false);
  await renderer.init();

  const gpuErrors: string[] = [];
  (renderer.backend as unknown as { device?: GPUDevice }).device?.addEventListener("uncapturederror", (e) => {
    if (gpuErrors.length < 5) gpuErrors.push((e as GPUUncapturedErrorEvent).error.message);
  });

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0.62, 0.74, 0.88);
  const camera = new THREE.PerspectiveCamera(45, innerWidth / Math.max(1, innerHeight), 0.1, 600);

  // A tree on the ground: where it stands and what a survey measures of it (any left out are the species').
  const makeTrees = () => {
    const t = createTrees({
      trees: [{ x: 0, y: 0, z: 0, species: 0, height: 16, crownRadius: 7.5, crownBase: 3, trunkRadius: 0.45 }],
      species: [oak],
      look: "real",
      growthModel: "cambium", // the grower the realistic look is made for: a full crown on boughs that carry it
    });
    t.environment.day = 172; // midsummer
    t.environment.wind.set(1, 0, 0.4).normalize().multiplyScalar(3); // a light breeze from the west
    scene.add(t.object);
    return t;
  };
  let trees = makeTrees();

  // The host's ground: flat meadow, lit by the same sun as the tree.
  const geo = new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2);
  const uSun = uniform(trees.environment.sun);
  const groundMat = new THREE.MeshBasicNodeMaterial();
  const meadow = vec3(0.2, 0.3, 0.11).mul(float(0.9).add(sin(positionWorld.x.mul(0.7)).mul(sin(positionWorld.z.mul(0.53))).mul(0.1)));
  groundMat.colorNode = vec4(meadow.mul(float(0.45).add(max(normalWorld.dot(uSun), 0).mul(0.7))), 1);
  scene.add(new THREE.Mesh(geo, groundMat));

  addEventListener("resize", () => {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  });

  let pictures = "loading pictures";
  void trees.ready.then((ok) => (pictures = ok ? "pictures loaded" : "pictures unavailable (drawn bark and leaves)"));

  let cycled = 0;
  let cycling = false;
  const counts: { cycle: number; geometries: number; textures: number }[] = [];
  const memory = () => (renderer.info as unknown as { memory: { geometries: number; textures: number } }).memory;
  const cycleOnce = async () => {
    cycling = true;
    await trees.ready;
    await new Promise((r) => setTimeout(r, 300));
    const m = memory();
    counts.push({ cycle: cycled, geometries: m.geometries, textures: m.textures });
    if (cycled < cycles) {
      scene.remove(trees.object);
      trees.dispose();
      trees = makeTrees();
      cycled++;
      cycling = false;
    } else {
      (globalThis as Record<string, unknown>).__cycleReport = counts;
    }
  };

  (globalThis as Record<string, unknown>).__demo = {
    get ready() {
      return trees.ready;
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
    // Walk slowly round the oak, 24 m out, at eye height.
    const a = t * 0.05;
    camera.position.set(Math.cos(a) * 24, 1.7, Math.sin(a) * 24);
    camera.lookAt(0, 7, 0);
    camera.updateMatrixWorld();
    trees.update(renderer, camera, t);
    renderer.render(scene, camera);
    if (cycles > 0 && !cycling) void cycleOnce();
    frames++;
    if (now - lastReport > 1000) {
      const fps = (frames * 1000) / (now - lastReport);
      frames = 0;
      lastReport = now;
      const c = counts.at(-1);
      const cycle = cycles > 0 ? ` · cycle ${cycled}/${cycles}${c ? ` (${c.geometries} geometries, ${c.textures} textures)` : ""}` : "";
      status.textContent = `${oak.name} · ${trees.grown.length} tree · ${pictures}${cycle} · ${fps.toFixed(0)} fps`;
    }
  });

  addEventListener("pagehide", () => {
    renderer.setAnimationLoop(null);
    trees.dispose();
    geo.dispose();
    groundMat.dispose();
    renderer.dispose();
  });
}

void main().catch((err: unknown) => {
  document.getElementById("status")!.textContent = `Failed: ${err instanceof Error ? err.message : String(err)}`;
  throw err;
});
