// Ferns around an outcrop: rocks scattered on a knoll, and ferns finding the damp, sheltered ground around
// them, using only the installed `webgpu-rocks` and `webgpu-flora` packages.
//
// The host owns the terrain, the ground, the camera and the frame loop, and decides what the rocks mean for
// everything else. `scatterRocks` reports two 1 m grids beside the stones it places: `rockCoverGrid`, where
// solid rock covers the ground, and `haloGrid`, how much moisture and shelter the stones give the ground
// round them. Neither library does anything with them. This host uses both:
//   - no plant grows where rock covers the ground (?cover=0 turns this off: plants come up through stone);
//   - ferns and hart's-tongue favour the halo, sedge the open ground (?halo=0: everything spreads evenly);
//   - the ground is damper and mossier in the halo (the host's own ground colour).
// Try ?angle=0.8&eye=6 to stand still and look down on the outcrop.

import * as THREE from "three/webgpu";
import { exp, float, max, mix, normalWorld, normalize, positionWorld, sin, texture, uniform, vec2, vec3, vec4 } from "three/tsl";
import { FLORA_SPECIES, type FloraSiteSample, createFlora, scatterFlora } from "webgpu-flora";
import { ROCK_SPECIES, type RockSiteSample, createRocks, scatterRocks } from "webgpu-rocks";

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);
const useCover = q.get("cover") !== "0";
const useHalo = q.get("halo") !== "0";
const fixedAngle = q.has("angle") ? num("angle", 0) : null;
const eye = num("eye", 2.2);

// --- The host's terrain: a knoll in a 32 m square, the same function on the CPU and (below) in TSL. ---
const X0 = -16;
const Z0 = -16;
const SIDE = 32;
const heightAt = (x: number, z: number) => 1.6 * Math.exp(-(x * x + z * z) / 70) + 0.15 * Math.sin(x * 0.4) * Math.sin(z * 0.33);
const normalAt = (x: number, z: number) => {
  const e = 0.25;
  const nx = -(heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e);
  const nz = -(heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
  const l = Math.hypot(nx, 1, nz);
  return { x: nx / l, y: 1 / l, z: nz / l };
};
const heightNode = (xz: THREE.Node<"vec2">) =>
  exp(xz.x.mul(xz.x).add(xz.y.mul(xz.y)).div(-70)).mul(1.6).add(sin(xz.x.mul(0.4)).mul(sin(xz.y.mul(0.33))).mul(0.15));

// --- 1. The outcrop: erratics and mossy boulders clustered on the knoll's top. ---
const rockSpecies = [ROCK_SPECIES.graniteErratic, ROCK_SPECIES.mossyWoodlandBoulder];
const rockSite = (x: number, z: number): RockSiteSample => {
  const n = normalAt(x, z);
  return {
    x, z, height: heightAt(x, z), normalX: n.x, normalY: n.y, normalZ: n.z,
    slopeDeg: THREE.MathUtils.radToDeg(Math.acos(n.y)), concavity: 0, moisture: 0.5, soilPh: 5.5, fertility: 0.4, exposure: 0.6,
  };
};
const nearTop = (s: RockSiteSample) => Math.max(0, 1 - Math.hypot(s.x, s.z) / 9);
const rocksOut = scatterRocks({
  x0: X0, z0: Z0, width: SIDE, depth: SIDE, maxInstances: 40, seed: 11, species: rockSpecies, sampleAt: rockSite,
  rules: [
    { speciesIndex: 0, mode: "outcrop", spacing: 3.2, colonyRadius: 6, suitability: (s) => nearTop(s) * 1.4 },
    { speciesIndex: 1, mode: "outcrop", spacing: 2.4, colonyRadius: 4, suitability: (s) => nearTop(s) * 0.9, scaleRange: [0.5, 0.9] },
  ],
});

// What the grids say about a place: covered by rock, and how much halo (moisture and shelter) it has.
const gridAt = (x: number, z: number) => {
  const i = Math.min(rocksOut.gridNx - 1, Math.max(0, Math.floor((x - X0) / rocksOut.gridCell)));
  const j = Math.min(rocksOut.gridNz - 1, Math.max(0, Math.floor((z - Z0) / rocksOut.gridCell)));
  return { covered: rocksOut.rockCoverGrid[j * rocksOut.gridNx + i] === 1, halo: rocksOut.haloGrid[j * rocksOut.gridNx + i] };
};

// --- 2. The plants, scattered with the rocks in mind. ---
const floraSpecies = [FLORA_SPECIES.ladyFern, FLORA_SPECIES.hartstongueFern, FLORA_SPECIES.woodSorrel, FLORA_SPECIES.forestSedge];
const [LADY, HARTS, SORREL, SEDGE] = [0, 1, 2, 3];
const floraSite = (x: number, z: number): FloraSiteSample => {
  const n = normalAt(x, z);
  // The halo is damp, sheltered ground: the host folds it into what it tells the scatterer about a place.
  const halo = useHalo ? gridAt(x, z).halo : 0;
  return {
    x, z, height: heightAt(x, z), slopeDeg: THREE.MathUtils.radToDeg(Math.acos(n.y)),
    moisture: 0.35 + 0.55 * halo, soilPh: 5.2, fertility: 0.45, exposure: 0.6 - 0.45 * halo, shelter: 0.3 + 0.6 * halo,
    litter: 0.5, coniferShare: 0, mycorrhiza: 0.4,
  };
};
/** Nothing grows on bare rock: the host's rule, from the cover grid. */
const onSoil = (s: FloraSiteSample) => (useCover && gridAt(s.x, s.z).covered ? 0 : 1);
const floraOut = scatterFlora({
  x0: X0, z0: Z0, width: SIDE, depth: SIDE, maxInstances: 6000, seed: 5, species: floraSpecies, sampleAt: floraSite,
  rules: [
    { speciesIndex: LADY, spacing: 1.3, colonyRadius: 2.2, suitability: (s) => onSoil(s) * s.moisture * s.shelter * 2.4 },
    { speciesIndex: HARTS, spacing: 0.9, colonyRadius: 1.2, suitability: (s) => onSoil(s) * Math.max(0, s.shelter - 0.5) * 3.5 },
    { speciesIndex: SORREL, spacing: 0.35, colonyRadius: 1.5, suitability: (s) => onSoil(s) * s.moisture * 1.6 },
    { speciesIndex: SEDGE, spacing: 0.6, colonyRadius: 2.5, suitability: (s) => onSoil(s) * s.exposure * 1.2 },
  ],
});

// How the host's rules show: plants standing on rock, and the share of ferns within the halo.
let onRock = 0;
let ferns = 0;
let fernsInHalo = 0;
for (let i = 0; i < floraOut.count; i++) {
  const o = i * 8;
  const g = gridAt(floraOut.instances[o], floraOut.instances[o + 2]);
  if (g.covered) onRock++;
  const sp = floraOut.instances[o + 3];
  if (sp === LADY || sp === HARTS) {
    ferns++;
    if (g.halo > 0.2) fernsInHalo++;
  }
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

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0.66, 0.76, 0.86);
  const camera = new THREE.PerspectiveCamera(45, innerWidth / Math.max(1, innerHeight), 0.05, 300);

  const rocks = createRocks({ instances: rocksOut.instances.subarray(0, rocksOut.count * 8), species: rockSpecies, world: { ground: heightNode } });
  rocks.environment.moss = 0.6;
  scene.add(rocks.object);
  const flora = createFlora({
    instances: floraOut.instances.subarray(0, floraOut.count * 8),
    species: floraSpecies,
    photographed: true, // fern fronds built from leaflet pictures, not the simple shapes
    world: {
      height: (xz) => {
        // The terrain's normal by differences of the same function: what plants stand on and lean with.
        const e = 0.25;
        const dx = heightNode(xz.add(vec2(e, 0))).sub(heightNode(xz.sub(vec2(e, 0))));
        const dz = heightNode(xz.add(vec2(0, e))).sub(heightNode(xz.sub(vec2(0, e))));
        return { height: heightNode(xz), normal: normalize(vec3(dx.negate(), 2 * e, dz.negate())) };
      },
    },
  });
  flora.environment.day = 160; // early June: ferns unfurled
  scene.add(flora.object);

  // 3. The host's ground: leaf litter, damper and mossier in the rocks' halo. The halo grid goes to the GPU
  // as a small texture; what it means for the ground's colour is the host's choice.
  const haloTex = new THREE.DataTexture(
    Uint8Array.from(rocksOut.haloGrid, (h) => Math.round(Math.min(1, Math.max(0, h)) * 255)),
    rocksOut.gridNx, rocksOut.gridNz, THREE.RedFormat, THREE.UnsignedByteType,
  );
  haloTex.magFilter = haloTex.minFilter = THREE.LinearFilter;
  haloTex.needsUpdate = true;
  const span = vec2(rocksOut.gridNx * rocksOut.gridCell, rocksOut.gridNz * rocksOut.gridCell);
  const haloAt = texture(haloTex, vec2(positionWorld.x, positionWorld.z).sub(vec2(X0, Z0)).div(span)).r.mul(uniform(useHalo ? 1 : 0));
  const geo = new THREE.PlaneGeometry(SIDE, SIDE, 96, 96).rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let k = 0; k < pos.count; k++) pos.setY(k, heightAt(pos.getX(k), pos.getZ(k)));
  geo.computeVertexNormals();
  const uSun = uniform(rocks.environment.sun);
  const litter = vec3(0.2, 0.15, 0.09).mul(float(0.88).add(sin(positionWorld.x.mul(2.1)).mul(sin(positionWorld.z.mul(1.7))).mul(0.12)));
  const dampMoss = vec3(0.09, 0.13, 0.06);
  const groundMat = new THREE.MeshBasicNodeMaterial();
  groundMat.colorNode = vec4(mix(litter, dampMoss, haloAt.mul(0.85)).mul(float(0.42).add(max(normalWorld.dot(uSun), 0).mul(0.72))), 1);
  scene.add(new THREE.Mesh(geo, groundMat));

  addEventListener("resize", () => {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  });

  let pictures = "loading pictures";
  void Promise.all([rocks.ready, flora.ready]).then(([r, f]) => (pictures = r && f ? "pictures loaded" : "pictures unavailable (drawn look)"));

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
    // Walk slowly round the outcrop (or stand still where the page says).
    const a = fixedAngle ?? t * 0.06;
    const out = eye > 4 ? 15 : 11;
    const x = Math.cos(a) * out;
    const z = Math.sin(a) * out;
    camera.position.set(x, heightAt(x, z) + eye, z);
    camera.lookAt(0, heightAt(0, 0) * 0.6, 0);
    camera.updateMatrixWorld();
    rocks.update(renderer, camera);
    flora.update(renderer, camera, t);
    renderer.render(scene, camera);
    frames++;
    if (now - lastReport > 1000) {
      const fps = (frames * 1000) / (now - lastReport);
      frames = 0;
      lastReport = now;
      const rules = `${useCover ? "cover" : "no cover rule"}, ${useHalo ? "halo" : "no halo rule"}`;
      status.textContent = `${rocks.totalCount} rocks · ${flora.totalCount} plants (${onRock} on rock, ${ferns ? Math.round((fernsInHalo / ferns) * 100) : 0}% of ferns in the halo) · ${rules} · ${pictures} · ${fps.toFixed(0)} fps`;
    }
  });

  addEventListener("pagehide", () => {
    renderer.setAnimationLoop(null);
    rocks.dispose();
    flora.dispose();
    haloTex.dispose();
    geo.dispose();
    groundMat.dispose();
    renderer.dispose();
  });
}

void main().catch((err: unknown) => {
  document.getElementById("status")!.textContent = `Failed: ${err instanceof Error ? err.message : String(err)}`;
  throw err;
});
