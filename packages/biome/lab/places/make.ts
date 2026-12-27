// Makes a place out of a description of it: its land, the grounds it is laid with (of the ground maker's: grounds.ts),
// the stones, plants, grass and trees on it, its water, and what stands on its skyline. The sun, the shade, the air and the
// last touch are the grove's (../grove).

import * as THREE from "three/webgpu";
import { Fn, abs, attribute, cameraPosition, dot, float, max, mix, normalize, positionLocal, positionWorld, pow, smoothstep, step, texture, uniform, vec2, vec3, vec4 } from "three/tsl";
import { type FloraScatterRule, type FloraSpecies, createFlora, scatterFlora } from "webgpu-flora";
import { NO_GRASS, type Species, createGrass, heightGrid, speciesMap } from "webgpu-grass";
import { type ScannedAsset, type ScannedPlacement, createScannedCollider, createScannedRocks, packScannedRocks, scannedCover } from "webgpu-rocks/scanned";
import { noiseTexture } from "webgpu-stage";
import { type AtmosphereOptions, type TreesOptions, createAtmosphere, createTreesAsync } from "webgpu-trees";
import { type GroundThere, type PackedGround, layGrounds } from "../../src/index.ts";
import { evenMesh } from "../grove/land.ts";
import type { Placed, Shape } from "../grove/layout.ts";
import { LEVELS, type Level } from "../grove/levels.ts";
import { createLife } from "../grove/life.ts";
import { createShade } from "../grove/shade.ts";
import { PlantSite } from "../grove/site.ts";
import type { GroveSky } from "../grove/sky.ts";
import { type PondOptions, createPond } from "../grove/water.ts";
import { type Lip, createFalls } from "./fall.ts";
import { type PlaceGrounds, groundsOf } from "./grounds.ts";
import type { HourLight, Made } from "./index.ts";
import { openPack, tellFar } from "./pack.ts";
import { type Vine, createVines } from "./vines.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;

/** What the rules may ask of a spot. All of it is worked out before anything is drawn. */
export interface Site {
  heightAt(x: number, z: number): number;
  /** Degrees. */
  slopeAt(x: number, z: number): number;
  onRock(x: number, z: number): boolean;
  /** How near a stone is: 1 against it, 0 a stride off. */
  halo(x: number, z: number): number;
  /** How much the trees' crowns cover it, 0..1, and whether a trunk stands within `r` metres. */
  coverAt(x: number, z: number): number;
  nearTrunk(x: number, z: number, r: number): boolean;
}

/** A spot on the ground, in the shader that draws it. */
export interface Spot {
  at: Vec3;
  xz: Vec2;
  /** The land's own slope there, without the ground's relief. */
  up: Vec3;
  /** Height (r), metres in from a path's edge (g), crowns' cover (b), under a plant that lets nothing else grow (a). Past the fine square: as at its edge. */
  field: Vec4;
  /** The place's own three, and how open to the sky it is beside a stone (a). */
  marks: Vec4;
  /** Slow noise (a stride or eight) and small noise (a foot or four). */
  wide: Vec4;
  small: Vec4;
  /** 0 in the fine square, 1 outside it. */
  outside: Float;
  /** The noise itself, four unlike channels that tile. */
  noise: THREE.Texture;
}

export interface GrassOf {
  species: readonly Species[];
  /** Which of them grows there (a row of `species`), or `NO_GRASS`. */
  kindAt(x: number, z: number, site: Site): number;
  /** How thick it stands there (x) and how well it does (y), 0..1: asked by the grass and by the ground under it. */
  much(field: Vec4, marks: Vec4, xz: Vec2, noise: THREE.Texture): Vec2;
}

export interface PlaceOf {
  /** Side of the square that is drawn finely (m), centred on the origin, and how far one point of its grid is from the next. */
  side: number;
  cell: number;
  /** The land out to the skyline (m from the middle). */
  far: number;
  heightAt(x: number, z: number): number;
  /** Metres in from the edge of what is trodden: positive on it. Left out: no path. */
  pathAt?(x: number, z: number): number;
  /** Three numbers of the place's own for each spot (0..1), read back in `lies`. */
  marksAt(x: number, z: number, site: Site): readonly [number, number, number];
  /** What it is laid with, and how much of each lies at a spot. */
  grounds: PlaceGrounds;
  lies(o: Spot): readonly Float[];
  /** What the ground's colour is multiplied by at a spot. */
  tone?(o: Spot, laid: GroundThere): Vec3;
  /** How wet it is at a spot (0..1): dark, and with a shine. */
  wet?(o: Spot): Float;
  /** The land throws shade of its own: for hills under a low sun. */
  landShades?: boolean;
  /** Where on the grounds a spot at some height lies; left out, straight below. They are laid from above, which draws them out down a wall: there let them run on with its height. */
  laidAt?(xz: Vec2, height: Float): Vec2;
  stones?: {
    assets: readonly ScannedAsset[];
    /** Half the side of the square they lie in (m). */
    half: number;
    lay(site: Pick<Site, "heightAt" | "coverAt" | "nearTrunk">): ScannedPlacement[];
    moss?: number; lichen?: number; litter?: number;
  };
  plants: {
    species: readonly FloraSpecies[];
    half: number;
    most: number;
    seed?: number;
    rules(site: Site): FloraScatterRule[];
    /** Those a walker goes round, by their ids: how thick they are (m). */
    posts?: Readonly<Record<string, number>>;
  };
  grass?: GrassOf;
  trees?: { pack: string; options: Pick<TreesOptions, "species" | "scans">; shapes: readonly Shape[]; stand: readonly Placed[] };
  water?: Pick<PondOptions, "shallow" | "deep" | "width" | "depth" | "x" | "z">;
  /** Where water comes down into it. */
  falls?: readonly Lip[];
  /** What hangs from the trees. */
  vines?: readonly Vine[];
  /** Butterflies, fireflies, swallows, by where they are at home. Motes are everywhere. */
  life?: { meadow: readonly (readonly [number, number])[]; edge: readonly (readonly [number, number])[]; swallows?: boolean };
  air?: Partial<AtmosphereOptions>;
  /** What stands past the drawn ground. */
  skyline?(o: SkylineOptions): Skyline;
}

export interface SkylineOptions {
  renderer: THREE.WebGPURenderer;
  noise: THREE.Texture;
  sun: Vec3; sunTint: Vec3; shadeTint: Vec3;
  /** How much of the sun the clouds let through. */
  cloud: (xz: Vec2) => Float;
  air: (colour: Vec3, at: Vec3) => Vec3;
}
export interface Skyline {
  object: THREE.Object3D;
  /** How much of the sun gets past it to a place (1 where it throws no shade). */
  light?(xz: Vec2): Float;
  /** Before each frame: whether what it shades has changed. */
  update?(sun: THREE.Vector3): boolean;
  dispose(): void;
}

/** A made ground's colour on the whole (linear). */
function meanOf({ albedo }: PackedGround): [number, number, number] {
  const sum = [0, 0, 0];
  let n = 0;
  for (let k = 0; k < albedo.length; k += 4 * 61, n++) for (let c = 0; c < 3; c++) sum[c] += (albedo[k + c] / 255) ** 2.2;
  return [sum[0] / n, sum[1] / n, sum[2] / n];
}
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** The sun on the water, beside its light on a leaf. */
const GLINT = new THREE.Vector3(2.27, 2.18, 1.96);
const RINGS = 72, ROUND = 512;

/** The land from the edge of the fine square to the skyline: rings, wider the farther out. */
function farLand(o: Pick<PlaceOf, "side" | "far" | "heightAt">): THREE.BufferGeometry {
  const at = new Float32Array((ROUND + 1) * RINGS * 3), normal = new Float32Array(at.length), index: number[] = [], edge = o.side / 2 - 1.5;
  for (let j = 0; j < RINGS; j++) {
    const out = (j / (RINGS - 1)) ** 2;
    for (let i = 0; i <= ROUND; i++) {
      const a = ((i % ROUND) / ROUND) * Math.PI * 2, dx = Math.sin(a), dz = -Math.cos(a), square = edge / Math.max(Math.abs(dx), Math.abs(dz)), r = square + (o.far - square) * out;
      const x = dx * r, z = dz * r, k = (j * (ROUND + 1) + i) * 3, e = 0.75 + (r - square) * 0.02;
      const gx = (o.heightAt(x + e, z) - o.heightAt(x - e, z)) / (2 * e), gz = (o.heightAt(x, z + e) - o.heightAt(x, z - e)) / (2 * e), l = Math.hypot(gx, 1, gz);
      at.set([x, o.heightAt(x, z) - (j ? 0 : 0.06), z], k);
      normal.set([-gx / l, 1 / l, -gz / l], k);
      const v = k / 3;
      if (j && i) index.push(v, v - 1, v - ROUND - 2, v, v - ROUND - 2, v - ROUND - 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(at, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  g.setIndex(index);
  return g;
}

/** What the CPU works out: heights, crowns, stones, plants, and what grass grows where. */
export function survey(o: PlaceOf) {
  const { side, cell } = o, X0 = -side / 2, N = side / cell + 1, shapes = o.trees?.shapes ?? [], stand = o.trees?.stand ?? [];
  const heightAt = o.heightAt, M = side + 1, crowns = new Float32Array(stand.length ? M * M : 0);
  for (const t of stand) {
    if (Math.abs(t.x) > side / 2 + 12 || Math.abs(t.z) > side / 2 + 12) continue;
    const r = shapes[t.shape].crownRadius * t.scale, reach = r * 1.1;
    for (let j = Math.max(0, Math.floor(t.z - reach - X0)); j <= Math.min(M - 1, t.z + reach - X0); j++) for (let i = Math.max(0, Math.floor(t.x - reach - X0)); i <= Math.min(M - 1, t.x + reach - X0); i++)
      crowns[j * M + i] = Math.max(crowns[j * M + i], clamp01((1.1 - Math.hypot(X0 + i - t.x, X0 + j - t.z) / r) / 0.5));
  }
  const coverAt = (x: number, z: number) => (stand.length ? crowns[Math.min(M - 1, Math.max(0, Math.round(z - X0))) * M + Math.min(M - 1, Math.max(0, Math.round(x - X0)))] : 0);
  const inside = stand.filter((t) => Math.abs(t.x) < side / 2 && Math.abs(t.z) < side / 2);
  // (The trees by the square of 8 m they stand in: there are hundreds, and every plant asks.)
  const squares = new Map<number, Placed[]>(), square = (v: number) => Math.floor((v - X0) / 8), thickest = inside.reduce((r, t) => Math.max(r, shapes[t.shape].trunkRadius * t.scale), 0);
  for (const t of inside) { const k = square(t.z) * 4096 + square(t.x), there = squares.get(k); if (there) there.push(t); else squares.set(k, [t]); }
  const nearTrunk = (x: number, z: number, r: number) => {
    const q = r + thickest, west = square(x - q), east = square(x + q), south = square(z + q);
    for (let j = square(z - q); j <= south; j++) for (let i = west; i <= east; i++) if (squares.get(j * 4096 + i)?.some((t) => Math.abs(x - t.x) < r + 1.5 && Math.hypot(x - t.x, z - t.z) < r + shapes[t.shape].trunkRadius * t.scale)) return true;
    return false;
  };
  const slopeAt = (x: number, z: number) => THREE.MathUtils.radToDeg(Math.atan(Math.hypot(heightAt(x + 0.4, z) - heightAt(x - 0.4, z), heightAt(x, z + 0.4) - heightAt(x, z - 0.4)) / 0.8));

  const laid = o.stones ? packScannedRocks(o.stones.lay({ heightAt, coverAt, nearTrunk }), o.stones.assets, heightAt) : new Float32Array(0);
  const half = o.stones?.half ?? 0, area = { x0: -half, z0: -half, width: 2 * half, depth: 2 * half };
  const stones = o.stones ? { instances: laid, cover: scannedCover(laid, o.stones.assets, { ...area, cell: 0.5 }, 1.1, heightAt), collider: createScannedCollider(laid, o.stones.assets) } : null;
  const onCover = (x: number, z: number) => (stones && Math.abs(x) < half && Math.abs(z) < half ? Math.min(stones.cover.nz - 1, Math.floor((z + half) / 0.5)) * stones.cover.nx + Math.min(stones.cover.nx - 1, Math.floor((x + half) / 0.5)) : -1);
  const onRock = (x: number, z: number) => { const k = onCover(x, z); return k >= 0 && stones!.cover.under[k] === 1; };
  const halo = (x: number, z: number) => { const k = onCover(x, z); return k >= 0 ? stones!.cover.halo[k] : 0; };
  const site: Site = { heightAt, slopeAt, onRock, halo, coverAt, nearTrunk };

  const p = o.plants;
  const plants = scatterFlora({
    x0: -p.half, z0: -p.half, width: 2 * p.half, depth: 2 * p.half, maxInstances: p.most, seed: p.seed ?? 9, species: p.species, rules: p.rules(site),
    sampleAt: (x, z) => { const c = coverAt(x, z), shelter = Math.max(c, halo(x, z)); return new PlantSite(x, z, heightAt(x, z), { moisture: 0.4 + 0.3 * c, soilPh: 6, fertility: 0.5, exposure: 1 - shelter, shelter, litter: c, coniferShare: 0, mycorrhiza: 0.5 * c }, slopeAt); },
  });
  const under = (x: number, z: number) => Math.abs(x) < p.half && Math.abs(z) < p.half && plants.turfSuppressGrid[Math.min(plants.gridNz - 1, Math.floor((z + p.half) / plants.gridCell)) * plants.gridNx + Math.min(plants.gridNx - 1, Math.floor((x + p.half) / plants.gridCell))] === 1;
  const posts = inside.map((t) => ({ x: t.x, z: t.z, r: shapes[t.shape].trunkRadius * t.scale + 0.35 }));
  for (let k = 0; k < plants.count; k++) {
    const row = plants.instances.subarray(k * 8, k * 8 + 8), thick = p.posts?.[p.species[row[3]].id];
    if (thick) posts.push({ x: row[0], z: row[2], r: (thick * row[4]) / p.species[row[3]].height + 0.3 });
  }

  const heights = new Float32Array(N * N), ids = new Uint8Array(N * N), field = new Uint16Array(N * N * 4), marks = new Uint16Array(N * N * 4), h = THREE.DataUtils.toHalfFloat;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = X0 + i * cell, z = X0 + j * cell, k = j * N + i, y = heightAt(x, z);
    heights[k] = y;
    field.set([h(y), h(Math.max(-60, o.pathAt?.(x, z) ?? -60)), h(coverAt(x, z)), h(under(x, z) ? 1 : 0)], k * 4);
    const [a, b, c] = o.marksAt(x, z, site);
    marks.set([h(a), h(b), h(c), h(1 - 0.6 * halo(x, z) ** 2)], k * 4);
    ids[k] = onRock(x, z) ? NO_GRASS : (o.grass?.kindAt(x, z, site) ?? NO_GRASS);
  }
  return { N, X0, stand, stones, plants: plants.instances.subarray(0, plants.count * 8), posts, heights, ids, field, marks };
}

export async function makePlace(o: PlaceOf, renderer: THREE.WebGPURenderer, clouds: GroveSky, wind: THREE.Vector3, first: HourLight, telling: (what: string, far?: string) => void): Promise<Made> {
  // (The grounds come, or are made in workers, while the rest is laid out.)
  const made = groundsOf(o.grounds);
  let waiting = false;
  const packed = o.trees ? openPack(o.trees.pack, undefined, (come, all) => { if (waiting) tellFar(telling)(come, all); }) : null;
  made.catch(() => {});
  packed?.catch(() => {});

  telling("Laying out the land");
  await new Promise((r) => setTimeout(r));
  const { N, X0, ...site } = survey(o), { side, cell } = o;
  const scene = new THREE.Scene(), sun = new THREE.Vector3(), uSun = uniform(sun), uTime = uniform(0);
  const uGrass = uniform(new THREE.Vector3(1, 1, 1)), uTall = uniform(1), uShade = uniform(new THREE.Vector3()), uSunTint = uniform(new THREE.Vector3()), uDay = uniform(new THREE.Vector3(1, 1, 1)), uGlint = uniform(new THREE.Vector3());
  const noise = noiseTexture();
  noise.anisotropy = 8;
  const sky = createAtmosphere({ turbidity: 2.6, hazeDensity: 0.95, hazeScaleHeight: 60, ...o.air }), air = (colour: Vec3, at: Vec3): Vec3 => sky.air(colour, at);
  const lit: { sun: THREE.Vector3; sunTint: THREE.Vector3; shadeTint: THREE.Vector3 }[] = [], airFor = new THREE.Vector3(), done: (() => void)[] = [];
  const dawn = (hour: HourLight, now = true) => {
    sun.set(...hour.toward);
    sun.setY(Math.max(0.02, sun.y)).normalize();
    for (const env of lit) { env.sun.copy(sun); env.sunTint.set(...hour.sun); env.shadeTint.set(...hour.shade); }
    uShade.value.set(...hour.shade);
    uSunTint.value.set(...hour.sun);
    uDay.value.set(hour.shade[0] / 0.47, hour.shade[1] / 0.54, hour.shade[2] / 0.64);
    uGlint.value.set(...hour.sun).multiply(GLINT);
    if (now || airFor.dot(sun) < Math.cos(0.009)) sky.update(airFor.copy(sun));
  };
  const light = (env: { sun: THREE.Vector3; sunTint: THREE.Vector3; shadeTint: THREE.Vector3; wind?: THREE.Vector3 }) => { lit.push(env); env.wind?.copy(wind); dawn(first, false); };
  dawn(first);

  const grid = (data: Uint16Array) => {
    const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    done.push(() => t.dispose());
    return (xz: Vec2) => texture(t, xz.sub(X0).div(cell).add(0.5).div(N)).level(float(0)) as unknown as Vec4;
  };
  const field = grid(site.field), marks = grid(site.marks);
  const slope = (xz: Vec2): Vec3 => normalize(vec3(field(xz.sub(vec2(cell, 0))).r.sub(field(xz.add(vec2(cell, 0))).r), 2 * cell, field(xz.sub(vec2(0, cell))).r.sub(field(xz.add(vec2(0, cell))).r))) as unknown as Vec3;

  const veil = (xz: Vec2): Float => mix(float(0.42), float(1), clouds.transmission(xz)) as unknown as Float;
  const skyline = o.skyline?.({ renderer, noise, sun: vec3(uSun), sunTint: vec3(uSunTint), shadeTint: vec3(uShade), cloud: veil, air }) ?? null;
  /** What comes past the clouds and what stands at the skyline. */
  const cloud = (xz: Vec2): Float => (skyline?.light ? veil(xz).mul(skyline.light(xz)) : veil(xz)) as unknown as Float;
  const shade = createShade(renderer, { ground: (xz) => field(xz).r, cloud, side, casters: (eye, whole) => casters(eye, whole) });
  const sunAt = (xz: Vec2): Float => shade.onGround(xz);
  /** 0 in the fine square, 1 outside it, where there is no shade but the clouds'. */
  const outsideAt = (xz: Vec2): Float => smoothstep(side / 2 - 9, side / 2 - 3, max(abs(xz.x), abs(xz.y)));

  // ---- Trees ----
  let trees: Awaited<ReturnType<typeof createTreesAsync>> | null = null;
  if (o.trees && packed) {
    waiting = true;
    const cooked = await packed;
    waiting = false;
    telling("Raising the trees");
    const keys = cooked.variants.map((v) => v.key), { shapes, options, stand } = o.trees;
    // (Some may stand past the fine square, where only the clouds and the skyline shade them.)
    const strays = stand.some((t) => Math.max(Math.abs(t.x), Math.abs(t.z)) > side / 2 - 9);
    trees = await createTreesAsync({
      ...options, look: "real", growthModel: "cambium", cooked, shapes: "pack", sparseTwigs: true, midBark: true, temporal: true,
      trees: stand.map((t) => { const s = shapes[t.shape]; return { x: t.x, y: t.y, z: t.z, yaw: t.yaw, species: s.species, shape: keys[t.shape], height: s.height * t.scale, crownRadius: s.crownRadius * t.scale, crownBase: s.crownBase * t.scale, trunkRadius: s.trunkRadius * t.scale }; }),
      world: { sun: (xz) => shade.cloudAt(xz), sun3d: strays ? (at) => { const xz = vec2(at.x, at.z) as unknown as Vec2; return mix(shade.onLeaf(at), cloud(xz), outsideAt(xz)) as unknown as Float; } : (at) => shade.onLeaf(at), woodSun: (at, normal) => shade.onThing(at, normal, 8), air },
    });
    trees.detail.twigTrim = "all";
    light(trees.environment);
    trees.environment.day = first.season.date;
    scene.add(trees.object);
  }

  // ---- Grass ----
  const much = (xz: Vec2): Vec2 => o.grass!.much(field(xz), marks(xz), xz, noise);
  let grass: ReturnType<typeof createGrass> | null = null;
  if (o.grass) {
    telling("Sowing the grass");
    await new Promise((r) => setTimeout(r));
    const at = { nx: N, nz: N, x0: X0, z0: X0, cell }, kinds = speciesMap({ ids: site.ids, ...at });
    grass = createGrass({
      height: heightGrid({ heights: site.heights, ...at }), species: [...o.grass.species], noise, world: { sun: sunAt, air, tint: () => vec3(uGrass) }, livingFields: { canopy: true },
      map: { ...kinds, sample: (xz) => { const g = much(xz), kind = kinds.sample(xz); return { ...kind, density: g.x.mul(step(kind.species, float(NO_GRASS - 0.5))), vigor: g.y.mul(uTall) }; }, dispose: () => kinds.dispose() },
    });
    light(grass.environment);
    scene.add(grass.object);
  }

  const spotAt = (xz: Vec2, at: Vec3, up: Vec3, outside: Float): Spot => ({
    at, xz, up, outside, noise, field: field(xz).toVar(), marks: marks(xz).toVar(),
    wide: texture(noise, xz.div(8.3).add(0.71)).level(float(0)).toVar() as unknown as Vec4, small: texture(noise, xz.div(1.3).add(0.27)).level(float(0)).toVar() as unknown as Vec4,
  });
  /** The grounds' colours on the whole, for the foot of a stone: known once they are made. */
  const means = o.grounds.of.map(() => uniform(new THREE.Vector3(0.2, 0.15, 0.1)));
  const soilAt = (xz: Vec2, leaves: Vec3): Vec3 => {
    const spot = spotAt(xz, vec3(xz.x, 0, xz.y) as unknown as Vec3, vec3(0, 1, 0) as unknown as Vec3, float(0) as unknown as Float), shares = o.lies(spot).map((v) => max(v, 0).toVar());
    const all = shares.reduce<Float>((a, b) => a.add(b) as unknown as Float, float(1e-4) as unknown as Float), mean = shares.reduce<Vec3>((a, s, i) => a.add(vec3(means[i]).mul(s)) as unknown as Vec3, vec3(0) as unknown as Vec3).div(all);
    const grain = texture(noise, xz.div(0.37));
    return mean.mul(grain.b.mul(0.5).add(grain.g.mul(0.5)).add(0.5)).mul(mix(float(1), dot(leaves, vec3(3)).clamp(0.5, 1.5), 0.3)) as unknown as Vec3;
  };

  // ---- Stones and plants ----
  let rocks: ReturnType<typeof createScannedRocks> | null = null;
  if (o.stones && site.stones) {
    const s = o.stones;
    rocks = createScannedRocks({
      instances: site.stones.instances, assets: s.assets,
      world: { ground: (xz) => field(xz).r, air, sun: (xz) => shade.past(xz), sun3d: (at, normal) => shade.onThing(at, normal, 10), soil: soilAt, litter: () => float(s.litter ?? 0) },
    });
    light(rocks.environment);
    Object.assign(rocks.environment, { moss: s.moss ?? 0, lichen: s.lichen ?? 0.3, litter: s.litter ?? 0, waterLevel: o.water ? 0 : -1000 });
    scene.add(rocks.object);
  }
  telling("Setting the plants");
  await new Promise((r) => setTimeout(r));
  const flora = createFlora({
    photographed: true,
    instances: site.plants, species: o.plants.species, temporal: true,
    world: { height: (xz) => ({ height: field(xz).r, normal: slope(xz) }), sun: (xz) => shade.past(xz), sun3d: (at, normal) => shade.onThing(at, normal, 8, true), air },
  });
  light(flora.environment);
  flora.environment.day = first.season.date;
  scene.add(flora.object);

  // ---- The ground ----
  telling("Making the ground");
  const { grounds, cooked } = await made, scans = layGrounds(grounds);
  grounds.forEach((g, i) => means[i].value.set(...meanOf(g)));
  const { corners, triangles } = evenMesh(site.heights, N, (i, j) => (o.water && Math.abs(site.heights[j * N + i]) < 0.2 ? 0.004 : 0.008));
  const plane = new THREE.BufferGeometry().setIndex(new THREE.BufferAttribute(triangles, 1));
  plane.setAttribute("position", new THREE.BufferAttribute(Float32Array.from({ length: corners.length * 3 }, (_, q) => { const k = corners[Math.floor(q / 3)]; return q % 3 === 0 ? X0 + (k % N) * cell : q % 3 === 1 ? site.heights[k] : X0 + Math.floor(k / N) * cell; }), 3));
  plane.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(corners.length * 3).map((_, q) => (q % 3 === 1 ? 1 : 0)), 3));
  plane.computeBoundingSphere();
  const soil = new THREE.MeshBasicNodeMaterial({ fog: false });
  soil.colorNode = Fn(() => {
    const at = positionWorld, xz = vec2(at.x, at.z).toVar(), away = cameraPosition.distance(at).toVar(), outside = outsideAt(xz as unknown as Vec2).toVar();
    const up = normalize(mix(slope(xz), attribute("normal", "vec3") as unknown as Vec3, outside)).toVar();
    const spot = spotAt(xz as unknown as Vec2, at as unknown as Vec3, up as unknown as Vec3, outside as unknown as Float);
    const laid = scans.lay({ xz: o.laidAt ? o.laidAt(xz as unknown as Vec2, at.y as unknown as Float) : xz, share: o.lies(spot), noise }), lean = laid.normal;
    const n = normalize(vec3(up.x.add(lean.x), up.y.mul(max(lean.y, 0.2)), up.z.add(lean.z))).toVar();
    const wet = (o.wet ? o.wet(spot) : float(0)).toVar();
    const slow = texture(noise, vec2(xz.x.mul(0.81).add(xz.y.mul(0.59)), xz.y.mul(0.81).sub(xz.x.mul(0.59))).div(41)).level(float(0)), tone = slow.r.sub(0.5).mul(0.4).add(1);
    const colour = laid.color.mul(o.tone ? o.tone(spot, laid) : vec3(1)).mul(tone).mul(mix(float(1), float(0.5), wet)).toVar();
    const sunny = mix(sunAt(xz), cloud(xz), outside).toVar();
    const bright = vec3(uSunTint).mul(max(dot(n, uSun), 0)), open = vec3(uShade).mul(n.y.mul(0.35).add(0.65)).mul(laid.open.mul(0.75).add(0.25)).mul(spot.marks.a);
    const look = normalize(cameraPosition.sub(at)), half = normalize(look.add(uSun)), rough = mix(laid.roughness, float(0.3), wet);
    const tight = float(2).div(pow(rough, 4)).sub(1.9), shine = pow(max(dot(n, half), 0), tight).mul(tight.add(2)).mul(0.125).mul(mix(float(0.02), float(0.05), wet));
    const own = colour.mul(bright.mul(sunny).mul(laid.open.mul(0.4).add(0.6)).add(open)).add(vec3(uSunTint).mul(shine).mul(sunny).mul(max(dot(n, uSun), 0))).toVar();
    if (grass) {
      // (Where grass stands the eye sees blades and not what they grow from: more of them the farther off.)
      const stand = much(xz).x, meadow = grass.groundColor(xz).mul(mix(vec3(uShade), grass.light(up), sunny));
      own.assign(mix(own, meadow, smoothstep(0.05, 0.75, stand).mul(mix(float(0.3), float(1), smoothstep(5, 34, away))).mul(float(1).sub(outside))));
    }
    return vec4(air(own, at), 1);
  })();
  const land = new THREE.Mesh(plane, soil), beyond = new THREE.Mesh(farLand(o), soil);
  land.name = "place-ground";
  beyond.name = "place-land";
  beyond.frustumCulled = false;
  land.renderOrder = beyond.renderOrder = 2;
  scene.add(land, beyond);

  const dome = new THREE.Mesh(new THREE.SphereGeometry(1500, 48, 24), new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false }));
  dome.material.colorNode = vec4(clouds.color(normalize(positionLocal)), 1);
  dome.name = "place-sky";
  dome.frustumCulled = false;
  dome.renderOrder = 4;
  scene.add(dome);

  if (skyline) scene.add(skyline.object);
  const pond = o.water ? createPond({ ground: (xz) => field(xz).r, sunAt: (xz) => mix(sunAt(xz), cloud(xz), outsideAt(xz)) as unknown as Float, noise, sun: uSun, time: uTime, air, day: uDay, glint: uGlint, solid: true, ...o.water }) : null;
  if (pond) scene.add(pond.mesh);
  const falls = o.falls?.length ? createFalls({ shade, noise, time: uTime, sun: vec3(uSun), sunTint: vec3(uSunTint), shadeTint: vec3(uShade), air, lips: o.falls }) : null;
  if (falls) scene.add(falls.object, falls.flat);
  const vines = o.vines?.length ? createVines({ shade, noise, time: uTime, sun: vec3(uSun), sunTint: vec3(uSunTint), shadeTint: vec3(uShade), air, vines: o.vines }) : null;
  if (vines) scene.add(vines.object);
  const life = createLife({ shade, ground: (xz) => field(xz).r, sun, wind, time: uTime, meadow: o.life?.meadow ?? [], edge: o.life?.edge ?? [], swallows: o.life?.swallows ?? Boolean(o.water) });
  scene.add(life.group);

  // ---- Frame by frame ----
  const plainer = (near: number, card: number, draw: () => void) => {
    if (!trees) return;
    const { nearPx, farPx, impostorPx } = trees.detail;
    Object.assign(trees.detail, { nearPx: near, farPx: Math.max(farPx, card * 1.25), impostorPx: card });
    draw();
    Object.assign(trees.detail, { nearPx, farPx, impostorPx });
  };
  const looks = new THREE.Frustum(), through = new THREE.Matrix4();
  const pool = o.water ? new THREE.Box3(new THREE.Vector3(o.water.x - o.water.width / 2, -0.1, o.water.z - o.water.depth / 2), new THREE.Vector3(o.water.x + o.water.width / 2, 0.1, o.water.z + o.water.depth / 2)) : null;
  const poolSeen = (camera: THREE.PerspectiveCamera) => pool !== null && looks.setFromProjectionMatrix(through.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), THREE.WebGPUCoordinateSystem, true).intersectsBox(pool);

  let level: Level = LEVELS.ultra, high = 900, turn = 0, mirrored = false, seconds = 0;
  const ahead = new THREE.Vector3(), lastAhead = new THREE.Vector3(), lastAt = new THREE.Vector3(), walker = new THREE.PerspectiveCamera(), shadedFrom = new THREE.Vector3(1e6, 0, 0);
  const unseen = [dome, skyline?.object, pond?.mesh, falls?.object, falls?.flat, vines?.object, grass?.object, life.group].filter((x) => x !== undefined && x !== null) as THREE.Object3D[], solid = [trees?.object, rocks?.object, flora.object, land, beyond].filter((x) => x !== undefined && x !== null) as THREE.Object3D[];
  function casters(eye: THREE.OrthographicCamera, whole: boolean) {
    const kept = [...unseen, ...solid].map((x) => [x, x.visible] as const);
    for (const x of unseen) x.visible = false;
    beyond.visible = false;
    // (The land is let down a little, or it would shade itself where the sun is low.)
    land.visible = whole && o.landShades === true;
    land.position.y = -0.75;
    if (trees) {
      trees.setShadowPass(true, whole ? null : walker.position, whole);
      if (trees.object.visible) { if (whole) trees.update(renderer, eye, seconds, true); else plainer(level.shade.near, level.shade.card, () => trees!.update(renderer, eye, seconds, true)); }
    }
    // (Over the whole place only what is tall: a stone or a shrub far off shades less than a dot of that picture.)
    const fine = { ...flora.detail };
    flora.setShadowPass(true);
    Object.assign(flora.detail, { frustumCull: false }, whole ? { lodDistance: 6, minScreenPx: 3 } : {});
    if (flora.object.visible) flora.update(renderer, walker, seconds, high);
    if (rocks) { rocks.setShadowPass(true); rocks.detail.frustumCull = false; if (rocks.object.visible) rocks.update(renderer, walker, high); }
    renderer.render(scene, eye);
    trees?.setShadowPass(false);
    flora.setShadowPass(false);
    Object.assign(flora.detail, fine);
    if (rocks) { rocks.setShadowPass(false); rocks.detail.frustumCull = true; }
    land.position.y = 0;
    if (whole) shadedFrom.copy(walker.position);
    for (const [x, was] of kept) x.visible = was;
  }

  const ready = Promise.all([trees?.ready ?? true, rocks?.ready ?? true, flora.ready]).then((r) => { shade.again(); return r.every(Boolean); });
  return {
    scene, shade, sun, noise, time: uTime, ready, posts: site.posts, stones: site.stones?.collider ?? null,
    counts: { trees: site.stand.length, rocks: rocks?.count ?? 0, plants: site.plants.length / 8, cookedGrounds: cooked ? grounds.length : 0 },
    use(to) {
      level = to;
      if (trees) Object.assign(trees.detail, to.trees);
      Object.assign(flora.detail, to.flora);
      if (grass) {
        grass.look.amount = to.grass.amount;
        grass.look.leafShadows = to.grass.shadows;
        grass.transitions.reachScale = to.grass.reach;
        grass.transitions.tuftShare = to.grass.tufts;
        grass.distance.horizonLod = to.grass.horizon;
      }
      shade.use(to.shade);
      mirrored = false;
    },
    update(camera, now, off, hour, dots) {
      high = dots;
      uTime.value = seconds = now;
      dawn(hour, false);
      life.update(hour, camera);
      const { date } = hour.season;
      uGrass.value.set(...hour.season.grass);
      uTall.value = hour.season.tall;
      if (date !== flora.environment.day) { flora.environment.day = date; if (trees) trees.environment.day = date; shade.again(); }
      const parts = { trees, rocks, flora, grass };
      const show = () => { for (const [name, part] of Object.entries(parts)) if (part) part.object.visible = !off.has(name); };
      show();
      walker.copy(camera, false);
      // (What stood too far off to be in the whole place's shade when it was drawn is there once the walker has come nearer.)
      if (shadedFrom.distanceTo(camera.position) > 24) shade.again();
      if (skyline?.update?.(sun)) shade.again();
      if (!off.has("shade")) shade.update(camera, sun);
      camera.getWorldDirection(ahead);
      const seen = pond !== null && !off.has("mirror") && poolSeen(camera), late = turn++ % level.mirror.every === 1 || !mirrored || ahead.dot(lastAhead) < 0.99985 || camera.position.distanceTo(lastAt) > 0.25;
      if (!seen) mirrored = false;
      else if (late) { mirrored = true; lastAhead.copy(ahead); lastAt.copy(camera.position); }
      if (pond && seen && late) pond.reflect(renderer, camera, high * level.mirror.size, (eye) => {
        pond.mesh.visible = flora.object.visible = life.group.visible = false;
        if (grass) grass.object.visible = false;
        if (falls) falls.flat.visible = false;
        dome.position.copy(eye.position);
        clouds.mirrored(true);
        plainer(level.mirror.near, level.mirror.card, () => trees!.update(renderer, eye, seconds, true, high * level.mirror.size));
        rocks?.update(renderer, eye, high * level.mirror.size);
        renderer.render(scene, eye);
        clouds.mirrored(false);
        pond.mesh.visible = life.group.visible = true;
        if (falls) falls.flat.visible = true;
        show();
      });
      dome.position.copy(camera.position);
      if (trees && !off.has("trees")) trees.update(renderer, camera, seconds, false, high);
      if (!off.has("rocks")) rocks?.update(renderer, camera, high);
      if (!off.has("flora")) flora.update(renderer, camera, seconds, high);
      if (!off.has("grass")) grass?.update(renderer, camera, seconds, undefined, high);
    },
    dispose() {
      trees?.dispose(); rocks?.dispose(); flora.dispose(); grass?.dispose(); pond?.dispose(); falls?.dispose(); vines?.dispose(); life.dispose(); shade.dispose(); sky.dispose(); skyline?.dispose();
      plane.dispose(); beyond.geometry.dispose(); soil.dispose(); scans.dispose(); dome.geometry.dispose(); dome.material.dispose();
      for (const d of done) d();
    },
  };
}
