// Makes a place out of a description of it: its land, the grounds it is laid with (of the ground maker's: grounds.ts),
// the stones, plants, grass and trees on it, its water, and what stands on its skyline. The sun, the shade, the air and the
// last touch are the grove's (../grove).

import * as THREE from "three/webgpu";
import { Fn, If, abs, attribute, cameraPosition, clamp, dot, float, max, mix, normalize, positionLocal, positionWorld, pow, select, smoothstep, step, texture, uniform, vec2, vec3, vec4 } from "three/tsl";
import { type FloraScatterRule, type FloraSpecies, createFlora, scatterFlora } from "webgpu-flora";
import { NO_GRASS, type Species, createGrass, heightGrid, speciesMap } from "webgpu-grass";
import { type ScannedAsset, type ScannedCollider, type ScannedPlacement, createScannedCollider, createScannedRocks, packScannedRocks, scannedCover } from "webgpu-rocks/scanned";
import { noiseTexture } from "webgpu-stage";
import { type AtmosphereOptions, type CookedTreesPack, type Stand, type TreeInstance, type TreeSpecies, type TreesOptions, createAtmosphere, createTreesAsync, evalSkyScattering, standsOf } from "webgpu-trees";
import { type GroundLitterOptions, type GroundThere, type LitterLies, createGroundLitter, layGrounds } from "../../src/index.ts";
import { evenMesh } from "../grove/land.ts";
import type { Placed, Shape } from "../grove/layout.ts";
import { LEVELS, type Level } from "../grove/levels.ts";
import { createLife } from "../grove/life.ts";
import { createShade } from "../grove/shade.ts";
import { PlantSite } from "../grove/site.ts";
import { type PondOptions, createPond, createWading } from "../grove/water.ts";
import { createAfar, layAfar } from "./afar.ts";
import { farther } from "./beyond.ts";
import { createCrowns } from "./crowns.ts";
import { type FaceOf, loadFace } from "./face.ts";
import { type Lip, createFalls } from "./fall.ts";
import type { Season } from "../grove/hours.ts";
import { type PlaceGrounds, groundsOf } from "./grounds.ts";
import type { HourLight, Made, PlaceSky } from "./index.ts";
import { openPack } from "./pack.ts";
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
  /** What of its kinds changes with the year: all of them again as they are on a day (heather comes into flower and goes over). Left out: only the grass's own colour does. */
  through?(season: Season): readonly Species[];
  /** How thick it stands there (x), how well it does (y), and which of a stand's grasses has the place (z, for `among`), 0..1 each: asked by the grass and by the ground under it. */
  much(field: Vec4, marks: Vec4, xz: Vec2, noise: THREE.Texture): Vec3;
  /** No meadow is one grass: the row that grows in a stand of `kind` where `much` says `which`. (One stand to its edge: only its plants differ.) */
  among?(kind: Float, which: Float): Float;
  /** It is a meadow, looked at from far off too: its tussocks, its patches and its flowers go on where no blade is drawn (afar.ts). */
  afar?: true;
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
  /** A day of the year has come: for what of the place's own changes with it. Before the first picture, and whenever the day is another. */
  year?(season: Season): void;
  /** The land throws shade of its own: for hills under a low sun. */
  landShades?: boolean;
  /** Where on the grounds a spot at some height lies; left out, straight below. They are laid from above, which draws them out down a wall: there let them run on with its height. */
  laidAt?(xz: Vec2, height: Float): Vec2;
  /** Bare rock where it is steep, with what lies on it by `lies` in the hollows of it (`mossy`, 0..1 at a spot). */
  face?: FaceOf;
  stones?: {
    assets: readonly ScannedAsset[];
    /** Half the side of the square they lie in (m). */
    half: number;
    lay(site: Pick<Site, "heightAt" | "coverAt" | "nearTrunk">): ScannedPlacement[];
    /** The rows they are drawn from in the end, where that is not simply `lay`'s: as many, in the same places, but another model or turned. What grows round them goes by `lay`. */
    drawn?(laid: readonly ScannedPlacement[], rows: Float32Array, site: Pick<Site, "heightAt">): Float32Array;
    moss?: number; lichen?: number; litter?: number;
  };
  /** What lies loose near the eye, as things: pebbles, twigs, cones. `lies` is asked in a compute shader. */
  litter?: Pick<GroundLitterOptions, "kinds" | "rock" | "reach"> & { lies(o: Spot): LitterLies };
  plants: {
    species: readonly FloraSpecies[];
    half: number;
    most: number;
    seed?: number;
    /** `everywhere`: as if every kind were drawn however far off it stands, for what is seen of them from there. */
    rules(site: Site, everywhere?: boolean): FloraScatterRule[];
    /** Those a walker goes round, by their ids: how thick they are (m). */
    posts?: Readonly<Record<string, number>>;
  };
  grass?: GrassOf;
  trees?: { pack: string; options: Pick<TreesOptions, "species" | "scans">; shapes: readonly Shape[]; stand: readonly Placed[]; /** What each one's leaves are times their species' colour (linear) on a day of the year, for a wood that does not turn all at once. */ tintOf?(t: Placed, date: number): readonly [number, number, number]; /** They turn with the year, each in its own time: asked again as it moves on. */ turns?: true; /** And what all of a tree is times itself: for the kinds whose leaves are photographs, which take next to nothing of a tint. */ castOf?(t: Placed): readonly [number, number, number]; /** How small a tree is in the picture before it is drawn as a far one, beside what the level says (1). */ finer?: number };
  water?: Pick<PondOptions, "shallow" | "deep" | "murk" | "width" | "depth" | "x" | "z">;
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

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** The sun on the water, beside its light on a leaf. */
const GLINT = new THREE.Vector3(2.27, 2.18, 1.96);
const RINGS = 72, ROUND = 512;

/** A mesh in plain numbers. */
export interface Sheet { at: Float32Array; normal: Float32Array; index: Uint32Array }
const geometryOf = ({ at, normal, index }: Sheet): THREE.BufferGeometry => new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(at, 3)).setAttribute("normal", new THREE.BufferAttribute(normal, 3)).setIndex(new THREE.BufferAttribute(index, 1));

/** The land from the edge of the fine square to the skyline: rings, wider the farther out. */
function farLand(o: Pick<PlaceOf, "side" | "far" | "heightAt">): Sheet {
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
  return { at, normal, index: Uint32Array.from(index) };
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

  const placed = o.stones?.lay({ heightAt, coverAt, nearTrunk }) ?? [], laid = o.stones ? packScannedRocks(placed, o.stones.assets, heightAt) : new Float32Array(0);
  const drawn = o.stones?.drawn?.(placed, laid, { heightAt }) ?? laid;
  const half = o.stones?.half ?? 0, area = { x0: -half, z0: -half, width: 2 * half, depth: 2 * half };
  const stones = o.stones ? { instances: laid, drawn, cover: scannedCover(laid, o.stones.assets, { ...area, cell: 0.5 }, 1.1, heightAt), collider: createScannedCollider(drawn, o.stones.assets) } : null;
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
  /** The land's height as it is drawn, between the corners of its cells: much sooner asked than how it came to be. */
  const drawnAt = (x: number, z: number) => {
    const u = Math.min(N - 1.001, Math.max(0, (x - X0) / cell)), v = Math.min(N - 1.001, Math.max(0, (z - X0) / cell)), i = Math.floor(u), j = Math.floor(v), k = j * N + i, f = u - i;
    return (heights[k] * (1 - f) + heights[k + 1] * f) * (1 - v + j) + (heights[k + N] * (1 - f) + heights[k + N + 1] * f) * (v - j);
  };
  const afar = o.grass?.afar ? layAfar(o, { ...site, heightAt: drawnAt }, (x, z) => ids[Math.round((z - X0) / cell) * N + Math.round((x - X0) / cell)]) : undefined;
  return { N, X0, stand, stones, plants: plants.instances.subarray(0, plants.count * 8), posts, heights, ids, field, marks, afar };
}

/** All that has to be worked out of a description before it can be drawn, as plain numbers: nothing in it is the graphics card's, so that a worker can do it (made/survey-worker.ts). */
export interface Laid extends Omit<ReturnType<typeof survey>, "stones"> {
  /** `collider`: made anew from the stones where it is missing (it does not go from a worker to the page). */
  stones: { instances: Float32Array; /** As they are drawn, and as one walks into them (`PlaceOf.stones.drawn`). */ drawn: Float32Array; collider?: ScannedCollider } | null;
  /** The ground's own mesh, and the land from its edge to the skyline. */
  ground: Sheet; beyond: Sheet;
  /** How each tree stands among the others, where that is worked out too (only for `Made.become`: a stand made at once works it out itself). */
  among?: Stand[];
}
export function layOut(o: PlaceOf): Laid {
  const { stones, ...site } = survey(o), { N, X0, heights } = site, { cell } = o;
  const { corners, triangles } = evenMesh(heights, N, (i, j) => (o.water && Math.abs(heights[j * N + i]) < 0.2 ? 0.004 : 0.008)), at = new Float32Array(corners.length * 3), normal = new Float32Array(corners.length * 3);
  corners.forEach((k, q) => { at.set([X0 + (k % N) * cell, heights[k], X0 + Math.floor(k / N) * cell], q * 3); normal[q * 3 + 1] = 1; });
  return { ...site, stones: stones && { instances: stones.instances, drawn: stones.drawn, collider: stones.collider }, ground: { at, normal, index: triangles }, beyond: farLand(o) };
}
/** A tree as the tree library takes it. `keys`: the names of the shapes in the pack, in their order. */
const treeOf = (t: Placed, shapes: readonly Shape[], keys: readonly string[]): TreeInstance => { const s = shapes[t.shape]; return { x: t.x, y: t.y, z: t.z, yaw: t.yaw, species: s.species, shape: keys[t.shape], height: s.height * t.scale, crownRadius: s.crownRadius * t.scale, crownBase: s.crownBase * t.scale, trunkRadius: s.trunkRadius * t.scale }; };

/** A tree baked by itself, beside the place's own pack: the visitor's (made/own.ts). `key`: its shape's id in the place's `shapes`. */
export interface OwnWood { key: string; species: TreeSpecies; pack: CookedTreesPack }
type Trees = Awaited<ReturnType<typeof createTreesAsync>>;
/** The visitor's trees as they are drawn: a set of their own, for a set can draw no tree that it was not made with. */
interface OwnSet { set: Trees; wood: readonly OwnWood[]; /** The size each was grown to, which is what is drawn, and its species' row. */ grown: Map<string, { row: number; size: Record<"height" | "crownRadius" | "crownBase" | "trunkRadius", number> }> }
/** So many kinds are kept ready to draw: those that stood there before the last changes too, so that taking one back grows nothing. */
const OWN_READY = 8;

/** A place that can take on another land, of the same make: the same size, grounds, shapes of trees and kinds of plants. */
export interface Changing extends Made {
  become(to: PlaceOf, laid: Laid): void;
  /** Makes ready to draw these of the visitor's trees too, while the place goes on being drawn as it is. They stand there from the next `become` on. */
  prepare(wood: readonly OwnWood[]): Promise<void>;
}
export interface MakeOptions {
  /** What `layOut` gives, where that is worked out elsewhere. */
  laid?: Promise<Laid>;
  /** The most trees and plants it may come to have (`become`); as many as there are, if not said. */
  room?: { trees: number; plants: number; /** Of the visitor's own trees. */ own?: number };
  /** Those of the visitor's trees that stand there from the first. */
  own?: readonly OwnWood[];
}

export async function makePlace(o: PlaceOf, renderer: THREE.WebGPURenderer, clouds: PlaceSky, wind: THREE.Vector3, first: HourLight, telling: (what: string) => void, { laid, room, own: ownFirst = [] }: MakeOptions = {}): Promise<Changing> {
  /** (What changes with the year is in the shaders made here: they go on hearing of it from this land, whichever takes its place.) */
  const yearly = o.year;
  // (The grounds come, or are made in workers, while the rest is laid out.)
  o.year?.(first.season);
  const made = groundsOf(o.grounds);
  const packed = o.trees ? openPack(o.trees.pack) : null;
  made.catch(() => {});
  packed?.catch(() => {});

  telling("Laying out the land");
  await new Promise((r) => setTimeout(r));
  let site = laid ? await laid : layOut(o);
  const { N, X0 } = site, { side, cell } = o;
  const scene = new THREE.Scene(), sun = new THREE.Vector3(), uSun = uniform(sun), uTime = uniform(0);
  const uGrass = uniform(new THREE.Vector3(1, 1, 1)), uTall = uniform(1), uShade = uniform(new THREE.Vector3()), uSunTint = uniform(new THREE.Vector3()), uDay = uniform(new THREE.Vector3(1, 1, 1)), uNoSun = uniform(0), uGlint = uniform(new THREE.Vector3());
  const noise = noiseTexture();
  noise.anisotropy = 8;
  const sky = createAtmosphere({ turbidity: 2.6, hazeDensity: 0.95, hazeScaleHeight: 60, ...o.air }), air = (colour: Vec3, at: Vec3): Vec3 => sky.air(colour, at);
  const lit: { sun: THREE.Vector3; sunTint: THREE.Vector3; shadeTint: THREE.Vector3 }[] = [], airFor = new THREE.Vector3(), airSun = new THREE.Vector3(), warm = new THREE.Vector3(), airOf = new THREE.Vector3(), done: (() => void)[] = [];
  let lawn: THREE.Vector3 | null = null;
  const dawn = (hour: HourLight, now = true) => {
    sun.set(...hour.toward);
    sun.setY(Math.max(0.02, sun.y)).normalize();
    for (const env of lit) { env.sun.copy(sun); env.sunTint.set(...hour.sun); env.shadeTint.set(...hour.shade); }
    // (The grass is drawn as so much shade and so much sun, wherever the sun reaches. With none in the sky a blade in the open would be
    // darker than one under a tree, and a daisy between them a lamp: what is over all of it then is the one sky.)
    uNoSun.value = 1 - THREE.MathUtils.smoothstep(hour.sun[1] / hour.shade[1], 0, 0.6);
    lawn?.max(airOf.set(...hour.shade).multiplyScalar(0.5));
    uShade.value.set(...hour.shade);
    uSunTint.value.set(...hour.sun);
    uDay.value.set(hour.shade[0] / 0.47, hour.shade[1] / 0.54, hour.shade[2] / 0.64);
    uGlint.value.set(...hour.sun).multiply(GLINT);
    if (now || airFor.dot(sun) < Math.cos(0.009)) {
      // (The air near the ground is lit by the whole sky as well, and the library's only by the sun's own beam: under a low sun its haze
      // was brown smoke. So it has the hue it would have under a higher sun, and is as bright as it was.)
      airFor.copy(sun);
      const higher = airSun.copy(sun).setY(sun.y + 0.7 * Math.max(0, 0.5 - sun.y)).normalize(), bright = (at: THREE.Vector3) => { const [r, g, b] = evalSkyScattering([-sun.z, 0.05, sun.x], [at.x, at.y, at.z], { ...sky.options, sunIntensity: 1 }); return 0.25 * r + 0.62 * g + 0.13 * b; };
      sky.options.sunIntensity = Math.min(3, Math.max(0.2, bright(sun) / Math.max(bright(higher), 1e-6)));
      sky.update(higher);
    }
  };
  const light = (env: { sun: THREE.Vector3; sunTint: THREE.Vector3; shadeTint: THREE.Vector3; wind?: THREE.Vector3 }) => { lit.push(env); env.wind?.copy(wind); dawn(first, false); };
  dawn(first);

  const mapOf = (data: Uint16Array) => {
    const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    done.push(() => t.dispose());
    return t;
  };
  const fieldMap = mapOf(site.field), marksMap = mapOf(site.marks), read = (t: THREE.DataTexture) => (xz: Vec2) => texture(t, xz.sub(X0).div(cell).add(0.5).div(N)).level(float(0)) as unknown as Vec4;
  const field = read(fieldMap), marks = read(marksMap);
  const slope = (xz: Vec2): Vec3 => normalize(vec3(field(xz.sub(vec2(cell, 0))).r.sub(field(xz.add(vec2(cell, 0))).r), 2 * cell, field(xz.sub(vec2(0, cell))).r.sub(field(xz.add(vec2(0, cell))).r))) as unknown as Vec3;

  const veil = (xz: Vec2): Float => mix(float(0.42), float(1), clouds.transmission(xz)) as unknown as Float;
  const skyline = o.skyline?.({ renderer, noise, sun: vec3(uSun), sunTint: vec3(uSunTint), shadeTint: vec3(uShade), cloud: veil, air }) ?? null;
  /** What comes past the clouds and what stands at the skyline. */
  const cloud = (xz: Vec2): Float => (skyline?.light ? veil(xz).mul(skyline.light(xz)) : veil(xz)) as unknown as Float;
  const shade = createShade(renderer, { ground: (xz) => field(xz).r, cloud, side, casters: (eye, whole) => casters(eye, whole) });
  const sunAt = (xz: Vec2): Float => shade.onGround(xz);
  /** 0 in the fine square, 1 outside it, where there is no shade but the clouds'. */
  const outsideAt = (xz: Vec2): Float => smoothstep(side / 2 - 9, side / 2 - 3, max(abs(xz.x), abs(xz.y)));

  const wading = o.water ? createWading({ noise, time: uTime as unknown as Float, sun: vec3(uSun) as unknown as Vec3, deep: o.water.deep, murk: o.water.murk }) : null;
  /** The air before a thing, and the water before it where it stands in some. */
  const past = (colour: Vec3, at: Vec3): Vec3 => air(wading ? wading.seen(colour, at) : colour, at);
  // (A tree a long way off is drawn as its crown's thin edge and its shut-in middle. With the sun gone that is a bright outline round a
  // black shape, where an eye sees one dark wood.)
  const crowns = o.trees?.castOf ? createCrowns() : null, castAll = () => { const { shapes, castOf } = o.trees ?? {}; if (shapes && castOf) crowns?.draw(site.stand, shapes, castOf); };
  castAll();
  // (Close to, a pine is needles and bark, each with a colour of its own: there the crowns' colours are half as strong.)
  const cast = (colour: Vec3, at: Vec3): Vec3 => (crowns ? colour.mul(mix(vec3(1), crowns.at(vec2(at.x, at.z) as unknown as Vec2), smoothstep(12, 45, cameraPosition.distance(at)).mul(0.55).add(0.45))) : colour) as unknown as Vec3;
  const wood = (colour: Vec3, at: Vec3): Vec3 => air(mix(cast(colour, at), vec3(uShade).mul(vec3(0.034, 0.046, 0.032)), uNoSun.mul(smoothstep(50, 170, cameraPosition.distance(at))).mul(0.75)) as unknown as Vec3, farther(at, vec3(uSun)));

  // ---- Trees ----
  let tinted = first.season.date, level: Level = LEVELS.ultra, trees: Trees | null = null, keys: string[] = [], own: OwnSet | null = null, ownNext: OwnSet | null = null;
  /** The colours of the leaves of these, where a wood has them. */
  const tintsOf = (of: readonly Placed[]) => { const tint = o.trees?.tintOf; return tint && Float32Array.from(of.flatMap((t) => [...tint(t, tinted)])); };
  /** The stand as the two sets take it. */
  const standing = () => {
    const { shapes } = o.trees!, baked: TreeInstance[] = [], theirs: TreeInstance[] = [];
    site.stand.forEach((t, i) => {
      const mine = own?.grown.get(shapes[t.shape].id), stand = site.among?.[i];
      if (!mine) { baked.push({ ...treeOf(t, shapes, keys), stand }); return; }
      const { height, crownRadius, crownBase, trunkRadius } = mine.size;
      theirs.push({ x: t.x, y: t.y, z: t.z, yaw: t.yaw, species: mine.row, shape: shapes[t.shape].id, height: height * t.scale, crownRadius: crownRadius * t.scale, crownBase: crownBase * t.scale, trunkRadius: trunkRadius * t.scale, stand });
    });
    return { baked, theirs };
  };
  const isBaked = (t: Placed) => !own?.grown.has(o.trees!.shapes[t.shape].id);
  /** Each tree's own colour again as the year moves on, where a wood has its own year. How it stands among the others does not change, so it is told. */
  const retint = (date: number) => {
    if (!trees || !o.trees?.turns || Math.abs(date - tinted) < 2) return;
    tinted = date;
    if (!site.among) { const { shapes } = o.trees, { stand } = site; site.among = standsOf(stand.map((t) => t.x), stand.map((t) => t.z), stand.map((t) => { const { height, crownRadius, crownBase, trunkRadius } = shapes[t.shape]; return { height: height * t.scale, crownRadius: crownRadius * t.scale, crownBase: crownBase * t.scale, trunkRadius: trunkRadius * t.scale }; })); }
    trees.setTrees(standing().baked, { tints: tintsOf(site.stand.filter(isBaked)) });
  };
  const worldOf = (strays: boolean): TreesOptions["world"] => ({ sun: (xz) => shade.cloudAt(xz), sun3d: strays ? (at) => { const xz = vec2(at.x, at.z) as unknown as Vec2; return mix(shade.onLeaf(at), cloud(xz), outsideAt(xz)) as unknown as Float; } : (at) => shade.onLeaf(at), woodSun: (at, normal) => shade.onThing(at, normal, 8), air: wood });
  const raiseOwn = async (wood: readonly OwnWood[]): Promise<OwnSet> => {
    // (One row for each species, however many of its trees there are: the library knows a tree's species by its name.)
    const species = [...new Map(wood.map((w) => [w.species.name, w.species])).values()], rowOf = (w: OwnWood) => species.findIndex((s) => s.name === w.species.name);
    const set = await createTreesAsync({
      species, scans: o.trees!.options.scans, look: "real", growthModel: "cambium", cooked: { ...wood[0].pack, variants: wood.flatMap((w) => w.pack.variants) }, shapes: "pack", sparseTwigs: true, midBark: true, temporal: true,
      // (Just as they were made: none leans or is mirrored by chance.)
      variants: { lean: 0, mirror: false }, trees: [], capacity: room?.own ?? 200, world: worldOf(true),
    });
    Object.assign(set.detail, level.trees, { twigTrim: "all" });
    set.object.name = "place-own-trees";
    return { set, wood, grown: new Map(wood.map((w) => [w.key, { row: rowOf(w), size: w.pack.variants[0].grown.size }])) };
  };
  const putOwn = (to: OwnSet) => {
    if (own) { const { set } = own; scene.remove(set.object); lit.splice(lit.indexOf(set.environment), 1); set.dispose(); }
    own = to;
    light(to.set.environment);
    to.set.environment.day = trees!.environment.day;
    scene.add(to.set.object);
  };
  if (o.trees && packed) {
    telling("Fetching the trees");
    const cooked = await packed;
    telling("Raising the trees");
    const { shapes, options } = o.trees, { stand } = site;
    keys = cooked.variants.map((v) => v.key);
    // (Some may stand past the fine square, where only the clouds and the skyline shade them.)
    const strays = stand.some((t) => Math.max(Math.abs(t.x), Math.abs(t.z)) > side / 2 - 9), theirs = new Set(ownFirst.map((w) => w.key)), baked = stand.filter((t) => !theirs.has(shapes[t.shape].id));
    trees = await createTreesAsync({
      ...options, look: "real", growthModel: "cambium", cooked, shapes: "pack", sparseTwigs: true, midBark: true, temporal: true,
      trees: baked.map((t) => treeOf(t, shapes, keys)), tints: tintsOf(baked), capacity: room?.trees, world: worldOf(strays),
    });
    trees.detail.twigTrim = "all";
    light(trees.environment);
    trees.environment.day = first.season.date;
    scene.add(trees.object);
    if (ownFirst.length) { putOwn(await raiseOwn(ownFirst)); own!.set.setTrees(standing().theirs); }
  }
  /** Every set of trees there is: the place's own, and the visitor's where some stand there. */
  const woods = (): Trees[] => (trees ? (own?.set.count ? [trees, own.set] : [trees]) : []);

  // ---- Grass ----
  const afar = o.grass?.afar ? createAfar({ noise, species: o.plants.species, sun: vec3(uSun) as unknown as Vec3, sunTint: vec3(uSunTint) as unknown as Vec3, shadeTint: vec3(uShade) as unknown as Vec3, sunAt: (xz) => max(sunAt(xz), uNoSun) as unknown as Float, air }) : null;
  const much = (xz: Vec2): Vec3 => o.grass!.much(field(xz), marks(xz), xz, noise);
  let grass: ReturnType<typeof createGrass> | null = null, regrow: (() => void) | null = null;
  if (o.grass) {
    telling("Sowing the grass");
    await new Promise((r) => setTimeout(r));
    // (With room for every kind, where another land may have one that this has not.)
    const at = { nx: N, nz: N, x0: X0, z0: X0, cell }, kinds = speciesMap({ ids: site.ids, ...at }, room && o.grass.species.length), lies = heightGrid({ heights: site.heights, ...at });
    regrow = () => { lies.set({ heights: site.heights, ...at }); kinds.set(site.ids); grass!.moved(); };
    grass = createGrass({
      height: lies, species: [...(o.grass.through?.(first.season) ?? o.grass.species)], noise, world: { sun: (xz) => max(sunAt(xz), uNoSun) as unknown as Float, air, tint: (xz) => (afar ? afar.patches(xz).mul(uGrass) : vec3(uGrass)).mul(marks(xz).a.mul(0.62).add(0.38)) as unknown as Vec3, light: () => vec3(uGrass) }, livingFields: { canopy: true, farStreaks: true },
      map: { ...kinds, sample: (xz) => { const g = much(xz), kind = kinds.sample(xz); return { ...kind, species: o.grass!.among?.(kind.species, g.z) ?? kind.species, density: g.x.mul(step(kind.species, float(NO_GRASS - 0.5))), vigor: g.y.mul(uTall) }; }, dispose: () => kinds.dispose() },
    });
    lawn = grass.environment.sunTint;
    light(grass.environment);
    // (Duller light through its leaves, and flowers that lie as they grow.)
    Object.assign(grass.look, { through: [1.08, 1.24, 0.32], flowersLie: 0.6, straw: "#97835a", growth: 0.4 });
    scene.add(grass.object);
  }
  if (afar && grass) {
    const { groundColor, light: lightOn } = grass;
    afar.dress((xz, up) => groundColor(xz).mul(lightOn(up)) as unknown as Vec3);
    afar.become(site.afar!);
    afar.year(first.season.date);
    scene.add(afar.object);
  }

  const spotAt = (xz: Vec2, at: Vec3, up: Vec3, outside: Float): Spot => ({
    at, xz, up, outside, noise, field: field(xz).toVar(), marks: marks(xz).toVar(),
    wide: texture(noise, xz.div(8.3).add(0.71)).level(float(0)).toVar() as unknown as Vec4, small: texture(noise, xz.div(1.3).add(0.27)).level(float(0)).toVar() as unknown as Vec4,
  });
  telling("Making the ground");
  const { grounds, cooked } = await made, scans = layGrounds(grounds), face = o.face ? await loadFace(o.face) : null;
  /** The ground a stone stands in, as it lies there (of its layers the one there is most of), and between the blades what the meadow has. */
  const floorAt = (xz: Vec2): Vec4 => {
    const f = field(xz).toVar(), up = (o.face ? slope(xz) : vec3(0, 1, 0)) as unknown as Vec3, spot = { ...spotAt(xz, vec3(xz.x, f.r, xz.y) as unknown as Vec3, up, float(0) as unknown as Float), field: f as unknown as Vec4 }, most = vec2(-1, 0).toVar();
    o.lies(spot).forEach((share, i) => { const s = share.toVar(); most.assign(select(s.greaterThan(most.x), vec2(s, i), most)); });
    const seen = scans.colorOf(most.y as unknown as Float, xz).toVar(), color = seen.rgb.toVar() as unknown as Vec3;
    if (o.tone) color.mulAssign(o.tone(spot, { color, normal: vec3(0, 1, 0) as unknown as Vec3, height: seen.a as unknown as Float, roughness: float(0.9) as unknown as Float, open: float(1) as unknown as Float }));
    if (o.face) color.assign(mix(color, vec3(...o.face.tone).mul(0.7), smoothstep(o.face.from, o.face.to, up.y)));
    if (grass) color.assign(mix(color, grass.groundColor(xz), smoothstep(0.05, 0.75, much(xz).x).mul(0.7)));
    return vec4(color, seen.a) as unknown as Vec4;
  };

  // ---- Stones and plants ----
  let rocks: ReturnType<typeof createScannedRocks> | null = null;
  if (o.stones && site.stones) {
    const s = o.stones;
    rocks = createScannedRocks({
      instances: site.stones.drawn, assets: s.assets,
      world: { ground: (xz) => field(xz).r, air: past, sun: (xz) => shade.past(xz), sun3d: (at, normal) => (wading ? shade.onThing(at, normal, 10).mul(wading.lit(at)) : shade.onThing(at, normal, 10)) as unknown as Float, floor: floorAt, grown: grass ? (xz) => { const g = much(xz); return g.x.mul(g.y).mul(uTall).mul(0.44) as unknown as Float; } : undefined, litter: () => float(s.litter ?? 0) },
    });
    light(rocks.environment);
    Object.assign(rocks.environment, { moss: s.moss ?? 0, lichen: s.lichen ?? 0.3, litter: s.litter ?? 0, waterLevel: o.water ? 0 : -1000 });
    scene.add(rocks.object);
  }
  telling("Setting the plants");
  await new Promise((r) => setTimeout(r));
  const flora = createFlora({
    photographed: true, capacity: room?.plants,
    instances: site.plants, species: o.plants.species, temporal: true,
    world: { height: (xz) => ({ height: field(xz).r, normal: slope(xz) }), sun: (xz) => shade.past(xz), sun3d: (at, normal) => shade.onThing(at, normal, 8, true), air: past },
  });
  light(flora.environment);
  flora.environment.day = first.season.date;
  scene.add(flora.object);

  // ---- The ground ----
  const soil = new THREE.MeshBasicNodeMaterial({ fog: false });
  soil.colorNode = Fn(() => {
    const at = positionWorld, xz = vec2(at.x, at.z).toVar(), away = cameraPosition.distance(at).toVar(), outside = outsideAt(xz as unknown as Vec2).toVar();
    const up = normalize(mix(slope(xz), attribute("normal", "vec3") as unknown as Vec3, outside)).toVar();
    const spot = spotAt(xz as unknown as Vec2, at as unknown as Vec3, up as unknown as Vec3, outside as unknown as Float);
    const seen = (wading ? xz.add(wading.bent(at as unknown as Vec3)) : xz) as unknown as Vec2;
    const laid = scans.lay({ xz: o.laidAt ? o.laidAt(seen, at.y as unknown as Float) : seen, share: o.lies(spot), noise }), lean = laid.normal;
    const n = normalize(vec3(up.x.add(lean.x), up.y.mul(max(lean.y, 0.2)), up.z.add(lean.z))).toVar(), wet = (o.wet ? o.wet(spot) : float(0)).toVar(), clear = laid.open.toVar(), beside = spot.marks.a.toVar();
    const slow = texture(noise, vec2(xz.x.mul(0.81).add(xz.y.mul(0.59)), xz.y.mul(0.81).sub(xz.x.mul(0.59))).div(41)).level(float(0)), tone = slow.r.sub(0.5).mul(0.4).add(1);
    const colour = laid.color.mul(o.tone ? o.tone(spot, laid) : vec3(1)).mul(tone).mul(mix(float(1), float(0.5), wet)).toVar();
    if (face && o.face) {
      const { from, to } = o.face, by = face.at(at as unknown as Vec3), steep = smoothstep(from, to, up.y.add(spot.small.r.sub(0.5).mul(0.16))).toVar();
      If(steep.greaterThan(0.003), () => {
        const rock = face.look(at as unknown as Vec3, up as unknown as Vec3, by, noise);
        colour.assign(mix(colour, rock.color, steep));
        n.assign(normalize(mix(n, rock.normal, steep)));
        clear.assign(mix(clear, rock.open, steep));
        wet.assign(mix(wet, rock.wet, steep));
        // (Beside a block on a wall it is not as dark as in a corner of the ground.)
        beside.assign(mix(beside, float(1), steep.mul(0.7)));
      });
    }
    const sunny = mix(sunAt(xz), cloud(xz), outside).toVar();
    if (wading) sunny.mulAssign(wading.lit(at as unknown as Vec3));
    const bright = vec3(uSunTint).mul(max(dot(n, uSun), 0)), open = vec3(uShade).mul(n.y.mul(0.35).add(0.65)).mul(clear.mul(0.75).add(0.25)).mul(beside);
    const look = normalize(cameraPosition.sub(at)), half = normalize(look.add(uSun)), rough = mix(laid.roughness, float(0.3), wet);
    const tight = float(2).div(pow(rough, 4)).sub(1.9), shine = pow(max(dot(n, half), 0), tight).mul(tight.add(2)).mul(0.125).mul(mix(float(0.02), float(0.05), wet)).mul(o.water ? smoothstep(-0.02, 0.01, at.y) : float(1));
    const own = colour.mul(bright.mul(sunny).mul(clear.mul(0.4).add(0.6)).add(open)).add(vec3(uSunTint).mul(shine).mul(sunny).mul(max(dot(n, uSun), 0))).toVar();
    if (grass) {
      // (Where grass stands the eye sees blades and not what they grow from: more of them the farther off. Near by there is young grass and moss between them, seldom bare earth.)
      const stand = much(xz).x.toVar(), bathed = max(sunny, uNoSun).toVar(), hither = afar ? float(1).sub(smoothstep(30, 58, away)) : float(1), drift = texture(noise, xz.div(6.7).add(0.13)).level(clamp(away.div(60), 0, 3)), far = smoothstep(9, 42, away).mul(hither);
      // (Far off no blade is drawn any more, and one green would be a cloth: tussocks and swards of another height, some of it gone to seed. Past 30 m the meadow's own tussocks and patches say that: afar.ts.)
      const sward = float(1).add(drift.r.sub(0.5).mul(0.42).add(spot.wide.g.sub(0.5).mul(0.42)).add(slow.g.sub(0.5).mul(0.55)).mul(far)), seedy = smoothstep(0.42, 0.72, spot.wide.b.mul(0.5).add(slow.b.mul(0.5))).mul(far);
      // (`grass.groundColor(xz)` already includes `mix(inShade(), 1, sunReach)` via `world.sun`, so multiply by `grass.light(up)` once.)
      const meadow = grass.groundColor(xz).mul(grass.light(up)).mul(sward).mul(mix(vec3(1), vec3(1.26, 1.05, 0.86), seedy)).mul(afar ? afar.grain(xz as unknown as Vec2, away as unknown as Float, bathed as unknown as Float, stand.mul(step(outside, 0.999)) as unknown as Float) : vec3(1));
      own.assign(mix(own, meadow, smoothstep(0.05, 0.75, stand).mul(mix(float(0.6), float(1), smoothstep(5, 34, away))).mul(float(1).sub(outside))));
      // (And between the blades near by it is seen past them, in their shade: the darker the thicker they stand. Under open sky without the sun light reaches it from all sides, so there less.)
      own.mulAssign(mix(float(1), mix(float(0.92), float(0.66), sunny.mul(float(1).sub(uNoSun))), smoothstep(0.08, 0.85, stand).mul(float(1).sub(smoothstep(5, 34, away))).mul(float(1).sub(outside))));
    }
    return vec4(past(own as unknown as Vec3, at as unknown as Vec3), 1);
  })();
  const land = new THREE.Mesh(geometryOf(site.ground), soil), beyond = new THREE.Mesh(geometryOf(site.beyond), soil);
  land.name = "place-ground";
  beyond.name = "place-land";
  beyond.frustumCulled = false;
  land.renderOrder = beyond.renderOrder = 2;
  scene.add(land, beyond);

  const litter = o.litter ? await createGroundLitter({
    ...o.litter, ground: (xz) => ({ height: field(xz).r, normal: slope(xz) }), sun: sunAt, air: past,
    lies: (xz) => o.litter!.lies(spotAt(xz, vec3(xz.x, 0, xz.y) as unknown as Vec3, vec3(0, 1, 0) as unknown as Vec3, float(0) as unknown as Float)),
  }) : null;
  if (litter) { light(litter.environment); scene.add(litter.object); }

  const dome = new THREE.Mesh(new THREE.SphereGeometry(1500, 48, 24), new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false }));
  dome.material.colorNode = vec4(clouds.color(normalize(positionLocal)), 1);
  dome.name = "place-sky";
  dome.frustumCulled = false;
  dome.renderOrder = 4;
  scene.add(dome);
  if (clouds.attach) {
    dome.material.depthTest = false;
    dome.renderOrder = -1000;
    clouds.attach(scene);
  }

  if (skyline) scene.add(skyline.object);
  const pondOf = (water: PlaceOf["water"]) => {
    const made = water ? createPond({ ground: (xz) => field(xz).r, sunAt: (xz) => mix(sunAt(xz), cloud(xz), outsideAt(xz)) as unknown as Float, noise, sun: uSun, time: uTime, air, day: uDay, glint: uGlint, solid: true, ...water }) : null;
    if (made) scene.add(made.mesh);
    return made;
  };
  let pond = pondOf(o.water);
  const falls = o.falls?.length ? createFalls({ shade, noise, time: uTime, sun: vec3(uSun), sunTint: vec3(uSunTint), shadeTint: vec3(uShade), air, lips: o.falls }) : null;
  if (falls) scene.add(falls.object, falls.flat);
  const vines = o.vines?.length ? createVines({ shade, noise, time: uTime, sun: vec3(uSun), sunTint: vec3(uSunTint), shadeTint: vec3(uShade), air, vines: o.vines }) : null;
  if (vines) scene.add(vines.object);
  const lifeOf = (o: PlaceOf) => {
    const made = createLife({ shade, ground: (xz) => field(xz).r, sun, wind, time: uTime, meadow: o.life?.meadow ?? [], edge: o.life?.edge ?? [], swallows: o.life?.swallows ?? Boolean(o.water) });
    scene.add(made.group);
    return made;
  };
  let life = lifeOf(o);

  // ---- Frame by frame ----
  const plainer = (near: number, card: number, draw: (set: Trees) => void) => {
    for (const set of woods()) {
      const { nearPx, farPx, impostorPx, farMode } = set.detail;
      Object.assign(set.detail, { nearPx: near, farPx: Math.max(farPx, card * 1.25), impostorPx: card, farMode: farMode === "leaves" ? "hybrid" : farMode });
      draw(set);
      Object.assign(set.detail, { nearPx, farPx, impostorPx, farMode });
    }
  };
  const looks = new THREE.Frustum(), through = new THREE.Matrix4();
  const poolOf = (w: PlaceOf["water"]) => (w ? new THREE.Box3(new THREE.Vector3(w.x - w.width / 2, -0.1, w.z - w.depth / 2), new THREE.Vector3(w.x + w.width / 2, 0.1, w.z + w.depth / 2)) : null);
  let pool = poolOf(o.water);
  const poolSeen = (camera: THREE.PerspectiveCamera) => pool !== null && looks.setFromProjectionMatrix(through.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), THREE.WebGPUCoordinateSystem, true).intersectsBox(pool);

  /** The wind that what is alive was made for. */
  const wind0 = wind.clone();
  let high = 900, turn = 0, mirrored = false, seconds = 0;
  const ahead = new THREE.Vector3(), lastAhead = new THREE.Vector3(), lastAt = new THREE.Vector3(), walker = new THREE.PerspectiveCamera(), shadedFrom = new THREE.Vector3(1e6, 0, 0);
  const unseenNow = () => [dome, scene.getObjectByName("volumetric-sky"), skyline?.object, pond?.mesh, falls?.object, falls?.flat, vines?.object, grass?.object, afar?.object, litter?.object, life.group].filter((x) => x !== undefined && x !== null) as THREE.Object3D[];
  let unseen = unseenNow();
  const solid = [trees?.object, rocks?.object, flora.object, land, beyond].filter((x) => x !== undefined && x !== null) as THREE.Object3D[];
  function casters(eye: THREE.OrthographicCamera, whole: boolean) {
    const kept = [...unseen, ...solid, ...(own ? [own.set.object] : [])].map((x) => [x, x.visible] as const);
    for (const x of unseen) x.visible = false;
    beyond.visible = false;
    // (The land is let down a little, or it would shade itself where the sun is low.)
    land.visible = whole && o.landShades === true;
    land.position.y = -0.75;
    if (trees) {
      for (const set of woods()) set.setShadowPass(true, whole ? null : walker.position, whole);
      if (trees.object.visible) {
        if (whole) {
          for (const set of woods()) {
            const prevMode = set.detail.farMode;
            if (prevMode === "leaves") set.detail.farMode = "hybrid";
            set.update(renderer, eye, seconds, true);
            set.detail.farMode = prevMode;
          }
        } else plainer(level.shade.near, level.shade.card, (set) => set.update(renderer, eye, seconds, true));
      }
    }
    // (Over the whole place only what is tall: a stone or a shrub far off shades less than a dot of that picture.)
    const fine = { ...flora.detail };
    flora.setShadowPass(true);
    Object.assign(flora.detail, { frustumCull: false }, whole ? { lodDistance: 6, minScreenPx: 3 } : {});
    if (flora.object.visible) flora.update(renderer, walker, seconds, high);
    if (rocks) { rocks.setShadowPass(true); rocks.detail.frustumCull = false; if (rocks.object.visible) rocks.update(renderer, walker, high); }
    renderer.render(scene, eye);
    for (const set of woods()) set.setShadowPass(false);
    flora.setShadowPass(false);
    Object.assign(flora.detail, fine);
    if (rocks) { rocks.setShadowPass(false); rocks.detail.frustumCull = true; }
    land.position.y = 0;
    if (whole) shadedFrom.copy(walker.position);
    for (const [x, was] of kept) x.visible = was;
  }

  const ready = Promise.all([...woods().map((set) => set.ready), rocks?.ready ?? true, flora.ready]).then((r) => { shade.again(); return r.every(Boolean); });
  const colliderOf = () => site.stones && o.stones ? (site.stones.collider ?? createScannedCollider(site.stones.drawn, o.stones.assets)) : null, countsNow = () => ({ trees: site.stand.length, rocks: rocks?.count ?? 0, plants: site.plants.length / 8, cookedGrounds: cooked ? grounds.length : 0 });
  const walkerTrail: { x: number; z: number; radius: number; at: number }[] = [];
  let lastStepX = Infinity, lastStepZ = Infinity;
  const self: Changing = {
    scene, shade, sun, noise, time: uTime, ready, posts: site.posts, stones: colliderOf(), counts: countsNow(),
    async prepare(wood) {
      const has = (set: OwnSet | null, all: readonly OwnWood[]) => set !== null && all.every((w) => set.grown.has(w.key));
      if (ownNext && !has(ownNext, wood)) { ownNext.set.dispose(); ownNext = null; }
      if (!wood.length || has(own, wood) || ownNext) return;
      const old = (own?.wood ?? []).filter((o) => !wood.some((w) => w.key === o.key)), next = await raiseOwn([...wood, ...old.slice(0, Math.max(0, OWN_READY - wood.length))]);
      // (With their bark and leaves, or they would come into the picture bare.)
      await next.set.ready;
      ownNext = next;
    },
    become(to, laid) {
      const was = o;
      if (laid.N !== N || laid.X0 !== X0) throw new Error("another land has to be as large as the one it takes the place of");
      o = to;
      site = laid;
      for (const [t, data] of [[fieldMap, site.field], [marksMap, site.marks]] as const) { (t.image as { data: Uint16Array }).data = data; t.needsUpdate = true; }
      for (const [mesh, sheet] of [[land, site.ground], [beyond, site.beyond]] as const) { mesh.geometry.dispose(); mesh.geometry = geometryOf(sheet); }
      if (ownNext) { putOwn(ownNext); ownNext = null; }
      castAll();
      if (trees) { const { baked, theirs } = standing(); trees.setTrees(baked, { tints: tintsOf(site.stand.filter(isBaked)) }); own?.set.setTrees(theirs); if (own) own.set.object.visible = theirs.length > 0; }
      if (rocks && site.stones) { rocks.setInstances(site.stones.drawn); rocks.environment.waterLevel = o.water ? 0 : -1000; }
      flora.setInstances(site.plants);
      regrow?.();
      if (site.afar) afar?.become(site.afar);
      if (JSON.stringify(was.water) !== JSON.stringify(o.water)) { if (pond) { scene.remove(pond.mesh); pond.dispose(); } pond = pondOf(o.water); pool = poolOf(o.water); }
      if (JSON.stringify([was.life, wind0]) !== JSON.stringify([o.life, wind])) { scene.remove(life.group); life.dispose(); life = lifeOf(o); wind0.copy(wind); for (const env of lit) (env as { wind?: THREE.Vector3 }).wind?.copy(wind); }
      unseen = unseenNow();
      mirrored = false;
      shade.again();
      Object.assign(self, { posts: site.posts, stones: colliderOf(), counts: countsNow() });
    },
    use(to) {
      level = to;
      for (const set of [trees, own?.set]) if (set) Object.assign(set.detail, to.trees);
      const by = o.trees?.finer;
      if (trees && by) { trees.detail.farPx *= by; trees.detail.impostorPx *= by; }
      Object.assign(flora.detail, to.flora);
      if (grass) {
        grass.look.amount = to.grass.amount;
        grass.look.leafShadows = to.grass.shadows;
        grass.transitions.reachScale = to.grass.reach;
        grass.transitions.tuftShare = to.grass.tufts;
        grass.distance.horizonLod = to.grass.horizon;
        grass.show.farStreaks = to.grass.farStreaks;
        afar?.use(to.grass.amount * to.grass.tufts, to.flora.rangeScale, to.grass.farStreaks);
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
      // (An eye takes a low sun's red for the light's and not the leaf's: a green meadow stays green in it, where a picture turns it to mustard.)
      const red = 1 - THREE.MathUtils.smoothstep(hour.sun[1] / Math.max(hour.sun[0], 1e-3), 0.55, 0.84);
      uGrass.value.set(...hour.season.grass).multiply(warm.set(1 - 0.15 * red, 1, 1 + 0.16 * red));
      uTall.value = hour.season.tall;
      if (litter) Object.assign(litter.year, { fresh: hour.season.fresh, falling: hour.season.falling });
      if (date !== flora.environment.day) { yearly?.(hour.season); afar?.year(date); if (o.grass?.through) grass?.setSpecies([...o.grass.through(hour.season)]); flora.environment.day = date; for (const set of [trees, own?.set]) if (set) set.environment.day = date; retint(date); shade.again(); }
      const parts = { trees, rocks, flora, grass, afar, litter };
      const show = () => { for (const [name, part] of Object.entries(parts)) if (part) part.object.visible = !off.has(name) && (part !== litter || level.litter); if (own) own.set.object.visible = !off.has("trees") && own.set.count > 0; };
      show();
      walker.copy(camera, false);
      // Walker contact & recovering footstep trail through meadows and ferns.
      {
        const wx = camera.position.x, wz = camera.position.z, wy = o.heightAt(wx, wz);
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
        if (grass) {
          grass.setThings(nearGround ? [{ x: wx, y: wy + 0.35, z: wz, radius: 0.38 }] : []);
          grass.setTrail(walkerTrail);
        }
        flora.setThings(nearGround ? [{ x: wx, y: wy + 0.35, z: wz, radius: 0.42 }] : []);
        flora.setTrail(walkerTrail);
      }
      afar?.update(camera);
      // (What stood too far off to be in the whole place's shade when it was drawn is there once the walker has come nearer.)
      if (shadedFrom.distanceTo(camera.position) > 24) shade.again();
      if (skyline?.update?.(sun)) shade.again();
      if (!off.has("shade")) shade.update(camera, sun);
      camera.getWorldDirection(ahead);
      const seen = pond !== null && !off.has("mirror") && poolSeen(camera), late = turn++ % level.mirror.every === 1 || !mirrored || ahead.dot(lastAhead) < 0.99985 || camera.position.distanceTo(lastAt) > 0.25;
      if (!seen) mirrored = false;
      else if (late) { mirrored = true; lastAhead.copy(ahead); lastAt.copy(camera.position); }
      const water = pond;
      if (water && seen && late) water.reflect(renderer, camera, high * level.mirror.size, (eye) => {
        water.mesh.visible = flora.object.visible = life.group.visible = false;
        if (grass) grass.object.visible = false;
        if (afar) afar.object.visible = false;
        if (litter) litter.object.visible = false;
        if (falls) falls.flat.visible = false;
        dome.position.copy(eye.position);
        clouds.mirrored(true);
        plainer(level.mirror.near, level.mirror.card * (o.trees?.finer ?? 1), (set) => set.update(renderer, eye, seconds, true, high * level.mirror.size));
        rocks?.update(renderer, eye, high * level.mirror.size);
        renderer.render(scene, eye);
        clouds.mirrored(false);
        water.mesh.visible = life.group.visible = true;
        if (falls) falls.flat.visible = true;
        show();
      });
      dome.position.copy(camera.position);
      if (!off.has("trees")) for (const set of woods()) set.update(renderer, camera, seconds, false, high);
      if (!off.has("rocks")) rocks?.update(renderer, camera, high);
      if (!off.has("flora")) flora.update(renderer, camera, seconds, high);
      if (!off.has("grass")) grass?.update(renderer, camera, seconds, undefined, high);
      if (litter?.object.visible) litter.update(renderer, camera, seconds);
    },
    dispose() {
      clouds.detach?.(scene);
      trees?.dispose(); crowns?.dispose(); own?.set.dispose(); ownNext?.set.dispose(); rocks?.dispose(); flora.dispose(); grass?.dispose(); afar?.dispose(); litter?.dispose(); pond?.dispose(); falls?.dispose(); vines?.dispose(); life.dispose(); shade.dispose(); sky.dispose(); skyline?.dispose();
      land.geometry.dispose(); beyond.geometry.dispose(); soil.dispose(); scans.dispose(); face?.dispose(); dome.geometry.dispose(); dome.material.dispose();
      for (const d of done) d();
    },
  };
  return self;
}
