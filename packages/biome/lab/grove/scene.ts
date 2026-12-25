// The grove, put together from the workspace's parts: Cambium's trees, the grass, the rocks, the wild plants and the
// volumetric clouds, all under one sun and one air. layout.ts says where things stand, water.ts is the pond.

import * as THREE from "three/webgpu";
import { Fn, cameraPosition, dot, float, max, mix, normalize, positionLocal, positionWorld, pow, smoothstep, texture, uniform, vec2, vec3, vec4 } from "three/tsl";
import { FLORA_SPECIES, type FloraSiteSample, createFlora, scatterFlora } from "webgpu-flora";
import { GRASSES, MORE_PLANTS, NO_GRASS, cloneSpecies, createGrass, heightGrid, speciesMap } from "webgpu-grass";
import { ROCK_SPECIES, type RockSiteSample, createRocks, scatterRocks } from "webgpu-rocks";
import { type CloudLayer, noiseTexture } from "webgpu-stage";
import { ALL_SPECIES, type CookedTreesPack, type TreesOptions, checkCooked, createAtmosphere, createTreesAsync } from "webgpu-trees";
import { SCANS, SHAPES, SIDE, SPECIES, SUN, heightAt, pathAt, plant, shore } from "./layout.ts";
import { createPond } from "./water.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;

/** Where the wind blows to (x, z) and how fast (m/s). */
export const WIND = new THREE.Vector3(0.86, 0.51, 2.6);
/** Early July: the grass in seed, the foxgloves out, the bracken full grown. */
const DAY = 188;
const SUN_TINT = [1.5, 1.24, 0.92] as const;
const SHADE_TINT = [0.47, 0.54, 0.64] as const;

const CELL = 0.75;
const N = SIDE / CELL + 1;
const X0 = -SIDE / 2;
/** Side of the square round the pond that has rocks and wild plants (m). Past it they are too far off to tell. */
const NEAR = 216;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** What grows and lies where: everything the CPU works out before anything is drawn. */
export function survey() {
  const stand = plant();
  // How much the crowns cover a place, 0 in the open to 1 under the middle of one, on a grid of one metre.
  const M = SIDE + 1, canopy = new Float32Array(M * M);
  for (const t of stand) {
    const r = SHAPES[t.shape].crownRadius * t.scale, reach = r * 1.1;
    for (let j = Math.max(0, Math.floor(t.z - reach - X0)); j <= Math.min(M - 1, t.z + reach - X0); j++)
      for (let i = Math.max(0, Math.floor(t.x - reach - X0)); i <= Math.min(M - 1, t.x + reach - X0); i++) {
        const c = clamp01((1.1 - Math.hypot(X0 + i - t.x, X0 + j - t.z) / r) / 0.5);
        if (c > canopy[j * M + i]) canopy[j * M + i] = c;
      }
  }
  const canopyAt = (x: number, z: number) => canopy[Math.min(M - 1, Math.max(0, Math.round(z - X0))) * M + Math.min(M - 1, Math.max(0, Math.round(x - X0)))];
  const nearTrunk = (x: number, z: number, r: number) => stand.some((t) => Math.abs(x - t.x) < r + 1 && Math.hypot(x - t.x, z - t.z) < r + SHAPES[t.shape].trunkRadius);
  const slope = (x: number, z: number) => {
    const n = new THREE.Vector3((heightAt(x - 0.4, z) - heightAt(x + 0.4, z)) / 0.8, 1, (heightAt(x, z - 0.4) - heightAt(x, z + 0.4)) / 0.8).normalize();
    return { n, deg: THREE.MathUtils.radToDeg(Math.acos(n.y)) };
  };
  const clear = (x: number, z: number) => pathAt(x, z) < -0.7;
  const square = { x0: -NEAR / 2, z0: -NEAR / 2, width: NEAR, depth: NEAR };

  const rockSpecies = [ROCK_SPECIES.mossyWoodlandBoulder, ROCK_SPECIES.graniteErratic, ROCK_SPECIES.riverCobbles];
  const stones = scatterRocks({
    ...square, maxInstances: 260, seed: 11, species: rockSpecies,
    sampleAt: (x, z): RockSiteSample => {
      const { n, deg } = slope(x, z);
      return { x, z, height: heightAt(x, z), normalX: n.x, normalY: n.y, normalZ: n.z, slopeDeg: deg, concavity: 0, moisture: 0.5, soilPh: 5.5, fertility: 0.4, exposure: 1 - canopyAt(x, z) };
    },
    rules: [
      // Boulders on the pines' knoll and here and there in the wood; a few big ones where the bank goes under.
      { speciesIndex: 0, mode: "outcrop", spacing: 3, colonyRadius: 5, scaleRange: [0.5, 1.15], suitability: (s) => (clear(s.x, s.z) && !nearTrunk(s.x, s.z, 1.4) ? Math.max(0, 1 - Math.hypot(s.x - 34, s.z + 44) / 15) * 1.1 + 0.05 * s.exposure : 0) },
      { speciesIndex: 1, mode: "outcrop", spacing: 5, colonyRadius: 5, scaleRange: [0.45, 1], suitability: (s) => { const d = shore(s.x, s.z); return clear(s.x, s.z) && d > 0.9 && d < 1.16 ? 0.34 + 0.4 * Math.sin(s.x * 0.21 + 1) : 0; } },
      { speciesIndex: 2, mode: "outcrop", spacing: 1.7, colonyRadius: 4, scaleRange: [0.6, 1.3], suitability: (s) => { const d = shore(s.x, s.z); return d > 0.88 && d < 1.05 ? 0.3 + 0.5 * Math.sin(s.x * 0.16 + s.z * 0.1 + 2.4) : 0; } },
    ],
  });
  const cellOf = (g: { gridNx: number; gridNz: number; gridCell: number }, x: number, z: number) =>
    Math.min(g.gridNz - 1, Math.max(0, Math.floor((z + NEAR / 2) / g.gridCell))) * g.gridNx + Math.min(g.gridNx - 1, Math.max(0, Math.floor((x + NEAR / 2) / g.gridCell)));
  const inside = (x: number, z: number) => Math.abs(x) < NEAR / 2 && Math.abs(z) < NEAR / 2;
  const onRock = (x: number, z: number) => inside(x, z) && stones.rockCoverGrid[cellOf(stones, x, z)] === 1;
  const halo = (x: number, z: number) => (inside(x, z) ? stones.haloGrid[cellOf(stones, x, z)] : 0);

  const plantSpecies = [FLORA_SPECIES.ladyFern, FLORA_SPECIES.bracken, FLORA_SPECIES.foxglove, FLORA_SPECIES.forestSedge];
  const soil = (s: FloraSiteSample) => (s.height > 0.12 && clear(s.x, s.z) && !onRock(s.x, s.z) && !nearTrunk(s.x, s.z, 0.35) ? 1 : 0);
  const edge = (s: FloraSiteSample) => Math.max(0, 1 - Math.abs(canopyAt(s.x, s.z) - 0.35) / 0.3);
  const wet = (s: FloraSiteSample) => clamp01((1.34 - shore(s.x, s.z)) / 0.22);
  const plants = scatterFlora({
    ...square, maxInstances: 7000, seed: 9, species: plantSpecies,
    sampleAt: (x, z): FloraSiteSample => {
      const c = canopyAt(x, z), h = halo(x, z);
      return { x, z, height: heightAt(x, z), slopeDeg: slope(x, z).deg, moisture: 0.4 + 0.25 * c + 0.35 * h, soilPh: 5.4, fertility: 0.5 + 0.2 * c, exposure: 1 - Math.max(c, h), shelter: Math.max(c, h), litter: 0.2 + 0.7 * c, coniferShare: 0.2, mycorrhiza: 0.5 * c };
    },
    rules: [
      { speciesIndex: 0, spacing: 1.3, colonyRadius: 2.4, suitability: (s) => soil(s) * (canopyAt(s.x, s.z) * 0.7 + halo(s.x, s.z) * 1.4) },
      { speciesIndex: 1, spacing: 1.2, colonyRadius: 5, suppressesTurf: true, suitability: (s) => soil(s) * edge(s) * clamp01((Math.hypot(s.x, s.z) - 46) / 24) * 1.4 },
      { speciesIndex: 2, spacing: 1.1, colonyRadius: 1.8, suitability: (s) => soil(s) * edge(s) * 0.85 },
      { speciesIndex: 3, spacing: 0.9, colonyRadius: 2.2, suitability: (s) => soil(s) * (canopyAt(s.x, s.z) * 0.45 + wet(s) * 0.5) },
    ],
  });

  // Heights, and what grass grows where: 0 trodden, 1 meadow, 2 fescue in seed, 3 rushes.
  const heights = new Float32Array(N * N), ids = new Uint8Array(N * N), field = new Uint16Array(N * N * 4);
  const half = THREE.DataUtils.toHalfFloat;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = X0 + i * CELL, z = X0 + j * CELL, k = j * N + i, y = heightAt(x, z), s = shore(x, z), path = pathAt(x, z), c = canopyAt(x, z);
    heights[k] = y;
    field.set([half(y), half(path), half(c), half(1)], k * 4);
    const drift = Math.sin(x * 0.13 + 1.7 * Math.sin(z * 0.05)) * Math.sin(z * 0.11 - 1.3 * Math.sin(x * 0.07));
    const bare = y < 0.05 || path > 0 || c > 0.8 || onRock(x, z) || (inside(x, z) && plants.turfSuppressGrid[cellOf(plants, x, z)] === 1);
    ids[k] = bare ? NO_GRASS : s < 1.13 && drift > -0.1 ? 3 : path > -1.6 || c > 0.4 ? 0 : drift > 0.3 && y > 1.6 ? 2 : 1;
  }
  return { stand, rockSpecies, rocks: stones.instances.subarray(0, stones.count * 8), plantSpecies, plants: plants.instances.subarray(0, plants.count * 8), heights, ids, field };
}

export async function makeGrove(renderer: THREE.WebGPURenderer, clouds: CloudLayer, cooked: CookedTreesPack, onStep: (say: string) => void) {
  onStep("Setting out the wood");
  await new Promise((r) => setTimeout(r));
  const site = survey();
  const scene = new THREE.Scene();
  const sun = new THREE.Vector3(...SUN), uSun = uniform(sun), uTime = uniform(0);
  const uShade = uniform(new THREE.Vector3(...SHADE_TINT));
  const noise = noiseTexture();
  noise.anisotropy = 8;
  const sky = createAtmosphere({ turbidity: 2.6, hazeDensity: 1.5, hazeScaleHeight: 60 });
  sky.update(sun);
  const air = (col: Vec3, at: Vec3): Vec3 => sky.air(col, at);
  const light = (env: { sun: THREE.Vector3; sunTint: THREE.Vector3; shadeTint: THREE.Vector3; wind?: THREE.Vector3 }) => {
    env.sun.copy(sun);
    env.sunTint.set(...SUN_TINT);
    env.shadeTint.set(...SHADE_TINT);
    env.wind?.copy(WIND);
  };

  const map = new THREE.DataTexture(site.field, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  /** Height (r), metres in from the path's edge (g), crown cover (b). */
  const field = (xz: Vec2) => texture(map, xz.sub(X0).div(CELL).add(0.5).div(N)).level(float(0));

  onStep("Raising the trees");
  const species = SPECIES.map((n) => ALL_SPECIES.find((s) => s.name === n)!);
  const keys = cooked.variants.map((v) => v.key);
  const wood: TreesOptions = {
    species, look: "real", growthModel: "cambium", cooked, shapes: "pack",
    scans: SCANS,
    trees: site.stand.map((t) => {
      const s = SHAPES[t.shape];
      return { x: t.x, y: t.y, z: t.z, yaw: t.yaw, species: s.species, shape: keys[t.shape], height: s.height * t.scale, crownRadius: s.crownRadius * t.scale, crownBase: s.crownBase * t.scale, trunkRadius: s.trunkRadius * t.scale };
    }),
    world: { sun: (xz) => clouds.transmission(xz), air },
  };
  const found = checkCooked(wood);
  if (found.use !== "meshes" || found.missing.length) console.warn(`[grove] the trees' file is used as "${found.use}": ${found.why.join("; ")}. Run node tools/cook-grove.mjs.`);
  const trees = await createTreesAsync(wood);
  light(trees.environment);
  trees.environment.day = DAY;
  trees.environment.leafDay = null;
  trees.bakeShade({ x0: X0, z0: X0, width: SIDE, depth: SIDE, cell: 0.75 });
  scene.add(trees.object);
  const sunAt = (xz: Vec2): Float => trees.sunAt(xz).mul(clouds.transmission(xz));

  onStep("Sowing the meadow");
  await new Promise((r) => setTimeout(r));
  const grid = { nx: N, nz: N, x0: X0, z0: X0, cell: CELL };
  const sown = cloneSpecies([GRASSES.rough, GRASSES.hayMeadow, GRASSES.fescueInSeed, MORE_PLANTS.rush]);
  sown[1].height = 0.36;
  // (One meadow, grazed here and left there: the short grass takes the long grass's green, and they run into each other.)
  Object.assign(sown[0], { color: "#6c8842", variation: 0.22, height: 0.11 });
  for (const s of sown) s.edgeBlend = 0.8;
  Object.assign(sown[2], { density: 1, clump: 0.6 });
  for (const b of sown[1].blooms) b.perM2 *= 2.4;
  const grass = createGrass({ height: heightGrid({ heights: site.heights, ...grid }), map: speciesMap({ ids: site.ids, ...grid }), species: sown, noise, world: { sun: sunAt, air } });
  light(grass.environment);
  grass.look.bare.setRGB(0.12, 0.085, 0.05);
  scene.add(grass.object);

  const rocks = createRocks({ instances: site.rocks, species: site.rockSpecies, world: { ground: (xz) => field(xz).r, sun: (xz) => sunAt(xz), air } });
  light(rocks.environment);
  Object.assign(rocks.environment, { moss: 0.65, lichen: 0.5, waterLevel: 0 });
  scene.add(rocks.object);

  const flora = createFlora({
    instances: site.plants, species: site.plantSpecies,
    world: { height: (xz) => ({ height: field(xz).r, normal: normalize(vec3(field(xz.sub(vec2(0.75, 0))).r.sub(field(xz.add(vec2(0.75, 0))).r), 1.5, field(xz.sub(vec2(0, 0.75))).r.sub(field(xz.add(vec2(0, 0.75))).r))) }), sun: sunAt, air },
  });
  light(flora.environment);
  flora.environment.day = DAY;
  scene.add(flora.object);

  // The ground: the grass's own colour, leaf litter under the crowns, dust on the path, mud where the bank goes under.
  const plane = new THREE.PlaneGeometry(SIDE, SIDE, N - 1, N - 1).rotateX(-Math.PI / 2);
  const pos = plane.getAttribute("position") as THREE.BufferAttribute;
  for (let k = 0; k < pos.count; k++) pos.setY(k, site.heights[k]);
  plane.computeVertexNormals();
  plane.computeBoundingSphere();
  const soil = new THREE.MeshBasicNodeMaterial({ fog: false });
  soil.colorNode = Fn(() => {
    const at = positionWorld, xz = vec2(at.x, at.z), here = field(xz);
    const up = normalize(vec3(field(xz.sub(vec2(0.75, 0))).r.sub(field(xz.add(vec2(0.75, 0))).r), 1.5, field(xz.sub(vec2(0, 0.75))).r.sub(field(xz.add(vec2(0, 0.75))).r)));
    const turned = vec2(xz.x.mul(0.81).add(xz.y.mul(0.59)), xz.y.mul(0.81).sub(xz.x.mul(0.59)));
    // (Tiles of sizes that do not divide each other, one turned: laid once each they never show as a grid.)
    const fine = texture(noise, xz.div(11.3)), grit = texture(noise, turned.div(4.7)), crumb = texture(noise, xz.div(1.9));
    const speck = grit.b.sub(0.5).mul(0.55).add(crumb.g.sub(0.5).mul(0.5));
    // (The grass's own colour has the trees' shade in it already: only the rest is shaded here, or shade counts twice.)
    const bright = grass.light(up), lit = mix(vec3(uShade), bright, sunAt(xz)).toVar();
    const own = grass.groundColor(xz).mul(bright).toVar();
    // (Close by, what shows between the blades: last year's thatch and crumbs of soil, not one flat green.)
    const near = float(1).sub(smoothstep(7, 26, cameraPosition.distance(at)));
    const sand = texture(noise, xz.div(0.21)), stones = texture(noise, turned.div(0.47));
    const thatch = mix(vec3(0.085, 0.074, 0.038), vec3(0.2, 0.172, 0.088), smoothstep(0.3, 0.7, sand.r.mul(0.55).add(stones.r.mul(0.45)))).mul(crumb.r.mul(0.4).add(0.8));
    own.assign(mix(own, thatch.mul(lit), near.mul(0.65)));
    const litter = mix(vec3(0.052, 0.038, 0.025), vec3(0.15, 0.105, 0.066), smoothstep(0.32, 0.7, grit.r.mul(0.5).add(crumb.b.mul(0.5)))).mul(fine.r.mul(0.5).add(0.75));
    own.assign(mix(own, litter.mul(lit), smoothstep(0.35, 0.95, here.b.add(fine.g.sub(0.5).mul(0.9)).add(grit.g.sub(0.5).mul(0.6)))));
    const on = smoothstep(-0.12, 0.2, here.g.add(fine.g.sub(0.5).mul(0.3)).add(grit.r.sub(0.5).mul(0.16)));
    const dust = mix(vec3(0.16, 0.115, 0.07), vec3(0.33, 0.25, 0.165), smoothstep(0.1, 0.8, here.g)).mul(fine.r.sub(0.5).mul(0.35).add(speck.mul(0.7)).add(1));
    // (Grit and small stones at a walker's feet, gone before they would shimmer.)
    const gravel = mix(sand.g.sub(0.5).mul(0.7).add(1), float(1.5), smoothstep(0.66, 0.76, stones.g)).mul(smoothstep(0.2, 0.42, stones.b).mul(0.35).add(0.68));
    own.assign(mix(own, dust.mul(mix(float(1), gravel, float(1).sub(smoothstep(5, 18, cameraPosition.distance(at))))).mul(lit), on));
    own.assign(mix(vec3(0.05, 0.042, 0.026).mul(fine.g.mul(0.5).add(0.75).add(speck)).mul(lit), own, smoothstep(-0.1, 0.22, at.y.add(fine.r.sub(0.5).mul(0.12)))));
    return vec4(air(own, at), 1);
  })();
  const land = new THREE.Mesh(plane, soil);
  land.name = "grove-ground";
  scene.add(land);

  const dome = new THREE.Mesh(new THREE.SphereGeometry(1500, 48, 24), new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false }));
  dome.material.colorNode = Fn(() => {
    const d = normalize(positionLocal), c = clouds.sample(d);
    // (Round the sun the sky is far brighter than a screen: its strongest channel is rolled off and the others go with
    // it, so it keeps its colour, and only the very brightest of it turns to the sun's own pale gold.)
    const raw = sky.skyColor(vec3(d.x, max(d.y, 0.004), d.z)).toVar();
    const peak = raw.r.max(raw.g).max(raw.b);
    const gold = mix(vec3(1), vec3(1.05, 0.93, 0.76), pow(max(dot(d, uSun), 0), float(5)));
    const open = mix(raw.mul(gold).div(max(peak.sub(0.68), 0).mul(1.12).add(1)), vec3(1, 0.93, 0.78), smoothstep(1, 14, peak).mul(0.9));
    const cloud = mix(vec3(0.34, 0.39, 0.48), vec3(1.16, 1.02, 0.86), smoothstep(0.05, 0.85, c.g.mul(0.8).add(c.b.mul(0.25))));
    return vec4(mix(open, cloud, c.r.mul(0.94).mul(smoothstep(0.015, 0.14, d.y))), 1);
  })();
  dome.name = "grove-sky";
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  scene.add(dome);

  const pond = createPond({ ground: (xz) => field(xz).r, sunAt, noise, sun: uSun, time: uTime, air, shallow: [0.075, 0.085, 0.045], deep: [0.012, 0.03, 0.03], glint: [3.4, 2.7, 1.8], x: 0, z: -4, width: 84, depth: 52 });
  scene.add(pond.mesh);

  const ready = Promise.all([trees.ready, rocks.ready, flora.ready]).then((r) => r.every(Boolean));
  return {
    scene, trees, grass, rocks, flora, ready, stand: site.stand,
    counts: { trees: site.stand.length, rocks: site.rocks.length / 8, plants: site.plants.length / 8 },
    /** `off`: parts left out (mirror, grass, flora, rocks, trees), to see what each costs. */
    update(camera: THREE.PerspectiveCamera, seconds: number, off: ReadonlySet<string>) {
      uTime.value = seconds;
      const parts = { trees, rocks, flora, grass };
      const show = () => { for (const [name, part] of Object.entries(parts)) part.object.visible = !off.has(name); };
      show();
      if (!off.has("mirror")) pond.reflect(renderer, camera, (eye) => {
        pond.mesh.visible = grass.object.visible = flora.object.visible = false;
        dome.position.copy(eye.position);
        trees.update(renderer, eye, seconds, true);
        rocks.update(renderer, eye);
        renderer.render(scene, eye);
        pond.mesh.visible = true;
        show();
      });
      dome.position.copy(camera.position);
      if (!off.has("trees")) trees.update(renderer, camera, seconds);
      if (!off.has("rocks")) rocks.update(renderer, camera);
      if (!off.has("flora")) flora.update(renderer, camera, seconds);
      if (!off.has("grass")) grass.update(renderer, camera, seconds);
    },
    dispose() {
      trees.dispose(); rocks.dispose(); flora.dispose(); grass.dispose(); pond.dispose(); sky.dispose(); map.dispose();
      plane.dispose(); soil.dispose(); dome.geometry.dispose(); dome.material.dispose();
    },
  };
}
export type Grove = Awaited<ReturnType<typeof makeGrove>>;
