// The grove, put together from the workspace's parts: Cambium's trees, the grass, the rocks and the wild plants, all
// under one sun and one air. layout.ts says where things stand, sky.ts is the sky and its clouds, water.ts the pond.

import * as THREE from "three/webgpu";
import { Fn, cameraPosition, clamp, dot, float, max, mix, normalize, positionLocal, positionWorld, pow, smoothstep, step, texture, uniform, vec2, vec3, vec4 } from "three/tsl";
import { FLORA_SPECIES, type FloraSiteSample, type FloraSpecies, createFlora, scatterFlora } from "webgpu-flora";
import { GRASSES, MORE_PLANTS, NO_GRASS, cloneSpecies, createGrass, heightGrid, speciesMap } from "webgpu-grass";
import { createScannedRocks } from "webgpu-rocks/scanned";
import { noiseTexture } from "webgpu-stage";
import { ALL_SPECIES, type CookedTreesPack, type TreesOptions, checkCooked, createAtmosphere, createTreesAsync, leastCrownRadius } from "webgpu-trees";
import { GROUND_LAYERS, createGroundLitter, loadGroundScans } from "../../src/index.ts";
import type { lightAtHour } from "./hours.ts";
import { createHills } from "./hills.ts";
import { evenMesh } from "./land.ts";
import { createLife } from "./life.ts";
import { LEVELS, type Level } from "./levels.ts";
import { CLEARINGS, LEAVES, SCANS, SHAPES, SIDE, SPECIES, bareAt, heightAt, isCleared, pathAt as pathFrom, plant, shore as shoreFrom, staleShapes } from "./layout.ts";
import { createShade } from "./shade.ts";
import { PlantSite } from "./site.ts";
import { STONES, layStones } from "./stones.ts";
import type { GroveSky } from "./sky.ts";
import { createPond, createWading } from "./water.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;

/** Where the wind blows to (x, z) and how fast (m/s). */
export const WIND = new THREE.Vector3(0.86, 0.51, 2.6);
/** Early July: the grass in seed, the foxgloves out, the bracken full grown. */

const CELL = 0.75;
const N = SIDE / CELL + 1;
const X0 = -SIDE / 2;
/** The sun on the water, beside its light on a leaf. */
const GLINT = new THREE.Vector3(2.27, 2.18, 1.96);
/** The pond's water: brown with the wood's leaves. */
const POOL = { deep: [0.012, 0.03, 0.03], murk: 0.5 } as const;
/** Side of the square round the pond that has rocks and wild plants (m). Past it they are too far off to tell. */
const NEAR = 216;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** A rule asks the same of one place many times over: the last answer is kept. */
const once = (f: (x: number, z: number) => number) => { let a = NaN, b = NaN, v = 0; return (x: number, z: number) => (x === a && z === b ? v : ((a = x), (b = z), (v = f(x, z)))); };
const pathAt = once(pathFrom), shore = once(shoreFrom);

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
  /** The share of the shade that needle trees throw, 0..1, and how near a trunk is: 1 at its bark, 0 two metres off. */
  const conifer = new Float32Array(M * M), foot = new Float32Array(M * M);
  {
    const all = new Float32Array(M * M);
    for (const t of stand) {
      const shape = SHAPES[t.shape], r = shape.crownRadius * t.scale * 1.15, needle = /pine|Spruce/.test(SPECIES[shape.species]) ? 1 : 0;
      for (let j = Math.max(0, Math.floor(t.z - r - X0)); j <= Math.min(M - 1, t.z + r - X0); j++)
        for (let i = Math.max(0, Math.floor(t.x - r - X0)); i <= Math.min(M - 1, t.x + r - X0); i++) {
          const d = Math.hypot(X0 + i - t.x, X0 + j - t.z), w = Math.max(0, 1 - d / r), k = j * M + i;
          all[k] += w; conifer[k] += w * needle;
          foot[k] = Math.max(foot[k], clamp01(1 - (d - shape.trunkRadius * t.scale) / 2));
        }
    }
    for (let k = 0; k < all.length; k++) if (all[k] > 0) conifer[k] /= all[k];
  }
  const onMetre = (g: Float32Array) => (x: number, z: number) => g[Math.min(M - 1, Math.max(0, Math.round(z - X0))) * M + Math.min(M - 1, Math.max(0, Math.round(x - X0)))];
  const needlesAt = onMetre(conifer), footAt = onMetre(foot);
  // (Asked at every place anything might grow: the trees by squares of eight metres, and only the squares in reach.)
  const SQUARE = 8, squares = new Map<number, typeof stand>(), squareOf = (v: number) => Math.floor(v / SQUARE);
  for (const t of stand) { const k = squareOf(t.x) * 4096 + squareOf(t.z), of = squares.get(k); if (of) of.push(t); else squares.set(k, [t]); }
  const nearTrunk = (x: number, z: number, r: number) => {
    for (let i = squareOf(x - r - 1); i <= squareOf(x + r + 1); i++) for (let j = squareOf(z - r - 1); j <= squareOf(z + r + 1); j++)
      for (const t of squares.get(i * 4096 + j) ?? []) if (Math.hypot(x - t.x, z - t.z) < r + SHAPES[t.shape].trunkRadius) return true;
    return false;
  };
  const slope = (x: number, z: number) => {
    const n = new THREE.Vector3((heightAt(x - 0.4, z) - heightAt(x + 0.4, z)) / 0.8, 1, (heightAt(x, z - 0.4) - heightAt(x, z + 0.4)) / 0.8).normalize();
    return { n, deg: THREE.MathUtils.radToDeg(Math.acos(n.y)) };
  };
  const clear = (x: number, z: number) => pathAt(x, z) < -0.7;
  const square = { x0: -NEAR / 2, z0: -NEAR / 2, width: NEAR, depth: NEAR };

  const stones = layStones({ half: NEAR / 2, canopyAt, nearTrunk });
  const cellOf = (g: { gridNx: number; gridNz: number; gridCell: number }, x: number, z: number) =>
    Math.min(g.gridNz - 1, Math.max(0, Math.floor((z + NEAR / 2) / g.gridCell))) * g.gridNx + Math.min(g.gridNx - 1, Math.max(0, Math.floor((x + NEAR / 2) / g.gridCell)));
  const inside = (x: number, z: number) => Math.abs(x) < NEAR / 2 && Math.abs(z) < NEAR / 2;
  const cover = stones.cover, onCover = (x: number, z: number) => Math.min(cover.nz - 1, Math.floor((z + NEAR / 2) / cover.cell)) * cover.nx + Math.min(cover.nx - 1, Math.floor((x + NEAR / 2) / cover.cell));
  const onRock = (x: number, z: number) => inside(x, z) && cover.under[onCover(x, z)] === 1;
  const halo = (x: number, z: number) => (inside(x, z) ? cover.halo[onCover(x, z)] : 0);

  const plantSpecies: FloraSpecies[] = [FLORA_SPECIES.ladyFern, FLORA_SPECIES.bracken, FLORA_SPECIES.foxglove, FLORA_SPECIES.forestSedge, FLORA_SPECIES.woodSorrel, FLORA_SPECIES.bilberry,
    FLORA_SPECIES.cowParsley, FLORA_SPECIES.stingingNettle, FLORA_SPECIES.bramble, FLORA_SPECIES.yellowFlag, FLORA_SPECIES.reedmace, FLORA_SPECIES.waterLily,
    FLORA_SPECIES.groundIvy, FLORA_SPECIES.dogsMercury, FLORA_SPECIES.whiteClover, FLORA_SPECIES.hazelSapling, FLORA_SPECIES.dogRose,
    FLORA_SPECIES.oxeyeDaisy, FLORA_SPECIES.redCampion, FLORA_SPECIES.meadowsweet, FLORA_SPECIES.spearThistle, FLORA_SPECIES.broadDock];
  /** A plant's row in `plantSpecies`. */
  const row = (id: keyof typeof FLORA_SPECIES) => plantSpecies.indexOf(FLORA_SPECIES[id]);
  /** The pines' knoll, 1 on its top: sour and dry. */
  const knoll = (s: FloraSiteSample) => clamp01(1.25 - Math.hypot(s.x - 40, s.z + 58) / 34);
  const soil = (s: FloraSiteSample) => (s.height > 0.12 && clear(s.x, s.z) && !onRock(s.x, s.z) && !nearTrunk(s.x, s.z, 0.35) ? 1 : 0);
  const edge = (s: FloraSiteSample) => Math.max(0, 1 - Math.abs(canopyAt(s.x, s.z) - 0.35) / 0.3);
  const wet = (s: FloraSiteSample) => clamp01((1.34 - shore(s.x, s.z)) / 0.22);
  /** Metres from the path's edge, and the strip beside it where the tall herbs stand: 1 from half a metre to two metres out. */
  const off = (s: FloraSiteSample) => -pathAt(s.x, s.z);
  const verge = (s: FloraSiteSample) => clamp01((off(s) - 0.35) / 0.4) * clamp01((3.4 - off(s)) / 1.4);
  /** Slow patches, 0 to 1, about half of the ground: each kind of plant has its own, so that no two fill the same edge. */
  const patch = (s: FloraSiteSample, k: number, size = 1) => clamp01(0.5 + 1.1 * Math.sin((s.x * 0.17 + k * 2.1) / size + 1.4 * Math.sin((s.z * 0.11 + k) / size)) * Math.sin((s.z * 0.19 - k * 1.3) / size + 1.2 * Math.sin((s.x * 0.09 - k) / size)));
  /** 1 between two of `shore`'s lines, where the path does not come down to the water. */
  const bank = (s: FloraSiteSample, from: number, to: number) => { const d = shore(s.x, s.z); return d > from && d < to && clear(s.x, s.z) && !onRock(s.x, s.z) ? 1 : 0; };
  /** Dry ground past the bank, in the open: 1 in the meadow. */
  const open = (s: FloraSiteSample) => (s.height > 0.7 ? clamp01(1 - 4 * canopyAt(s.x, s.z)) : 0);
  const near = (s: FloraSiteSample, r: number) => clamp01((r - Math.hypot(s.x, s.z)) / 14);
  const plants = scatterFlora({
    ...square, maxInstances: 36000, seed: 9, species: plantSpecies,
    sampleAt: (x, z) => {
      const c = canopyAt(x, z), h = halo(x, z);
      return new PlantSite(x, z, heightAt(x, z), { moisture: 0.4 + 0.25 * c + 0.35 * h, soilPh: 5.4, fertility: 0.5 + 0.2 * c, exposure: 1 - Math.max(c, h), shelter: Math.max(c, h), litter: 0.2 + 0.7 * c, coniferShare: 0.2, mycorrhiza: 0.5 * c }, (u, v) => slope(u, v).deg);
    },
    rules: [
      { speciesIndex: 0, spacing: 1.3, colonyRadius: 2.4, suitability: (s) => soil(s) * (canopyAt(s.x, s.z) * 0.75 + halo(s.x, s.z) * 1.4 + wet(s) * 0.3) },
      { speciesIndex: 1, spacing: 0.72, colonyRadius: 6, suppressesTurf: true, suitability: (s) => soil(s) * edge(s) * clamp01((Math.hypot(s.x, s.z) - 46) / 24) * 1.4 },
      { speciesIndex: 2, spacing: 0.62, colonyRadius: 1.6, scaleRange: [0.8, 1.45], suitability: (s) => soil(s) * (edge(s) * (0.25 + 0.7 * patch(s, 4)) + 0.35 * verge(s) * patch(s, 4)) },
      { speciesIndex: 3, spacing: 0.9, colonyRadius: 2.2, suitability: (s) => soil(s) * (canopyAt(s.x, s.z) * 0.45 + wet(s) * 0.5) },
      { speciesIndex: row("woodSorrel"), spacing: 0.42, colonyRadius: 1.5, suitability: (s) => soil(s) * clamp01(canopyAt(s.x, s.z) * 1.6 - 0.4) * (1 - 0.7 * knoll(s)) * near(s, 80) },
      // The wood's edge, from the grass in: campion and cow parsley, nettles and brambles by turns, roses and hazels behind.
      { speciesIndex: row("cowParsley"), spacing: 0.55, colonyRadius: 4, scaleRange: [0.7, 1.25], suitability: (s) => soil(s) * (s.height > 0.5 ? 1 : 0) * (edge(s) * patch(s, 1) * 1.1 + verge(s) * patch(s, 2) * 1.1) },
      { speciesIndex: row("redCampion"), spacing: 0.42, colonyRadius: 1.8, scaleRange: [0.95, 1.5], suitability: (s) => soil(s) * (edge(s) * 0.55 + verge(s) * 0.5) * patch(s, 9) },
      { speciesIndex: row("stingingNettle"), spacing: 0.36, colonyRadius: 2.4, scaleRange: [0.65, 1.3], suppressesTurf: true, suitability: (s) => soil(s) * edge(s) * patch(s, 3) * 1.4 },
      { speciesIndex: row("bramble"), spacing: 1.1, colonyRadius: 4.5, scaleRange: [0.75, 1.35], suppressesTurf: true, suitability: (s) => soil(s) * (edge(s) * (1 - patch(s, 3)) * 1.2 + 0.14 * canopyAt(s.x, s.z)) },
      { speciesIndex: row("dogRose"), spacing: 2.2, colonyRadius: 5, scaleRange: [0.8, 1.3], suppressesTurf: true, suitability: (s) => (off(s) > 2.2 ? soil(s) * edge(s) * patch(s, 10) * 1.5 : 0) },
      { speciesIndex: row("hazelSapling"), spacing: 2.4, colonyRadius: 6, scaleRange: [0.55, 1.35], suppressesTurf: true, suitability: (s) => (off(s) > 2.6 && shore(s.x, s.z) > 1.35 && !nearTrunk(s.x, s.z, 1.6) ? soil(s) * clamp01(canopyAt(s.x, s.z) * 2) * patch(s, 11) * 0.8 * (1 - knoll(s)) : 0) },
      // Under the crowns: dog's mercury in sheets, ivy round the trunks.
      { speciesIndex: row("dogsMercury"), spacing: 0.4, colonyRadius: 3.6, scaleRange: [0.7, 1.2], suppressesTurf: true, suitability: (s) => soil(s) * clamp01(canopyAt(s.x, s.z) * 2.4 - 0.4) * patch(s, 12) * (1 - knoll(s)) * 1.9 * near(s, 95) },
      { speciesIndex: row("groundIvy"), spacing: 0.55, colonyRadius: 3, scaleRange: [0.8, 1.4], suppressesTurf: true, suitability: (s) => soil(s) * canopyAt(s.x, s.z) * ((nearTrunk(s.x, s.z, 2.4) ? 0.9 : 0.1) + 0.9 * (1 - patch(s, 12))) * near(s, 95) },
      // The path's edge and the meadow: clover trodden low, docks and thistles here and there, daisies in drifts.
      { speciesIndex: row("whiteClover"), spacing: 0.42, colonyRadius: 1.8, scaleRange: [0.7, 1.2], suitability: (s) => (s.height > 0.4 && !onRock(s.x, s.z) ? clamp01((off(s) + 0.1) / 0.25) * clamp01((1.3 - off(s)) / 0.6) * 0.9 * near(s, 70) : 0) },
      { speciesIndex: row("oxeyeDaisy"), spacing: 0.5, colonyRadius: 3.2, scaleRange: [0.85, 1.35], suitability: (s) => soil(s) * open(s) * patch(s, 13) * (0.5 * verge(s) + 0.28) * near(s, 80) },
      { speciesIndex: row("spearThistle"), spacing: 1.6, colonyRadius: 1.4, scaleRange: [0.7, 1.3], suitability: (s) => soil(s) * (open(s) * 0.07 + verge(s) * 0.1) },
      { speciesIndex: row("broadDock"), spacing: 1.2, colonyRadius: 1.8, scaleRange: [0.7, 1.25], suitability: (s) => soil(s) * clamp01(1 - 3 * canopyAt(s.x, s.z)) * (verge(s) * 0.24 + bank(s, 1.05, 1.3) * 0.16 + open(s) * 0.02) },
      // The pond: lilies on the water, reedmace with its feet in it, flags along the line, meadowsweet behind them.
      { speciesIndex: row("waterLily"), spacing: 0.95, colonyRadius: 4, scaleRange: [0.75, 1.2], standsAt: () => 0.004, suitability: (s) => bank(s, 0.55, 0.9) * patch(s, 7) * 1.2 },
      { speciesIndex: row("reedmace"), spacing: 0.35, colonyRadius: 4.5, scaleRange: [0.75, 1.2], suitability: (s) => bank(s, 0.9, 1.005) * patch(s, 6) * 1.3 },
      { speciesIndex: row("yellowFlag"), spacing: 0.4, colonyRadius: 2.8, scaleRange: [0.8, 1.2], suitability: (s) => bank(s, 0.965, 1.07) * (0.3 + patch(s, 5)) },
      { speciesIndex: row("meadowsweet"), spacing: 0.5, colonyRadius: 2.6, scaleRange: [0.75, 1.25], suitability: (s) => bank(s, 1.03, 1.2) * patch(s, 8) * 1.1 },
      { speciesIndex: row("bilberry"), spacing: 0.75, colonyRadius: 3.4, suppressesTurf: true, suitability: (s) => soil(s) * canopyAt(s.x, s.z) * (0.16 + 0.95 * knoll(s)) },
    ],
  });

  // Heights, and what grass grows where: 0 trodden, 1 meadow, 2 fescue in seed, 3 rushes.
  // And of the soil: how much of the shade is needle trees', how wet it is, how close a trunk stands.
  const heights = new Float32Array(N * N), ids = new Uint8Array(N * N), field = new Uint16Array(N * N * 4), soils = new Uint16Array(N * N * 4);
  const half = THREE.DataUtils.toHalfFloat;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = X0 + i * CELL, z = X0 + j * CELL, k = j * N + i, y = heightAt(x, z), s = shore(x, z), path = pathAt(x, z);
    // (Where the crowns' shade wins over the grass is ragged, in tongues of a metre or three: no round beds.)
    const over = canopyAt(x, z), rag = Math.sin(x * 0.83 + 1.9 * Math.sin(z * 0.47 + 1)) * Math.sin(z * 0.71 - 1.6 * Math.sin(x * 0.39)) * 0.34 + Math.sin(x * 2.3 + 1.4 * Math.sin(z * 1.7)) * Math.sin(z * 2.1 + x * 0.6) * 0.16;
    const c = over > 0 ? clamp01(over + rag * Math.min(1, 4 * over)) : 0;
    heights[k] = y;
    field.set([half(y), half(path), half(over), half(inside(x, z) && plants.turfSuppressGrid[cellOf(plants, x, z)] === 1 ? 1 : 0)], k * 4);
    soils.set([half(needlesAt(x, z)), half(clamp01((1.24 - s) / 0.2)), half(footAt(x, z)), half(1 - 0.6 * halo(x, z) ** 2)], k * 4);
    const drift = Math.sin(x * 0.13 + 1.7 * Math.sin(z * 0.05)) * Math.sin(z * 0.11 - 1.3 * Math.sin(x * 0.07));
    // (How thick it stands is said where it is drawn, by `grassAt`: here only what kind it would be.)
    const wild = Math.sin(x * 0.052 + 2.1 + 1.2 * Math.sin(z * 0.041)) + 0.8 * Math.sin(z * 0.069 - 0.7 + Math.sin(x * 0.083));
    ids[k] = y < -0.3 || onRock(x, z) ? NO_GRASS : s < 1.13 && drift > -0.1 ? 3 : c > 0.22 ? 5 : path > -1.1 ? 0 : drift > 0.42 && y > 1.6 ? 2 : wild > 0.1 && path < -2.4 ? 4 : 1;
  }
  let grown = plants.instances.subarray(0, plants.count * 8);
  if (CLEARINGS.length) {
    // (0.85 is what `grassAt` takes off under a plant: here all of it goes.)
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const bare = bareAt(X0 + i * CELL, X0 + j * CELL), k = (j * N + i) * 4 + 3; if (bare > 0) field[k] = half(Math.max(bare / 0.85, THREE.DataUtils.fromHalfFloat(field[k]))); }
    const free = Array.from({ length: plants.count }, (_, i) => i * 8).filter((o) => !isCleared(grown[o], grown[o + 2], 0.15));
    grown = Float32Array.from({ length: free.length * 8 }, (_, k) => grown[free[k >> 3] + (k & 7)]);
  }
  return { stand, stones, plantSpecies, plants: grown, heights, ids, field, soils };
}

type HourLight = ReturnType<typeof lightAtHour>;

export async function makeGrove(renderer: THREE.WebGPURenderer, clouds: GroveSky, coming: Promise<CookedTreesPack>, first: HourLight, onStep: (say: string) => void) {
  // (The ground's pictures are asked for before everything else's. Nothing can be drawn without them, and only what is drawn gets
  // its programs from the graphics card, which on a first visit take as long as all the other pictures: so the two go on together.)
  const laying = loadGroundScans();
  laying.catch(() => {});
  coming.catch(() => {});
  onStep("Setting out the wood");
  await new Promise((r) => setTimeout(r));
  const site = survey();
  const scene = new THREE.Scene();
  const sun = new THREE.Vector3(), uSun = uniform(sun), uTime = uniform(0);
  const uShade = uniform(new THREE.Vector3()), uDay = uniform(new THREE.Vector3(1, 1, 1)), uGlint = uniform(new THREE.Vector3()), uSunTint = uniform(new THREE.Vector3()), uNoSun = uniform(0), skyOf = new THREE.Vector3();
  let lawn: THREE.Vector3 | null = null;
  const uGrass = uniform(new THREE.Vector3(1, 1, 1)), uTall = uniform(1), uFresh = uniform(0), uTurned = uniform(0);
  const noise = noiseTexture();
  noise.anisotropy = 8;
  const sky = createAtmosphere({ turbidity: 2.6, hazeDensity: 0.95, hazeScaleHeight: 60 });
  const air = (col: Vec3, at: Vec3): Vec3 => sky.air(col, at);
  const lit: { sun: THREE.Vector3; sunTint: THREE.Vector3; shadeTint: THREE.Vector3 }[] = [], airFor = new THREE.Vector3();
  /** Give everything the hour's light. */
  const dawn = (hour: HourLight, now = true) => {
    sun.set(...hour.toward);
    // (Under the horizon it lights nothing: its colour is none. Held a little over it, no side of a leaf turns odd.)
    sun.setY(Math.max(0.02, sun.y)).normalize();
    for (const env of lit) { env.sun.copy(sun); env.sunTint.set(...hour.sun); env.shadeTint.set(...hour.shade); }
    // (The grass is drawn as so much shade and so much sun, wherever the sun reaches. With none in the sky a blade in the open would be
    // darker than one under a tree, and a daisy between them a lamp: what is over all of it then is the one sky.)
    uNoSun.value = 1 - THREE.MathUtils.smoothstep(hour.sun[1] / hour.shade[1], 0, 0.6);
    lawn?.max(skyOf.set(...hour.shade).multiplyScalar(0.5));
    uShade.value.set(...hour.shade);
    uSunTint.value.set(...hour.sun);
    uDay.value.set(hour.shade[0] / 0.47, hour.shade[1] / 0.54, hour.shade[2] / 0.64);
    uGlint.value.set(...hour.sun).multiply(GLINT);
    // (The air's own colours are worked out on the CPU: once for every half degree.)
    if (now || airFor.dot(sun) < Math.cos(0.009)) sky.update(airFor.copy(sun));
  };
  const light = (env: { sun: THREE.Vector3; sunTint: THREE.Vector3; shadeTint: THREE.Vector3; wind?: THREE.Vector3 }) => {
    lit.push(env);
    env.wind?.copy(WIND);
    dawn(first, false);
  };
  dawn(first);

  const map = new THREE.DataTexture(site.field, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  const soils = new THREE.DataTexture(site.soils, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
  soils.magFilter = soils.minFilter = THREE.LinearFilter;
  soils.needsUpdate = true;
  /** Height (r), metres in from the path's edge (g), crown cover (b), under a plant that lets no grass grow (a). */
  const field = (xz: Vec2) => texture(map, xz.sub(X0).div(CELL).add(0.5).div(N)).level(float(0));
  /** The needle trees' share of the shade (r), how wet it is (g), how near a trunk stands (b). */
  const soilAt = (xz: Vec2) => texture(soils, xz.sub(X0).div(CELL).add(0.5).div(N)).level(float(0));
  /**
   * How thick the grass stands at a place (x, 0..1) and how well it does (y): one answer for the grass and for the ground
   * under it, so that where the blades thin out the leaves and the soil between them are already there.
   */
  const grassAt = (xz: Vec2) => {
    const f = field(xz), wide = texture(noise, xz.div(11.9).add(0.37)).level(float(0)), small = texture(noise, xz.div(2.1).add(0.11)).level(float(0)), hand = texture(noise, xz.div(0.53)).level(float(0));
    const rag = wide.g.sub(0.5).mul(0.9).add(small.r.sub(0.5).mul(0.7)).add(hand.b.sub(0.5).mul(0.35));
    const light = float(1).sub(smoothstep(0.3, 0.92, f.b.add(rag.mul(0.8)))), off = float(1).sub(smoothstep(-0.75, 0.12, f.g.add(rag.mul(0.8)))), dry = smoothstep(0.0, 0.3, f.r.add(rag.mul(0.25)));
    const free = float(1).sub(f.a.mul(0.85));
    return vec2(light.mul(off).mul(dry).mul(free), mix(float(0.42), float(1), smoothstep(0.25, 0.95, light.mul(off))));
  };

  const shade = createShade(renderer, { ground: (xz) => field(xz).r, cloud: (xz) => mix(float(0.42), float(1), clouds.transmission(xz)), side: SIDE, casters: (eye, whole) => casters(eye, whole) });
  const sunAt = (xz: Vec2): Float => shade.onGround(xz);

  /** How much of each layer lies at a place, in the order of `GROUND_LAYERS`; and how wet it is. */
  const lies = (xz: Vec2) => {
    const f = field(xz).toVar(), s = soilAt(xz).toVar(), stand = grassAt(xz).x.toVar();
    const wide = texture(noise, xz.div(8.3).add(0.71)).level(float(0)), small = texture(noise, xz.div(1.3).add(0.27)).level(float(0));
    const rag = wide.r.sub(0.5).add(small.g.sub(0.5).mul(0.5)).toVar();
    const wood = smoothstep(0.12, 0.6, f.b.add(rag.mul(0.5))).toVar(), needles = smoothstep(0.3, 0.7, s.r.add(rag.mul(0.6))).toVar();
    const path = smoothstep(-0.35, 0.35, f.g.add(rag.mul(0.8))).toVar(), under = float(1).sub(smoothstep(-0.08, 0.34, f.r.add(rag.mul(0.3)))).toVar();
    const land = float(1).sub(under), bare = float(1).sub(path);
    // (Moss where it is damp, on the shaded side of the wood's floor, and up to a trunk's foot.)
    const damp = smoothstep(0.55, 0.78, wide.b.mul(0.7).add(small.b.mul(0.3)).add(s.g.mul(0.2)).add(s.b.mul(0.28)).add(wood.mul(0.06)));
    const share: Record<(typeof GROUND_LAYERS)[number], Float> = {
      "oak-litter": wood.mul(float(1).sub(needles)).mul(bare.mul(0.85).add(0.15)).mul(land),
      needles: wood.mul(needles).mul(bare.mul(0.8).add(0.2)).mul(land),
      moss: damp.mul(bare).mul(land).mul(wood.mul(0.65).add(0.3)),
      path: path.mul(land),
      thatch: stand.mul(0.9).mul(land),
      shore: under,
      soil: float(0.16).mul(land),
    };
    return { share: GROUND_LAYERS.map((id) => share[id]), stand, path, under, wet: s.g };
  };

  const wading = createWading({ noise, time: uTime as unknown as Float, sun: vec3(uSun) as unknown as Vec3, deep: POOL.deep, murk: POOL.murk });
  /** The air before a thing, and the water before it where it stands in some. */
  const past = (colour: Vec3, at: Vec3): Vec3 => air(wading.seen(colour, at), at);

  // Loose on top of the ground: fallen leaves, twigs, cones. (Begun here for its picture's sake: see above.)
  const slopeAt = (xz: Vec2) => normalize(vec3(field(xz.sub(vec2(0.75, 0))).r.sub(field(xz.add(vec2(0.75, 0))).r), 1.5, field(xz.sub(vec2(0, 0.75))).r.sub(field(xz.add(vec2(0, 0.75))).r)));
  const strewn = createGroundLitter({
    ground: (xz) => ({ height: field(xz).r, normal: slopeAt(xz) }), sun: sunAt, air,
    lies: (xz) => {
      const { share } = lies(xz), f = field(xz), wood = share[0].add(share[1]);
      // (A few blow out onto the path and into the short grass round the wood.)
      const under = smoothstep(0.02, 0.35, f.b).mul(step(0.06, f.r)).toVar(), blown = under.mul(uFresh.mul(0.5).add(0.1));
      return { leaves: share[0].mul(0.95).add(share[1].mul(0.12)).add(blown), twigs: wood.mul(0.5).add(blown.mul(0.6)), cones: share[1].mul(0.4), over: smoothstep(0.02, 0.3, f.b).mul(float(1).sub(soilAt(xz).r)) };
    },
  });
  strewn.catch(() => {});

  onStep("Fetching the trees");
  const cooked = await coming;
  onStep("Raising the trees");
  const species = SPECIES.map((n) => { const s = ALL_SPECIES.find((q) => q.name === n)!; return LEAVES[n] ? { ...s, leafColor: LEAVES[n] } : s; });
  // (Found by species and seed, not by its row: a shape added in between moves no other.)
  const keys = SHAPES.map((s) => cooked.variants.find((v) => v.speciesName === SPECIES[s.species] && v.card?.seed === s.seed)?.key);
  const wood: TreesOptions = {
    species, look: "real", growthModel: "cambium", cooked, shapes: "pack", sparseTwigs: true, midBark: true, temporal: true,
    scans: SCANS,
    trees: site.stand.map((t) => {
      const s = SHAPES[t.shape];
      return { x: t.x, y: t.y, z: t.z, yaw: t.yaw, species: s.species, shape: keys[t.shape], height: s.height * t.scale, crownRadius: s.crownRadius * t.scale, crownBase: s.crownBase * t.scale, trunkRadius: s.trunkRadius * t.scale };
    }),
    world: { sun: (xz) => shade.cloudAt(xz), sun3d: (at) => shade.onLeaf(at), woodSun: (at, normal) => shade.onThing(at, normal, 8), air },
  };
  const stale = staleShapes(cooked.variants, (s) => leastCrownRadius(species[s.species], s.height, s.crownBase));
  if (stale.length) console.warn(`[grove] the trees' file does not have ${stale.map((id) => `"${id}"`).join(", ")} as layout.ts has it, and draws the nearest it has. Run node tools/cook-grove.mjs.`);
  const found = checkCooked(wood);
  if ((found.use !== "meshes" && import.meta.env.DEV) || found.missing.length) console.warn(`[grove] the trees' file is used as "${found.use}": ${found.why.join("; ")}. Run node tools/cook-grove.mjs.`);
  const trees = await createTreesAsync(wood);
  // (The mirror and the sun's picture are drawn here with the very cameras the trees are picked for.)
  trees.detail.twigTrim = "all";
  light(trees.environment);
  trees.environment.day = first.season.date;
  scene.add(trees.object);

  onStep("Sowing the meadow");
  await new Promise((r) => setTimeout(r));
  const grid = { nx: N, nz: N, x0: X0, z0: X0, cell: CELL };
  // A meadow is no lawn: the lush of it, what has gone to seed, the dry banks, and thin soft grass where the wood's shade begins.
  const sown = cloneSpecies([GRASSES.commonBent, GRASSES.hayMeadow, GRASSES.fescueInSeed, MORE_PLANTS.rush, GRASSES.hayMeadow, GRASSES.commonBent]);
  Object.assign(sown[0], { color: "#5f7643", variation: 0.32, height: 0.13, density: 1.4, dry: 0.13, seedShare: 0.05, seedTint: [1.35, 1.18, 0.96], blooms: [
    { flower: "daisy", perM2: 16, cover: 0.2, site: 0, where: "drifts" }, { flower: "clover", perM2: 12, cover: 0.2, site: 0, where: "drifts" },
    { flower: "selfheal", perM2: 9, cover: 0.14, site: 0, where: "drifts" }, { flower: "plantain", perM2: 6, cover: 0.25, site: 0.2, where: "drifts" }] });
  Object.assign(sown[1], { color: "#647c46", height: 0.38, heightSpread: 0.75, width: 0.004, widthSpread: 0.0024, density: 0.75, variation: 0.34, dry: 0.13, seedShare: 0.08, patchKind: "blotches", patch: 0.34, patchSize: 5, patchSite: -0.3, patchTint: [0.78, 0.88, 0.8], patchTall: 1.25, mosaic: 0.22, mosaicSize: 2.6, blooms: [
    { flower: "buttercup", perM2: 20, cover: 0.32, site: -0.3, where: "drifts" }, { flower: "redClover", perM2: 13, cover: 0.2, site: 0, where: "drifts" },
    { flower: "oxeye", perM2: 15, cover: 0.24, site: 0.1, where: "drifts" }, { flower: "plantain", perM2: 7, cover: 0.3, site: 0, where: "drifts" }] });
  Object.assign(sown[2], { color: "#8c9560", density: 1, clump: 0.7, seedShare: 0.24, variation: 0.3 });
  Object.assign(sown[4], { name: "Hay meadow in seed", color: "#6f8450", height: 0.52, heightSpread: 0.85, variation: 0.36, dry: 0.2, seedShare: 0.34, density: 0.75, seedTint: [1.55, 1.24, 0.98], patchKind: "blotches", patch: 0.3, patchSize: 4, patchSite: 0.3, patchTint: [1.14, 1.05, 0.86], patchTall: 0.86, mosaic: 0.24, mosaicSize: 2, blooms: [
    { flower: "oxeye", perM2: 17, cover: 0.34, site: 0.1, where: "drifts" }, { flower: "knapweed", perM2: 12, cover: 0.3, site: 0, where: "drifts" },
    { flower: "yarrow", perM2: 8, cover: 0.22, site: 0.2, where: "drifts" }, { flower: "catsear", perM2: 9, cover: 0.2, site: 0.4, where: "drifts" }] });
  Object.assign(sown[5], { name: "Wood grass", color: "#56703d", height: 0.2, heightSpread: 0.7, width: 0.0024, widthSpread: 0.001, variation: 0.3, density: 0.62, dry: 0.12, splay: 1.2, droop: 1.5, clump: 1, seedShare: 0, blooms: [
    { flower: "speedwell", perM2: 20, cover: 0.24, site: 0, where: "drifts" }, { flower: "buttercup", perM2: 5, cover: 0.12, site: 0, where: "drifts" }] });
  for (const s of sown) s.edgeBlend = 1.1;
  const kinds = speciesMap({ ids: site.ids, ...grid });
  const grass = createGrass({
    height: heightGrid({ heights: site.heights, ...grid }), species: sown, noise, world: { sun: (xz) => max(sunAt(xz), uNoSun) as unknown as Float, air, tint: () => vec3(uGrass) }, livingFields: { canopy: true, farStreaks: true },
    map: { ...kinds, sample: (xz) => { const g = grassAt(xz), kind = kinds.sample(xz); return { ...kind, density: g.x.mul(step(kind.species, float(NO_GRASS - 0.5))), vigor: g.y.mul(uTall) }; }, dispose: () => kinds.dispose() },
  });
  lawn = grass.environment.sunTint;
  light(grass.environment);
  grass.look.bare.setRGB(0.12, 0.085, 0.05);
  // (As in the made places: duller light through its leaves, and flowers that lie as they grow.)
  Object.assign(grass.look, { through: [1.08, 1.24, 0.32], flowersLie: 0.6, growth: 0.6 });
  scene.add(grass.object);

  const rocks = createScannedRocks({
    instances: site.stones.instances, assets: STONES,
    world: {
      ground: (xz) => field(xz).r, air: past,
      sun: (xz) => shade.past(xz), sun3d: (at, normal) => shade.onThing(at, normal, 10).mul(wading.lit(at)) as unknown as Float,
      // (Leaves lie at a stone's foot under the crowns; out in the grass and by the water it stands in earth.)
      soil: (xz, leaves) => {
        const rough = clamp(dot(leaves, vec3(0.33)).div(0.1), 0.35, 1.9), open = mix(vec3(0.052, 0.038, 0.024), vec3(0.165, 0.155, 0.07), grassAt(xz).x);
        return mix(open.mul(rough), leaves, smoothstep(0.1, 0.5, field(xz).b));
      },
      litter: (xz) => smoothstep(0.15, 0.6, field(xz).b),
    },
  });
  light(rocks.environment);
  Object.assign(rocks.environment, { moss: 1, lichen: 0.6, litter: 0.7, waterLevel: 0 });
  scene.add(rocks.object);

  const flora = createFlora({
    photographed: true,
    instances: site.plants, species: site.plantSpecies, temporal: true,
    world: { height: (xz) => ({ height: field(xz).r, normal: normalize(vec3(field(xz.sub(vec2(0.75, 0))).r.sub(field(xz.add(vec2(0.75, 0))).r), 1.5, field(xz.sub(vec2(0, 0.75))).r.sub(field(xz.add(vec2(0, 0.75))).r))) }), sun: (xz) => shade.past(xz), sun3d: (at, normal) => shade.onThing(at, normal, 8), air: past },
  });
  light(flora.environment);
  flora.environment.day = first.season.date;
  scene.add(flora.object);

  // The ground: photographs of leaf litter, needles, moss, earth, thatch and pebbles, laid into each other by their heights
  // (src/ground-scans.ts), and far off the grass's own colour.
  const scans = await laying;
  // (A tenth of the grid's triangles: within a centimetre of it, and half of that at the water's edge, which it draws.)
  const { corners, triangles } = evenMesh(site.heights, N, (i, j) => (Math.abs(shore(X0 + i * CELL, X0 + j * CELL) - 1) < 0.2 ? 0.004 : 0.008));
  const plane = new THREE.BufferGeometry().setIndex(new THREE.BufferAttribute(triangles, 1));
  plane.setAttribute("position", new THREE.BufferAttribute(Float32Array.from({ length: corners.length * 3 }, (_, q) => { const k = corners[Math.floor(q / 3)]; return q % 3 === 0 ? X0 + (k % N) * CELL : q % 3 === 1 ? site.heights[k] : X0 + Math.floor(k / N) * CELL; }), 3));
  plane.computeBoundingSphere();
  const soil = new THREE.MeshBasicNodeMaterial({ fog: false });
  soil.colorNode = Fn(() => {
    const at = positionWorld, xz = vec2(at.x, at.z), away = cameraPosition.distance(at).toVar();
    const up = normalize(vec3(field(xz.sub(vec2(0.75, 0))).r.sub(field(xz.add(vec2(0.75, 0))).r), 1.5, field(xz.sub(vec2(0, 0.75))).r.sub(field(xz.add(vec2(0, 0.75))).r))).toVar();
    const turned = vec2(xz.x.mul(0.81).add(xz.y.mul(0.59)), xz.y.mul(0.81).sub(xz.x.mul(0.59)));
    const { share, stand, under } = lies(xz);
    const laid = scans.lay({ xz: xz.add(wading.bent(at as unknown as Vec3)) as unknown as Vec2, share, noise });
    const lean = laid.normal, n = normalize(vec3(up.x.add(lean.x), up.y.mul(max(lean.y, 0.2)), up.z.add(lean.z))).toVar();
    // (Wet earth is dark and shines: at the water's edge, and as far up as the pond draws.)
    const wet = float(1).sub(smoothstep(0.02, 0.4, at.y)).toVar();
    // (A slow change over the whole of it, or a wood's floor is one brown.)
    const slow = texture(noise, turned.div(41)).level(float(0)), tone = slow.r.sub(0.5).mul(0.5).add(1).toVar();
    // (This autumn's leaves lie gold on last year's.)
    const gold = smoothstep(0.2, 0.7, share[0]).mul(uFresh).mul(smoothstep(0.35, 0.65, laid.height.add(slow.b.sub(0.5)))).mul(0.7);
    const colour = laid.color.mul(mix(vec3(1), vec3(1.75, 1.12, 0.55), gold)).mul(tone).mul(mix(float(1), float(0.5), wet)).toVar();
    const sunny = sunAt(xz).mul(wading.lit(at as unknown as Vec3)).toVar();
    const bright = vec3(uSunTint).mul(max(dot(n, uSun), 0)), sky = vec3(uShade).mul(n.y.mul(0.35).add(0.65)).mul(laid.open.mul(0.75).add(0.25)).mul(soilAt(xz).a);
    const look = normalize(cameraPosition.sub(at)), half = normalize(look.add(uSun)), rough = mix(laid.roughness, float(0.3), wet);
    const tight = float(2).div(pow(rough, 4)).sub(1.9), shine = pow(max(dot(n, half), 0), tight).mul(tight.add(2)).mul(0.125).mul(mix(float(0.02), float(0.05), wet)).mul(smoothstep(-0.02, 0.01, at.y));
    const own = colour.mul(bright.mul(sunny).mul(laid.open.mul(0.4).add(0.6)).add(sky)).add(vec3(uSunTint).mul(shine).mul(sunny).mul(max(dot(n, uSun), 0))).toVar();
    // Where grass stands, the eye sees blades and not what they grow from: more of them the farther off, and the flatter it looks.
    // (`grass.groundColor(xz)` already includes `mix(inShade(), 1, sunReach)` via `world.sun`, so multiply by `grass.light(up)` once.)
    const meadow = grass.groundColor(xz).mul(grass.light(up)).toVar();
    const wideN = texture(noise, xz.div(93)), drifts = texture(noise, turned.div(37)), far = smoothstep(22, 80, away);
    const straw = smoothstep(0.42, 0.68, wideN.r.mul(0.5).add(drifts.g.mul(0.5))), hollow = smoothstep(0.5, 0.72, wideN.b.mul(0.5).add(drifts.b.mul(0.5)));
    meadow.assign(mix(meadow, meadow.mul(mix(vec3(1), vec3(1.24, 1.14, 0.94), straw)).mul(mix(vec3(1), vec3(0.82, 0.88, 0.82), hollow)), far));
    const hides = smoothstep(0.05, 0.75, stand).mul(mix(float(0.35), float(1), smoothstep(4, 18, away)));
    own.assign(mix(own, meadow, hides.mul(float(1).sub(under))));
    // (And between the blades near by it is seen past them: earth in their shade, the darker the thicker they stand. Under open sky without the sun light reaches it from all sides, so there less.)
    own.mulAssign(mix(float(1), mix(float(0.8), float(0.5), sunny.mul(float(1).sub(uNoSun))), smoothstep(0.08, 0.85, stand).mul(float(1).sub(smoothstep(5, 34, away))).mul(float(1).sub(under))));
    return vec4(past(own as unknown as Vec3, at as unknown as Vec3), 1);
  })();
  const land = new THREE.Mesh(plane, soil);
  land.name = "grove-ground";
  // (Last, with the hills and the sky after it: what stands on it hides most of it, and a dot that is hidden costs nothing.)
  land.renderOrder = 2;
  scene.add(land);

  const litter = await strewn;
  light(litter.environment);
  scene.add(litter.object);

  const dome = new THREE.Mesh(new THREE.SphereGeometry(1500, 48, 24), new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false }));
  dome.material.colorNode = Fn(() => {
    return vec4(clouds.color(normalize(positionLocal)), 1);
  })();
  dome.name = "grove-sky";
  dome.frustumCulled = false;
  dome.renderOrder = 4;
  scene.add(dome);

  const hills = createHills({ noise, sun: vec3(uSun), sunTint: vec3(uSunTint), shadeTint: vec3(uShade), turned: float(uTurned), air });
  scene.add(hills.object);

  const pond = createPond({ ground: (xz) => field(xz).r, sunAt, noise, sun: uSun, time: uTime, air, shallow: [0.075, 0.085, 0.045], deep: POOL.deep, murk: POOL.murk, day: uDay, glint: uGlint, x: 0, z: -4, width: 84, depth: 52 });
  scene.add(pond.mesh);

  // (Butterflies where the meadow is open and in flower, fireflies along the wood's edge and the bank.)
  const places = (from: number, to: number, step: number, wanted: (x: number, z: number, s: number) => boolean) => {
    const out: [number, number][] = [];
    for (let x = -from; x <= from; x += step) for (let z = -from; z <= from; z += step) { const px = x + 1.7 * Math.sin(z * 1.3), pz = z + 1.7 * Math.sin(x * 1.1); if (Math.hypot(px, pz) < to && wanted(px, pz, shore(px, pz))) out.push([px, pz]); }
    // (Mixed, so that the first few are not all in one corner.)
    return out.map((p, i) => ({ p, k: Math.sin(i * 127.1 + 3) * 43758.5 % 1 })).sort((a, b) => a.k - b.k).map((o) => o.p);
  };
  const nearTree = (x: number, z: number) => Math.min(...site.stand.map((t) => Math.hypot(x - t.x, z - t.z) - SHAPES[t.shape].crownRadius * t.scale));
  const life = createLife({
    shade, ground: (xz) => field(xz).r, sun, wind: WIND, time: uTime,
    meadow: places(52, 56, 5, (x, z, s) => s > 1.2 && nearTree(x, z) > 2),
    edge: places(60, 62, 4, (x, z, s) => { const d = nearTree(x, z); return s > 1 && d > -3.5 && d < 2.5; }),
  });
  scene.add(life.group);

  /**
   * Draw with simpler trees than the walker's own: one taller than `near` dots in the picture is whole, one under `card` is
   * a card. (The engine holds `impostorPx` under 0.8 of `farPx`, so that goes along.)
   */
  const plainer = (near: number, card: number, draw: () => void) => {
    const { nearPx, farPx, impostorPx, farMode } = trees.detail;
    Object.assign(trees.detail, { nearPx: near, farPx: Math.max(farPx, card * 1.25), impostorPx: card, farMode: farMode === "leaves" ? "hybrid" : farMode });
    draw();
    Object.assign(trees.detail, { nearPx, farPx, impostorPx, farMode });
  };
  const looks = new THREE.Frustum(), through = new THREE.Matrix4(), water = new THREE.Box3(new THREE.Vector3(-42, -0.1, -30), new THREE.Vector3(42, 0.1, 22));
  const pondSeen = (camera: THREE.PerspectiveCamera) => looks.setFromProjectionMatrix(through.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), THREE.WebGPUCoordinateSystem, true).intersectsBox(water);

  /** How finely all of it is drawn (levels.ts), and how high the picture is that its detail is chosen for (dots). */
  let level: Level = LEVELS.ultra, high = 900;
  let turn = 0, mirrored = false;
  const ahead = new THREE.Vector3(), lastAhead = new THREE.Vector3(), lastAt = new THREE.Vector3();

  // What stands in the sun's way, as the sun sees it. (Leaves are cut out plainly here, and nothing is left out for being behind the walker.)
  const walker = new THREE.PerspectiveCamera();
  let seconds = 0;
  function casters(eye: THREE.OrthographicCamera, whole: boolean) {
    const hidden = [dome, hills.object, land, pond.mesh, grass.object, life.group, litter.object], kept = [...hidden, trees.object, rocks.object, flora.object].map((o) => [o, o.visible] as const);
    for (const o of hidden) o.visible = false;
    rocks.object.visible &&= !whole;
    flora.object.visible &&= !whole;
    // (The whole wood as cards that face the sun: a leaf is less than a dot there.)
    trees.setShadowPass(true, whole ? null : walker.position, whole);
    if (trees.object.visible) {
      if (whole) {
        const prevMode = trees.detail.farMode;
        if (prevMode === "leaves") trees.detail.farMode = "hybrid";
        trees.update(renderer, eye, seconds, true);
        trees.detail.farMode = prevMode;
      } else plainer(level.shade.near, level.shade.card, () => trees.update(renderer, eye, seconds, true));
    }
    if (!whole) {
      flora.setShadowPass(true);
      rocks.setShadowPass(true);
      rocks.detail.frustumCull = flora.detail.frustumCull = false;
      if (rocks.object.visible) rocks.update(renderer, walker, high);
      if (flora.object.visible) flora.update(renderer, walker, seconds, high);
    }
    renderer.render(scene, eye);
    trees.setShadowPass(false);
    flora.setShadowPass(false);
    rocks.setShadowPass(false);
    rocks.detail.frustumCull = flora.detail.frustumCull = true;
    for (const [o, was] of kept) o.visible = was;
  }

  const walkerTrail: { x: number; z: number; radius: number; at: number }[] = [];
  let lastStepX = Infinity, lastStepZ = Infinity;
  const ready = Promise.all([trees.ready, rocks.ready, flora.ready]).then((r) => { shade.again(); return r.every(Boolean); });
  return {
    scene, shade, sun, noise, time: uTime, trees, grass, rocks, flora, ready, stand: site.stand, stones: site.stones,
    /** The hour's light and the haze, for anything else that is put here: toward the sun, its colour, the shade's, and a colour as it is seen from the eye through the air. */
    light: { toward: uSun, sun: uSunTint, shade: uShade }, air,
    counts: { trees: site.stand.length, rocks: rocks.count, plants: site.plants.length / 8 },
    /** Draw as `to` says from now on. */
    use(to: Level) {
      level = to;
      Object.assign(trees.detail, to.trees);
      Object.assign(flora.detail, to.flora);
      grass.look.amount = to.grass.amount;
      grass.look.leafShadows = to.grass.shadows;
      grass.transitions.reachScale = to.grass.reach;
      grass.transitions.tuftShare = to.grass.tufts;
      grass.distance.horizonLod = to.grass.horizon;
      grass.show.farStreaks = to.grass.farStreaks;
      shade.use(to.shade);
      mirrored = false;
    },
    /**
     * Before a frame is drawn. `off`: parts left out (mirror, grass, flora, rocks, trees), to see what each costs. `dots`: how
     * high the picture is that its detail is chosen for.
     */
    update(camera: THREE.PerspectiveCamera, now: number, off: ReadonlySet<string>, hour: HourLight, dots: number) {
      high = dots;
      uTime.value = seconds = now;
      dawn(hour, false);
      life.update(hour, camera);
      const { season } = hour;
      if (season.date !== trees.environment.day) { trees.environment.day = flora.environment.day = season.date; shade.again(); }
      uGrass.value.set(...season.grass); uTall.value = season.tall; uFresh.value = season.fresh; uTurned.value = season.turned;
      grass.look.blooms = season.flowers;
      Object.assign(litter.year, { fresh: season.fresh, falling: season.falling });
      const parts = { trees, rocks, flora, grass, litter };
      const show = () => { for (const [name, part] of Object.entries(parts)) part.object.visible = !off.has(name) && (part !== litter || level.litter); };
      show();
      walker.copy(camera, false);
      {
        const wx = camera.position.x, wz = camera.position.z, wy = heightAt(wx, wz);
        const stepDist = Math.hypot(wx - lastStepX, wz - lastStepZ);
        if (stepDist > 8) {
          walkerTrail.length = 0;
          lastStepX = wx; lastStepZ = wz;
        } else if (stepDist > 0.42 && camera.position.y - wy < 3.2) {
          walkerTrail.push({ x: wx, z: wz, radius: 0.32, at: seconds });
          if (walkerTrail.length > 24) walkerTrail.shift();
          lastStepX = wx; lastStepZ = wz;
        }
        const nearGround = camera.position.y - wy < 3.2;
        grass.setThings(nearGround ? [{ x: wx, y: wy + 0.35, z: wz, radius: 0.38 }] : []);
        grass.setTrail(walkerTrail);
        flora.setThings(nearGround ? [{ x: wx, y: wy + 0.35, z: wz, radius: 0.42 }] : []);
        flora.setTrail(walkerTrail);
      }
      if (!off.has("shade")) shade.update(camera, sun);
      // (Not in the frames the near shadow is drawn in, and not in every other either: the water looks things up as the eye that drew the
      // picture saw them, so a step between is not seen. A turn would bring in what it never had.)
      camera.getWorldDirection(ahead);
      const wet = !off.has("mirror") && pondSeen(camera), late = turn++ % level.mirror.every === 1 || !mirrored || ahead.dot(lastAhead) < 0.99985 || camera.position.distanceTo(lastAt) > 0.25;
      if (!wet) mirrored = false;
      else if (late) { mirrored = true; lastAhead.copy(ahead); lastAt.copy(camera.position); }
      if (wet && late) pond.reflect(renderer, camera, high * level.mirror.size, (eye) => {
        pond.mesh.visible = grass.object.visible = flora.object.visible = life.group.visible = litter.object.visible = false;
        dome.position.copy(eye.position);
        clouds.mirrored(true);
        // (Ripples and half the size: only a tree near the water needs its own twigs there.)
        plainer(level.mirror.near, level.mirror.card, () => trees.update(renderer, eye, seconds, true, high * level.mirror.size));
        rocks.update(renderer, eye, high * level.mirror.size);
        renderer.render(scene, eye);
        clouds.mirrored(false);
        pond.mesh.visible = life.group.visible = true;
        show();
      });
      dome.position.copy(camera.position);
      if (litter.object.visible) litter.update(renderer, camera, seconds);
      if (!off.has("trees")) trees.update(renderer, camera, seconds, false, high);
      if (!off.has("rocks")) rocks.update(renderer, camera, high);
      if (!off.has("flora")) flora.update(renderer, camera, seconds, high);
      if (!off.has("grass")) grass.update(renderer, camera, seconds, undefined, high);
    },
    dispose() {
      trees.dispose(); litter.dispose(); rocks.dispose(); flora.dispose(); grass.dispose(); pond.dispose(); life.dispose(); shade.dispose(); sky.dispose(); map.dispose();
      plane.dispose(); soil.dispose(); scans.dispose(); soils.dispose(); dome.geometry.dispose(); dome.material.dispose(); hills.dispose();
    },
  };
}
export type Grove = Awaited<ReturnType<typeof makeGrove>>;
