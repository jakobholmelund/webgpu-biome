// A small woodland composed by hand: trees, grass, rocks and flora on one terrain, under one sun, seen by
// one camera in one frame loop, using only the four installed libraries. It is written to be copied into a
// game: every hand-off between the libraries is a plain value the host passes on, and the order is the
// order a host has to follow.
//
//   1. Trees: where they stand, and (on the CPU) where their crowns cover the ground.
//   2. Rocks: an outcrop scattered on the knoll, kept off the trees' roots. Its grids say where rock covers
//      the ground and where it shelters it.
//   3. Flora: woodland plants scattered with the canopy, the rock cover and the rock halo in mind. Bracken
//      keeps turf off the ground under it.
//   4. Grass: what grows where, worked out from all of the above (none under the crowns, on rock, or under
//      bracken), lit by the sun the trees let through (`trees.sunAt`, after `trees.bakeShade`).
//   5. The host's ground: the grass's colour, leaf litter where nothing grows, shaded by the same trees.
//
// Try the page with ?hour=10 (the sun's hour, 6..18) or ?angle=2&eye=14 (stand still, up high).

import * as THREE from "three/webgpu";
import { exp, float, mix, normalWorld, normalize, positionWorld, sin, uniform, vec2, vec3, vec4 } from "three/tsl";
import { FLORA_SPECIES, type FloraSiteSample, createFlora, packFlora, scatterFlora } from "webgpu-flora";
import { NO_GRASS, STARTER_SPECIES as GRASSES, createGrass, heightGrid, speciesMap } from "webgpu-grass";
import { ROCK_SPECIES, type RockSiteSample, createRocks, scatterRocks } from "webgpu-rocks";
import { ALL_SPECIES as TREE_SPECIES, createTrees } from "webgpu-trees";

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);
const hour = Math.min(18, Math.max(6, num("hour", 15)));
const fixedAngle = q.has("angle") ? num("angle", 0) : null;
const eye = num("eye", 1.7);

// --- The terrain: 80 m square, a knoll to the north-east. One function on the CPU and in TSL. ---
const SIDE = 80;
const X0 = -SIDE / 2;
const Z0 = -SIDE / 2;
const heightAt = (x: number, z: number) => 2.2 * Math.exp(-((x - 14) ** 2 + (z + 12) ** 2) / 120) + 0.35 * Math.sin(x * 0.11) * Math.sin(z * 0.09);
const heightNode = (xz: THREE.Node<"vec2">) =>
  exp(xz.x.sub(14).mul(xz.x.sub(14)).add(xz.y.add(12).mul(xz.y.add(12))).div(-120)).mul(2.2).add(sin(xz.x.mul(0.11)).mul(sin(xz.y.mul(0.09))).mul(0.35));
const normalAt = (x: number, z: number) => {
  const e = 0.25;
  const nx = -(heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e);
  const nz = -(heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
  const l = Math.hypot(nx, 1, nz);
  return { x: nx / l, y: 1 / l, z: nz / l };
};

// --- 1. Trees: a clump of oak, beech and birch. ---
const treeKind = (name: string) => {
  const sp = TREE_SPECIES.find((s) => s.name === name);
  if (!sp) throw new Error(`webgpu-trees has no species "${name}"`);
  return sp;
};
const treeSpecies = [treeKind("Oak"), treeKind("Beech"), treeKind("Silver birch")];
const stand = [
  { x: -8, z: -6, species: 0, height: 18, crownRadius: 7.5 },
  { x: 4, z: -12, species: 1, height: 23, crownRadius: 7 },
  { x: -18, z: 4, species: 1, height: 20, crownRadius: 6.5 },
  { x: -4, z: 8, species: 0, height: 15, crownRadius: 6.5 },
  { x: 10, z: 2, species: 2, height: 16, crownRadius: 3.5 },
  { x: 13, z: 9, species: 2, height: 13, crownRadius: 3 },
  { x: -20, z: -14, species: 0, height: 16, crownRadius: 6.5 },
].map((t) => ({ ...t, y: heightAt(t.x, t.z) }));
/** How much the crowns cover a place, 0 in the open to 1 under the middle of a crown (a host's CPU estimate). */
const canopyAt = (x: number, z: number) => {
  let c = 0;
  for (const t of stand) {
    const d = Math.hypot(x - t.x, z - t.z) / t.crownRadius;
    c = Math.max(c, Math.min(1, Math.max(0, (1.1 - d) / 0.5)));
  }
  return c;
};
const nearTrunk = (x: number, z: number, r: number) => stand.some((t) => Math.hypot(x - t.x, z - t.z) < r);

// --- 2. Rocks: an outcrop on the knoll, off the trees' roots. ---
const rockSpecies = [ROCK_SPECIES.mossyWoodlandBoulder, ROCK_SPECIES.graniteErratic];
const rocksOut = scatterRocks({
  x0: X0, z0: Z0, width: SIDE, depth: SIDE, maxInstances: 30, seed: 3, species: rockSpecies,
  sampleAt: (x, z): RockSiteSample => {
    const n = normalAt(x, z);
    return {
      x, z, height: heightAt(x, z), normalX: n.x, normalY: n.y, normalZ: n.z, slopeDeg: THREE.MathUtils.radToDeg(Math.acos(n.y)),
      concavity: 0, moisture: 0.5, soilPh: 5.5, fertility: 0.4, exposure: 1 - canopyAt(x, z),
    };
  },
  rules: [
    { speciesIndex: 0, mode: "outcrop", spacing: 2.6, colonyRadius: 4, scaleRange: [0.6, 1.1],
      suitability: (s) => (nearTrunk(s.x, s.z, 3) ? 0 : Math.max(0, 1 - Math.hypot(s.x - 14, s.z + 12) / 8) * 1.3) },
    { speciesIndex: 1, mode: "outcrop", spacing: 4, colonyRadius: 6,
      suitability: (s) => (nearTrunk(s.x, s.z, 3) ? 0 : Math.max(0, 1 - Math.hypot(s.x - 16, s.z + 14) / 6)) },
  ],
});
const rockGrid = (x: number, z: number) => {
  const i = Math.min(rocksOut.gridNx - 1, Math.max(0, Math.floor((x - X0) / rocksOut.gridCell)));
  const j = Math.min(rocksOut.gridNz - 1, Math.max(0, Math.floor((z - Z0) / rocksOut.gridCell)));
  return { covered: rocksOut.rockCoverGrid[j * rocksOut.gridNx + i] === 1, halo: rocksOut.haloGrid[j * rocksOut.gridNx + i] };
};

// --- 3. Flora: woodland plants under the canopy, ferns in the rocks' shelter, bracken in the open. ---
const floraSpecies = [FLORA_SPECIES.bluebell, FLORA_SPECIES.woodAnemone, FLORA_SPECIES.ladyFern, FLORA_SPECIES.bracken, FLORA_SPECIES.foxglove];
const [BLUEBELL, ANEMONE, FERN, BRACKEN, FOXGLOVE] = [0, 1, 2, 3, 4];
const floraOut = scatterFlora({
  x0: X0, z0: Z0, width: SIDE, depth: SIDE, maxInstances: 8000, seed: 9, species: floraSpecies,
  sampleAt: (x, z): FloraSiteSample => {
    const canopy = canopyAt(x, z);
    const { halo } = rockGrid(x, z);
    return {
      x, z, height: heightAt(x, z), slopeDeg: THREE.MathUtils.radToDeg(Math.acos(normalAt(x, z).y)),
      moisture: 0.4 + 0.25 * canopy + 0.35 * halo, soilPh: 5.4, fertility: 0.5 + 0.2 * canopy,
      exposure: 1 - Math.max(canopy, halo), shelter: Math.max(canopy, halo), litter: 0.2 + 0.7 * canopy, coniferShare: 0, mycorrhiza: 0.5 * canopy,
    };
  },
  rules: [
    // (Nothing on bare rock or against a trunk: `onSoil` below.)
    { speciesIndex: BLUEBELL, spacing: 0.35, colonyRadius: 2.5, suitability: (s) => onSoil(s) * s.litter * s.shelter * 2.6 },
    { speciesIndex: ANEMONE, spacing: 0.3, colonyRadius: 2, suitability: (s) => onSoil(s) * Math.max(0, s.litter - 0.4) * s.fertility * 3.5 },
    { speciesIndex: FERN, spacing: 1.4, colonyRadius: 2, suitability: (s) => onSoil(s) * rockGrid(s.x, s.z).halo * 2.5 },
    // Bracken along the wood's edge, where the crowns thin out (`edge` below), not out in the meadow.
    { speciesIndex: BRACKEN, spacing: 1.3, colonyRadius: 4, suppressesTurf: true, suitability: (s) => onSoil(s) * edge(s) * 1.8 },
    { speciesIndex: FOXGLOVE, spacing: 1.2, colonyRadius: 1.5, suitability: (s) => onSoil(s) * edge(s) * 0.9 },
  ],
});
/** 1 at the wood's edge (where the crowns cover about a quarter of the sky), falling to 0 inside and out. */
function edge(s: FloraSiteSample): number {
  return Math.max(0, 1 - Math.abs(canopyAt(s.x, s.z) - 0.25) / 0.2);
}
function onSoil(s: FloraSiteSample): number {
  return rockGrid(s.x, s.z).covered || nearTrunk(s.x, s.z, 0.8) ? 0 : 1;
}
// One plant placed by hand: a big lady fern at the foot of the outcrop, where a player will see it.
const handFern = packFlora([{ x: 8.5, z: -9, species: FERN, scale: 1.4, yaw: 1.1, seed: 4 }], floraSpecies, heightAt);
const floraRows = new Float32Array(handFern.length + floraOut.count * 8);
floraRows.set(handFern);
floraRows.set(floraOut.instances.subarray(0, floraOut.count * 8), handFern.length);
const turfKeptOff = (x: number, z: number) => {
  const i = Math.min(floraOut.gridNx - 1, Math.max(0, Math.floor((x - X0) / floraOut.gridCell)));
  const j = Math.min(floraOut.gridNz - 1, Math.max(0, Math.floor((z - Z0) / floraOut.gridCell)));
  return floraOut.turfSuppressGrid[j * floraOut.gridNx + i] === 1;
};

// --- 4. Grass: a height grid for it, and what grows where. ---
const CELL = 0.5;
const N = SIDE / CELL + 1;
const heights = new Float32Array(N * N);
const ids = new Uint8Array(N * N);
/** A grass species' row in the grass package's STARTER_SPECIES, by name. */
const grassRow = (name: string) => {
  const k = GRASSES.findIndex((s) => s.name === name);
  if (k < 0) throw new Error(`webgpu-grass has no starter species "${name}"`);
  return k;
};
const MEADOW = grassRow("Rough");
const RIDE = grassRow("Mown sward");
for (let j = 0; j < N; j++) {
  for (let i = 0; i < N; i++) {
    const x = X0 + i * CELL;
    const z = Z0 + j * CELL;
    heights[j * N + i] = heightAt(x, z);
    // No grass in the crowns' deep shade, on rock, or under bracken: the woodland floor is leaf litter.
    const bare = canopyAt(x, z) > 0.55 || rockGrid(x, z).covered || turfKeptOff(x, z);
    // A mown ride along the wood's southern edge.
    ids[j * N + i] = bare ? NO_GRASS : Math.abs(z - 20 - 0.15 * x) < 3 ? RIDE : MEADOW;
  }
}
const terrain = { heights, nx: N, nz: N, x0: X0, z0: Z0, cell: CELL };

/** The sun's direction at an hour of a midsummer day at about 52° N. */
function sunDirection(h: number): THREE.Vector3 {
  const ha = ((h - 12) / 12) * Math.PI;
  const elevation = Math.max(0.05, Math.asin(Math.sin(0.91) * Math.sin(0.41) + Math.cos(0.91) * Math.cos(0.41) * Math.cos(ha)));
  const azimuth = Math.PI + ha * 1.15;
  return new THREE.Vector3(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation)).normalize();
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
  const camera = new THREE.PerspectiveCamera(50, innerWidth / Math.max(1, innerHeight), 0.1, 800);
  const sun = sunDirection(hour);

  // The terrain as the plants and stones read it, in TSL: height, and the normal by differences.
  const ground = {
    height: heightNode,
    normal: (xz: THREE.Node<"vec2">) => {
      const e = 0.25;
      const dx = heightNode(xz.add(vec2(e, 0))).sub(heightNode(xz.sub(vec2(e, 0))));
      const dz = heightNode(xz.add(vec2(0, e))).sub(heightNode(xz.sub(vec2(0, e))));
      return normalize(vec3(dx.negate(), 2 * e, dz.negate()));
    },
  };

  const trees = createTrees({ trees: stand, species: treeSpecies, look: "real", growthModel: "cambium" });
  trees.environment.day = 140; // late May: in leaf, bluebells out
  trees.environment.sun.copy(sun);
  trees.bakeShade({ x0: X0, z0: Z0, width: SIDE, depth: SIDE, cell: 0.5 });
  scene.add(trees.object);

  const rocks = createRocks({ instances: rocksOut.instances.subarray(0, rocksOut.count * 8), species: rockSpecies, world: { ground: ground.height, sun: (xz) => trees.sunAt(xz) } });
  rocks.environment.sun.copy(sun);
  rocks.environment.moss = 0.7;
  scene.add(rocks.object);

  const flora = createFlora({
    instances: floraRows,
    species: floraSpecies,
    photographed: true, // fern fronds built from leaflet pictures, and a foxglove of modelled leaves and bells
    world: { height: (xz) => ({ height: ground.height(xz), normal: ground.normal(xz) }), sun: (xz) => trees.sunAt(xz) },
  });
  flora.environment.day = 140;
  flora.environment.sun.copy(sun);
  scene.add(flora.object);

  const grass = createGrass({
    height: heightGrid(terrain),
    map: speciesMap({ ids, nx: N, nz: N, x0: X0, z0: Z0, cell: CELL }),
    species: GRASSES,
    world: { sun: (xz) => trees.sunAt(xz) },
  });
  grass.environment.sun.copy(sun);
  grass.look.bare.setRGB(0.16, 0.11, 0.06); // where no grass grows: leaf litter
  scene.add(grass.object);

  // 5. The host's ground: the grass's colour (litter where none grows), lit as the grass is, under the trees' shade.
  const groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(SIDE, SIDE, N - 1, N - 1).rotateX(-Math.PI / 2), new THREE.MeshBasicNodeMaterial());
  const pos = groundMesh.geometry.attributes.position as THREE.BufferAttribute;
  for (let k = 0; k < pos.count; k++) pos.setY(k, heightAt(pos.getX(k), pos.getZ(k)));
  groundMesh.geometry.computeVertexNormals();
  const xz = vec2(positionWorld.x, positionWorld.z);
  (groundMesh.material as THREE.MeshBasicNodeMaterial).colorNode = vec4(
    grass.groundColor(xz).mul(mix(uniform(grass.environment.shadeTint), grass.light(normalWorld), trees.sunAt(xz))),
    1,
  );
  scene.add(groundMesh);

  addEventListener("resize", () => {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  });

  let loaded = "loading pictures";
  void Promise.all([trees.ready, rocks.ready, flora.ready]).then((r) => (loaded = r.every(Boolean) ? "pictures loaded" : "some drawn looks"));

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
    // Walk slowly round the wood (or stand still where the page says).
    const a = fixedAngle ?? t * 0.025;
    const out = eye > 4 ? 46 : 32;
    const cx = Math.cos(a) * out;
    const cz = Math.sin(a) * out;
    camera.position.set(cx, heightAt(cx, cz) + eye, cz);
    camera.lookAt(0, eye > 4 ? 0 : 3, 0);
    camera.updateMatrixWorld();

    // One frame: every library updates against the same camera, then one render.
    rocks.update(renderer, camera);
    trees.update(renderer, camera, t);
    flora.update(renderer, camera, t);
    grass.update(renderer, camera, t);
    renderer.render(scene, camera);

    frames++;
    if (now - lastReport > 1000) {
      const fps = (frames * 1000) / (now - lastReport);
      frames = 0;
      lastReport = now;
      status.textContent = `${stand.length} trees · ${rocks.totalCount} rocks · ${flora.totalCount} plants · ${hour}:00 · ${loaded} · ${fps.toFixed(0)} fps`;
    }
  });

  // Teardown: every library's own dispose, and the host's own mesh.
  addEventListener("pagehide", () => {
    renderer.setAnimationLoop(null);
    trees.dispose();
    rocks.dispose();
    flora.dispose();
    grass.dispose();
    groundMesh.geometry.dispose();
    (groundMesh.material as THREE.Material).dispose();
    renderer.dispose();
  });
}

void main().catch((err: unknown) => {
  document.getElementById("status")!.textContent = `Failed: ${err instanceof Error ? err.message : String(err)}`;
  throw err;
});
