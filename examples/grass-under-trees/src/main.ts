// Grass under trees: one terrain, one sun, and the shade the trees cast falling on the grass and the ground,
// using only the installed `webgpu-trees` and `webgpu-grass` packages.
//
// The host owns the terrain, the sun, the ground mesh, the camera and the frame loop. The two libraries meet
// at one function: `trees.sunAt(xz)`, how much of the sun reaches a place past the crowns (baked by
// `trees.bakeShade` for an area), is what grass takes as `world.sun`. The host's own ground takes it too.
// When the sun moves, the host bakes the shade again.
//
// Try the page with ?hour=9 (a fixed hour, 6..18), ?shade=0 (the grass ignores the trees, to compare),
// ?speed=4 (the sun moves faster), or ?angle=1.2&eye=9 (stand still, at that bearing and height, to see the
// shade from above).

import * as THREE from "three/webgpu";
import { float, mix, normalWorld, positionWorld, uniform, vec2, vec4 } from "three/tsl";
import { STARTER_SPECIES as GRASSES, createGrass, heightAt, heightGrid, speciesMap } from "webgpu-grass";
import { ALL_SPECIES as TREES, createTrees } from "webgpu-trees";

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);
const fixedHour = q.has("hour") ? Math.min(18, Math.max(6, num("hour", 12))) : null;
const speed = num("speed", 1);
const shadeOn = q.get("shade") !== "0";
const fixedAngle = q.has("angle") ? num("angle", 0) : null; // radians round the grove; walks round it if not given
const eye = num("eye", 1.7); // metres above the ground

// --- The host's terrain: 60 m square, a post every 0.5 m, a soft roll. ---
const SIDE = 60;
const CELL = 0.5;
const N = SIDE / CELL + 1;
const X0 = -SIDE / 2;
const Z0 = -SIDE / 2;
const heights = new Float32Array(N * N);
for (let j = 0; j < N; j++) {
  for (let i = 0; i < N; i++) {
    const x = X0 + i * CELL;
    const z = Z0 + j * CELL;
    heights[j * N + i] = 0.6 * Math.sin(x * 0.08) * Math.cos(z * 0.06);
  }
}
const terrain = { heights, nx: N, nz: N, x0: X0, z0: Z0, cell: CELL };
const groundAt = (x: number, z: number) => heightAt(terrain, x, z);

// --- What grows where: rough meadow, with a mown path running through the grove. ---
/** A grass species' row in the grass package's STARTER_SPECIES, by name. */
const grassRow = (name: string) => {
  const k = GRASSES.findIndex((s) => s.name === name);
  if (k < 0) throw new Error(`webgpu-grass has no starter species "${name}"`);
  return k;
};
const PATH = grassRow("Mown sward");
const MEADOW = grassRow("Fescue in seed");
const ids = new Uint8Array(N * N);
for (let j = 0; j < N; j++) {
  for (let i = 0; i < N; i++) {
    const x = X0 + i * CELL;
    const z = Z0 + j * CELL;
    ids[j * N + i] = Math.abs(z - 0.25 * x) < 2.2 ? PATH : MEADOW;
  }
}

// --- The grove: oaks and beeches, standing on the same ground. ---
const species = (name: string) => {
  const sp = TREES.find((s) => s.name === name);
  if (!sp) throw new Error(`webgpu-trees has no species "${name}"`);
  return sp;
};
const treeSpecies = [species("Oak"), species("Beech")]; // placements below name them by index: 0 oak, 1 beech
const grove = [
  { x: -6, z: -4, species: 0, height: 17, crownRadius: 7 },
  { x: 7, z: -7, species: 1, height: 22, crownRadius: 6.5 },
  { x: 2, z: 7, species: 0, height: 14, crownRadius: 6 },
  { x: -12, z: 9, species: 1, height: 19, crownRadius: 6 },
  { x: 14, z: 6, species: 0, height: 12, crownRadius: 5 },
].map((t) => ({ ...t, y: groundAt(t.x, t.z) }));

/** The sun's direction at an hour of a midsummer day at about 52° N (azimuth from north, clockwise). */
function sunAt(hour: number, out: THREE.Vector3): THREE.Vector3 {
  const h = ((hour - 12) / 12) * Math.PI; // -π at midnight, 0 at noon
  const elevation = Math.max(0.05, Math.asin(Math.sin(0.91) * Math.sin(0.41) + Math.cos(0.91) * Math.cos(0.41) * Math.cos(h)));
  const azimuth = Math.PI + h * 1.15; // east in the morning, south at noon, west in the evening
  // Ground x east, z south (three's right-handed frame, looking north down -z).
  return out.set(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation)).normalize();
}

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

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0.62, 0.74, 0.88);
  const camera = new THREE.PerspectiveCamera(50, innerWidth / Math.max(1, innerHeight), 0.1, 600);

  // 1. The trees, and the shade they cast over the whole terrain.
  const trees = createTrees({ trees: grove, species: treeSpecies, look: "real", growthModel: "cambium" });
  trees.environment.day = 172; // midsummer, in full leaf
  scene.add(trees.object);
  const shadeArea = { x0: X0, z0: Z0, width: SIDE, depth: SIDE, cell: 0.5 };

  // 2. The grass, lit by the sun the trees let through. (`uShade` only lets the page compare with no shade.)
  const uShade = uniform(shadeOn ? 1 : 0);
  const treeSun = (xz: THREE.Node<"vec2">) => mix(float(1), trees.sunAt(xz), uShade);
  const grass = createGrass({
    height: heightGrid(terrain),
    map: speciesMap({ ids, nx: N, nz: N, x0: X0, z0: Z0, cell: CELL }),
    species: GRASSES,
    world: { sun: treeSun },
  });
  scene.add(grass.object);

  // 3. The host's ground: the grass's colour, lit as the grass is, and shaded by the same trees. The grass
  // library leaves the world's light (here, the trees' shade) to the host's ground: `light` is the slope's.
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(SIDE, SIDE, N - 1, N - 1).rotateX(-Math.PI / 2), new THREE.MeshBasicNodeMaterial());
  const pos = ground.geometry.attributes.position as THREE.BufferAttribute;
  for (let k = 0; k < pos.count; k++) pos.setY(k, groundAt(pos.getX(k), pos.getZ(k)));
  ground.geometry.computeVertexNormals();
  const xz = vec2(positionWorld.x, positionWorld.z);
  const uShadeTint = uniform(grass.environment.shadeTint);
  (ground.material as THREE.MeshBasicNodeMaterial).colorNode = vec4(
    grass.groundColor(xz).mul(mix(uShadeTint, grass.light(normalWorld), treeSun(xz))),
    1,
  );
  scene.add(ground);

  addEventListener("resize", () => {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  });

  let pictures = "loading pictures";
  void trees.ready.then((ok) => (pictures = ok ? "pictures loaded" : "drawn bark and leaves"));

  // One sun for both libraries. Bake the shade again when it has moved more than a degree.
  const sun = new THREE.Vector3();
  const bakedFor = new THREE.Vector3(0, -1, 0);
  let bakes = 0;
  const startedAt = performance.now();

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
    // The hour: fixed, or a day passing from 8 to 18 and round again, about a minute an hour by default.
    const hour = fixedHour ?? 8 + ((((now - startedAt) / 1000) * speed) / 60) % 10;
    sunAt(hour, sun);
    trees.environment.sun.copy(sun);
    grass.environment.sun.copy(sun);
    if (sun.angleTo(bakedFor) > THREE.MathUtils.degToRad(1)) {
      trees.bakeShade(shadeArea);
      bakedFor.copy(sun);
      bakes++;
    }

    // Walk slowly round the grove at eye height (or stand still where the page says).
    const a = fixedAngle ?? t * 0.03;
    const out = eye > 4 ? 42 : 26; // further back from up high, to see the shade on the ground beyond the crowns
    const cx = Math.cos(a) * out;
    const cz = Math.sin(a) * out;
    camera.position.set(cx, groundAt(cx, cz) + eye, cz);
    camera.lookAt(0, eye > 4 ? 0 : 4, 0);
    camera.updateMatrixWorld();
    trees.update(renderer, camera, t);
    grass.update(renderer, camera, t);
    renderer.render(scene, camera);

    frames++;
    if (now - lastReport > 1000) {
      const fps = (frames * 1000) / (now - lastReport);
      frames = 0;
      lastReport = now;
      const hh = Math.floor(hour);
      const mm = String(Math.floor((hour - hh) * 60)).padStart(2, "0");
      status.textContent = `${hh}:${mm} · sun ${THREE.MathUtils.radToDeg(Math.asin(sun.y)).toFixed(0)}° up · shade ${shadeOn ? `baked ${bakes}×` : "off"} · ${grove.length} trees · ${pictures} · ${fps.toFixed(0)} fps`;
    }
  });

  addEventListener("pagehide", () => {
    renderer.setAnimationLoop(null);
    trees.dispose();
    grass.dispose();
    ground.geometry.dispose();
    (ground.material as THREE.Material).dispose();
    renderer.dispose();
  });
}

void main().catch((err: unknown) => {
  document.getElementById("status")!.textContent = `Failed: ${err instanceof Error ? err.message : String(err)}`;
  throw err;
});
