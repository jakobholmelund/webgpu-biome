// The desert: a dry river bed between red rock, on a May evening. Saguaros in flower, brittlebush along the banks, buttes
// at the end of the valley. A Sonoran wash; every plant in it grows there.

import * as THREE from "three/webgpu";
import { float, length, max, mix, sin, smoothstep, texture, vec2, vec3 } from "three/tsl";
import { FLORA_SPECIES, type FloraSiteSample, type FloraSpecies } from "webgpu-flora";
import { SCANNED_DESERT, type ScannedAsset, type ScannedPlacement, dice, scannedGroup, strewScanned } from "webgpu-rocks/scanned";
import { GROUND_RECIPES, type GroundRecipe } from "../../src/index.ts";
import type { Place } from "./index.ts";
import type { PlaceGrounds } from "./grounds.ts";
import { type PlaceOf, makePlace } from "./make.ts";
import { type Mesa, createMesas } from "./mesas.ts";

const SIDE = 384;
const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const bump = (x: number, z: number, cx: number, cz: number, rx: number, rz: number) => Math.exp(-(((x - cx) / rx) ** 2) - ((z - cz) / rz) ** 2);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** The river bed: metres in from its edge, positive on it. */
export function washAt(x: number, z: number): number {
  const middle = 7 * Math.sin(z * 0.031 + 0.5) + 3.5 * Math.sin(z * 0.073 + 1.9), half = 4.4 + 1.3 * Math.sin(z * 0.047 + 1) + 5 * smooth(110, 190, Math.abs(z));
  return half - Math.abs(x - middle) * 0.9 + 0.3 * Math.sin(x * 0.9 + z * 0.6);
}
/** How much of the ridge of red rock is under a place, and of the black knoll. */
const ridge = (x: number, z: number) => Math.min(1.2, bump(x, z, -38, -16, 13, 34) + 0.75 * bump(x, z, -27, -58, 11, 13) + 0.6 * bump(x, z, 34, -44, 12, 16));
const knoll = (x: number, z: number) => bump(x, z, 47, 34, 15, 17);
/** A flow of lava that has set in columns: metres in from the foot of its wall, which faces the river bed. */
const flow = (x: number, z: number) => 13.5 + 1.6 * Math.sin(z * 0.21) + 0.9 * Math.sin(z * 0.47 + 1) - Math.hypot((x - 47) * 0.92, (z - 34) * 0.78);
/** Its top, in from the rim: rubble and hollows, metres up and down. */
const rubbly = (x: number, z: number) => 0.34 * Math.sin(x * 0.83 + 1.2 * Math.sin(z * 0.61)) * Math.sin(z * 0.93 + 0.8 * Math.sin(x * 0.57)) + 0.17 * Math.sin(x * 2.1 + z * 0.7) * Math.sin(z * 1.9 - x * 0.5);

export function heightAt(x: number, z: number): number {
  const w = washAt(x, z), r = Math.hypot(x, z), bed = -1.2 * smooth(-1.9, 0.9, w), bars = 0.1 * Math.sin(x * 0.6 + z * 0.21) * Math.sin(z * 0.16) * smooth(0, 1.5, w);
  const land = 9.5 * ridge(x, z) + 1.6 * knoll(x, z) + (3.9 + rubbly(x, z) * smooth(3, 7, flow(x, z))) * smooth(0, 1.6, flow(x, z)) + 0.4 * Math.sin(x * 0.061 + 0.6) * Math.sin(z * 0.068 - 0.3) + 0.15 * Math.sin(x * 0.19 + z * 0.13) + 0.06 * Math.sin(z * 0.47 - x * 0.33);
  // (The valley falls away to the north, so that the buttes are seen down to their feet; past the drawn square it swells a little.)
  const fall = z < 0 ? -9 * smooth(0, 520, -z) : 4 * smooth(0, 200, z);
  return bed + bars + land * smooth(1.5, -3.5, w) + fall + 5.5 * Math.sin(x * 0.0061 + 1) * Math.sin(z * 0.0049 + 0.4) * smooth(190, 520, r);
}

const MESAS: readonly Mesa[] = [
  { x: -470, z: -690, long: 185, wide: 88, turn: 0.25, high: 150, seed: 3 },
  { x: -118, z: -800, long: 60, wide: 46, turn: 0.6, high: 158, wall: 0.6, seed: 11 },
  { x: 92, z: -930, long: 44, wide: 34, turn: 1.9, high: 172, wall: 0.62, seed: 17 },
  { x: 372, z: -700, long: 150, wide: 74, turn: -0.45, high: 118, seed: 23 },
  { x: 800, z: -430, long: 230, wide: 115, turn: 1.0, high: 128, seed: 29 },
  { x: -930, z: -190, long: 240, wide: 120, turn: 1.35, high: 136, seed: 31 },
  { x: 260, z: 960, long: 260, wide: 105, turn: 0.1, high: 120, seed: 37 },
  { x: -690, z: 700, long: 200, wide: 118, turn: -0.7, high: 112, seed: 41 },
];

// ---- Grounds: the maker's own, in this valley's red ----
// (Munsell 5YR 5/6 and 6/6, dry: what Moenkopi and De Chelly sandstone weather to.)
const RED = "#a3643f", PALE = "#b67b54";
const sand: GroundRecipe = { ...GROUND_RECIPES.redDesert, id: "washSand", bed: { ...GROUND_RECIPES.redDesert.bed, tone: "#ad6d47", tone2: "#bf885f" } };
const pavement: GroundRecipe = {
  id: "redPavement", name: "Red desert pavement", size: 1.6,
  bed: { as: "sand", tone: RED, tone2: PALE, broad: 0.022, fine: 0.006, rough: 0.95 },
  falls: [
    { fall: "stones", cover: 0.42, size: [0.005, 0.075], power: 2.4, round: 0.3, middle: [0.6, 0.95], least: [0.32, 0.65], tones: ["#7f4f3b", "#93614a", "#644034", "#a98263", "#583c33", "#b49b80"], rock: "sandstone", own: 0.7, rough: 0.72, sink: [0.15, 0.5], dust: 0.5, dustTone: RED },
    { fall: "blades", deep: 0.02, long: [0.04, 0.16], wide: [0.0012, 0.0022], tones: ["#b59a62", "#a08550"], limp: [0, 0.2], patch: { cells: 3, share: 0.25, sharp: 0.5 } },
    { fall: "sticks", many: 7, long: [0.03, 0.22], thick: [0.0014, 0.005], tones: ["#8b6d52", "#6f5542", "#a48a6c"] },
    { fall: "fill", share: 0.26, tone: "#a86a47", tone2: "#ba7f5a", uneven: 0.004, as: "sand" },
  ],
};
const rubble: GroundRecipe = {
  id: "redRubble", name: "Under a sandstone wall", size: 1.8,
  bed: { as: "sand", tone: "#996349", tone2: "#ab785a", broad: 0.035, fine: 0.01, rough: 0.95 },
  falls: [
    { fall: "stones", cover: 0.7, size: [0.008, 0.05], power: 1.8, round: 0.15, middle: [0.55, 0.9], least: [0.25, 0.55], tones: ["#8c5540", "#a06a50", "#764a3b", "#b28765"], rock: "sandstone", own: 0.6, rough: 0.85, sink: [0.05, 0.35], dust: 0.4, dustTone: "#a06a4d", jagged: 0.03 },
    { fall: "stones", cover: 0.42, size: [0.05, 0.22], power: 2, round: 0.12, middle: [0.55, 0.9], least: [0.22, 0.45], bedded: 0.6, tones: ["#8c5540", "#a06a50", "#764a3b", "#b28765"], rock: "sandstone", own: 0.55, rough: 0.85, sink: [0.15, 0.45], dust: 0.35, dustTone: "#a06a4d", jagged: 0.03 },
  ],
};
const GREYS = ["#46423f", "#38352f", "#57524d", "#2d2a28", "#4c4640"];
const cinders: GroundRecipe = {
  ...GROUND_RECIPES.lavaGravel, id: "basaltGravel", bed: { ...GROUND_RECIPES.lavaGravel.bed, tone: "#3b3632", tone2: "#4a433c" },
  falls: GROUND_RECIPES.lavaGravel.falls.map((f) => (f.fall === "stones" ? { ...f, tones: GREYS } : f)),
};
const mud: GroundRecipe = { ...GROUND_RECIPES.crackedMud, id: "washMud", bed: { ...GROUND_RECIPES.crackedMud.bed, tone: "#965f43", tone2: "#ab7657" } };

// ---- Rock ----
const R = SCANNED_DESERT;
const LEDGES: ScannedAsset[] = [R.sandstoneLedge, R.sandstoneBlock], BOULDERS: ScannedAsset[] = [R.sandstoneBoulder, R.sandstoneBlock, R.sandstoneStone], CRUMBS: ScannedAsset[] = [R.sandstoneSlabs, R.sandstoneRubble];
const FALLEN: ScannedAsset[] = [R.basaltColumnFallen, R.basaltColumnFallen, R.lavaBlock, R.obsidianChunk], LAVA: ScannedAsset[] = [R.lavaBlock, R.lavaRope];
/** What wind has left standing on the crests, x, z, size and turn: few, for they are all of one shape, and no two of a size or turned alike. */
const TOWERS = [[-37, -21, 1.9, 0.5], [-33.5, -29, 1.05, 2.8], [35, -45, 1.4, 4.4]] as const;

function layStones(): ScannedPlacement[] {
  const all: ScannedPlacement[] = [], area = { x0: -SIDE / 2 + 20, z0: -SIDE / 2 + 20, width: SIDE - 40, depth: SIDE - 40 };
  const pick = <T,>(of: readonly T[], roll: () => number) => of[Math.floor(roll() * of.length)];
  const free = (x: number, z: number, r: number) => washAt(x, z) < -r - 0.4;
  // The ridge: ledge over ledge along its flank, each facing down the slope.
  all.push(...strewScanned({ ...area, spacing: 5.2, seed: 3, at: (x, z, roll) => {
    const k = ridge(x, z), e = 1.2, gx = heightAt(x + e, z) - heightAt(x - e, z), gz = heightAt(x, z + e) - heightAt(x, z - e), steep = Math.hypot(gx, gz) / (2 * e);
    if (k < 0.18 || steep < 0.14 || !free(x, z, 2.6) || roll() > 0.4 + 0.6 * k) return null;
    const yaw = Math.atan2(-gz, -gx) + Math.PI / 2 + (roll() - 0.5) * 0.7, scale = 1.05 + 1.15 * roll() * k;
    return scannedGroup({ x, z, main: pick(LEDGES, roll), scale, yaw, moss: 0, beside: BOULDERS, crumbs: CRUMBS, count: [Math.floor(roll() * 3), 2 + Math.floor(roll() * 4)], roll });
  } }));
  for (const [x, z, scale, yaw] of TOWERS) all.push({ x, z, asset: R.sandstoneHoodoo, scale, yaw, seed: yaw / 7, moss: 0, follow: 0.1 });
  // Out on the flat a boulder here and there, thicker toward the ridge.
  all.push(...strewScanned({ ...area, spacing: 10, seed: 8, at: (x, z, roll) => {
    if (roll() > 0.1 + 0.5 * smooth(0.02, 0.3, ridge(x, z)) || !free(x, z, 1.8) || flow(x, z) > -5) return null;
    return scannedGroup({ x, z, main: pick(BOULDERS, roll), scale: 0.4 + 0.95 * roll() ** 1.6, moss: 0, beside: BOULDERS, crumbs: CRUMBS, count: [Math.floor(roll() * 3), Math.floor(roll() * 5)], roll });
  } }));
  all.push(...strewScanned({ ...area, spacing: 3.2, seed: 14, at: (x, z, roll) => (roll() < 0.1 + 0.55 * smooth(0.05, 0.4, ridge(x, z)) && washAt(x, z) < 0 && flow(x, z) < -4 ? { x, z, asset: pick(CRUMBS, roll), scale: 0.7 + 0.8 * roll(), seed: roll(), moss: 0, sink: 0.02 * roll() } : null) }));
  // The black flow: columns shoulder to shoulder all along its wall, what has fallen from it at the foot, blown lumps on top.
  const roll = dice(77);
  // (A row at the foot of the wall, and one in its rim whose heads alone look out: seen from below, stone ends it and not earth.)
  for (const [deep, apart] of [[0.55, 2.35], [1.75, 2.1]]) for (let u = 0, last = [1e9, 0]; u < Math.PI * 2; u += 0.01) {
    let r = 30;
    while (r > 4 && flow(47 + Math.cos(u) * r, 34 + Math.sin(u) * r) < deep) r -= 0.1;
    const x = 47 + Math.cos(u) * r, z = 34 + Math.sin(u) * r, rim = deep > 1;
    if (Math.hypot(x - last[0], z - last[1]) < apart) continue;
    last = [x, z];
    // (The tall side of the picture's own group stands to the back, against the flow.)
    const scale = 1.32 + 0.34 * roll(), asset = R.basaltColumns;
    all.push({ x, z, asset, scale, yaw: u + Math.PI + 0.757 + (roll() - 0.5) * 0.7, seed: roll(), moss: 0, sink: rim ? asset.bounds.top * scale - 0.45 - 0.95 * roll() : 0.25 + 0.5 * roll(), follow: 0 });
    if (!rim) for (let k = 0; k < 4; k++) if (roll() < 0.6) {
      const d = r + 2.4 + 3.6 * roll() ** 1.6, b = u + (roll() - 0.5) * 0.2;
      all.push({ x: 47 + Math.cos(b) * d, z: 34 + Math.sin(b) * d, asset: pick(FALLEN, roll), scale: 0.6 + 0.6 * roll(), seed: roll(), moss: 0, sink: 0.05 });
    }
  }
  all.push(...strewScanned({ ...area, spacing: 4.4, seed: 21, at: (x, z, roll) => {
    if (flow(x, z) < 3.4 || roll() > 0.5) return null;
    return { x, z, asset: pick(LAVA, roll), scale: 0.6 + 0.9 * roll(), seed: roll(), moss: 0 };
  } }));
  all.push(...strewScanned({ ...area, spacing: 2, seed: 22, at: (x, z, roll) => (roll() < 0.6 * smooth(-7, -1, flow(x, z)) ? { x, z, asset: R.lavaCinders, scale: 0.8 + 0.6 * roll(), seed: roll(), moss: 0 } : null) }));
  return all;
}

// ---- Plants ----
const F = FLORA_SPECIES as Readonly<Record<string, FloraSpecies>>;
const PLANTS = ["saguaro", "barrelCactus", "pricklyPear", "agave", "agaveMast", "yucca", "brittlebush", "sagebrush", "tumbleweed"].map((id) => F[id]);
const row = (id: string) => PLANTS.findIndex((s) => s.id === id);
/** Slow patches, 0 to 1, each kind of plant its own. */
const patch = (s: FloraSiteSample, k: number, size = 1) => clamp01(0.5 + 1.1 * Math.sin((s.x * 0.13 + k * 2.1) / size + 1.4 * Math.sin((s.z * 0.1 + k) / size)) * Math.sin((s.z * 0.15 - k * 1.3) / size + 1.2 * Math.sin((s.x * 0.08 - k) / size)));

const GROUNDS: PlaceGrounds = {
  file: "grove/desert.grounds",
  of: [
    { recipe: sand, seed: 3 },
    { recipe: pavement, seed: 5 },
    { recipe: rubble, seed: 7 },
    { recipe: mud, seed: 2 },
    { recipe: cinders, seed: 4 },
  ],
};

export const DESERT_LAND: PlaceOf = {
  side: SIDE, cell: 0.75, far: 1250, heightAt, pathAt: washAt, landShades: true,
  marksAt: (x, z, site) => [Math.max(smooth(0.12, 0.5, ridge(x, z)), site.halo(x, z)), smooth(-5, 0, flow(x, z)), smooth(0.3, 0.75, Math.sin(x * 0.21 + 1.3 * Math.sin(z * 0.09)) * Math.sin(z * 0.085 + 0.8)) * smooth(0.6, 2, washAt(x, z))],
  grounds: GROUNDS,
  lies: ({ field, marks, wide, small, outside, up }) => {
    const rag = wide.r.sub(0.5).add(small.g.sub(0.5).mul(0.5)), inner = float(1).sub(outside);
    const bed = smoothstep(-0.7, 0.5, field.g.add(rag.mul(1.4))).mul(inner), rock = smoothstep(0.2, 0.7, marks.x.add(rag.mul(0.7))).mul(inner).toVar(), lava = smoothstep(0.25, 0.65, marks.y.add(rag.mul(0.6))).mul(inner).toVar();
    const muddy = smoothstep(0.35, 0.6, marks.z.add(rag.mul(0.5))).mul(bed), drift = smoothstep(0.55, 0.75, wide.b.mul(0.7).add(small.b.mul(0.3))), steep = smoothstep(0.94, 0.8, up.y);
    const flat = float(1).sub(bed).mul(float(1).sub(lava));
    return [max(bed.mul(float(1).sub(muddy.mul(0.9))), drift.mul(flat).mul(0.75)), flat.mul(float(1).sub(rock.mul(0.6))), max(rock, steep.mul(0.8)).mul(float(1).sub(lava)).mul(float(1).sub(bed.mul(0.7))), muddy, lava];
  },
  // (The flow's wall looks at the river bed, to the west.)
  laidAt: (xz) => vec2(xz.x.add(smoothstep(0, 1.6, float(13.5).add(sin(xz.y.mul(0.21)).mul(1.6)).add(sin(xz.y.mul(0.47).add(1)).mul(0.9)).sub(length(vec2(xz.x.sub(47).mul(0.92), xz.y.sub(34).mul(0.78))))).mul(3.9)), xz.y) as unknown as THREE.Node<"vec2">,
  tone: ({ xz, outside, noise }) => {
    const far = texture(noise, xz.div(117)), mid = texture(noise, vec2(xz.x.add(xz.y), xz.x.sub(xz.y)).div(29)), dots = texture(noise, xz.div(6.7)), more = texture(noise, xz.div(2.9));
    // (Past the last planted bush the ground goes on being bushy, as dots.)
    const bushes = smoothstep(0.6, 0.68, dots.r.mul(0.65).add(more.g.mul(0.35)).add(far.b.sub(0.5).mul(0.16))).mul(outside.mul(0.85));
    return mix(mix(vec3(0.86, 0.8, 0.76), vec3(1.12, 1.1, 1.06), far.r.mul(0.6).add(mid.g.mul(0.4))), vec3(0.3, 0.52, 0.34), bushes) as unknown as THREE.Node<"vec3">;
  },
  stones: { assets: Object.values(R), half: SIDE / 2 - 12, lay: layStones, moss: 0, lichen: 0.15 },
  // (What has broken off the red rock, thickest under it, and along the banks where the last flood left it; dry sticks with it.)
  litter: { kinds: ["pebbles", "twigs"], rock: [[0.19, 0.075, 0.042], [0.44, 0.23, 0.125]], lies: ({ field, marks, small, wide }) => {
    const drift = small.r.mul(0.7).add(wide.b.mul(0.7)), dry = float(1).sub(smoothstep(0.1, 0.5, marks.y)), bank = smoothstep(-2.4, -0.4, field.g).mul(float(1).sub(smoothstep(-0.2, 1, field.g)));
    return { pebbles: max(smoothstep(0.1, 0.7, marks.x).mul(0.6), max(bank.mul(0.5), float(0.16))).mul(drift).mul(dry), twigs: bank.mul(0.22).add(0.03).mul(drift).mul(dry) };
  } },
  plants: {
    species: PLANTS, half: 150, most: 26000, seed: 12, posts: { saguaro: 0.24, yucca: 0.12 },
    rules: (site) => {
      const soil = (s: FloraSiteSample) => (washAt(s.x, s.z) < -0.7 && !site.onRock(s.x, s.z) ? 1 : 0), lava = (s: FloraSiteSample) => smooth(-3, 0.5, flow(s.x, s.z)), rock = (s: FloraSiteSample) => Math.max(smooth(0.08, 0.4, ridge(s.x, s.z)), site.halo(s.x, s.z));
      /** Along the banks, from the edge to six metres out. */
      const bank = (s: FloraSiteSample) => { const w = -washAt(s.x, s.z); return clamp01((w - 0.5) / 0.7) * clamp01((7 - w) / 4); };
      return [
        { speciesIndex: row("saguaro"), spacing: 7.5, colonyRadius: 20, scaleRange: [0.42, 1.3], suitability: (s) => (washAt(s.x, s.z) < -2.2 ? soil(s) * (0.22 + 0.5 * rock(s)) * (1 - lava(s)) : 0) },
        { speciesIndex: row("barrelCactus"), spacing: 2.6, colonyRadius: 6, scaleRange: [0.5, 1.35], suitability: (s) => soil(s) * (0.05 + 0.34 * rock(s)) },
        { speciesIndex: row("pricklyPear"), spacing: 2.8, colonyRadius: 9, scaleRange: [0.6, 1.4], suitability: (s) => soil(s) * (0.1 + 0.4 * patch(s, 3)) * (1 - 0.6 * lava(s)) },
        { speciesIndex: row("agave"), spacing: 2.6, colonyRadius: 7, scaleRange: [0.45, 1.2], suitability: (s) => soil(s) * (0.04 + 0.42 * rock(s) * patch(s, 5)) },
        { speciesIndex: row("agaveMast"), spacing: 9, colonyRadius: 12, scaleRange: [0.8, 1.15], suitability: (s) => soil(s) * 0.4 * rock(s) },
        { speciesIndex: row("yucca"), spacing: 4.6, colonyRadius: 12, scaleRange: [0.5, 1.2], suitability: (s) => soil(s) * (0.08 + 0.26 * patch(s, 7)) * (1 - rock(s) * 0.6) },
        { speciesIndex: row("brittlebush"), spacing: 1.15, colonyRadius: 6, scaleRange: [0.6, 1.25], suitability: (s) => soil(s) * (bank(s) * (0.08 + 0.92 * patch(s, 1) ** 1.5) + 0.4 * rock(s) * patch(s, 2) + 0.05) },
        { speciesIndex: row("sagebrush"), spacing: 1.7, colonyRadius: 14, scaleRange: [0.5, 1.2], suitability: (s) => soil(s) * (0.1 + 0.5 * patch(s, 9, 1.6)) * (1 - rock(s) * 0.7) * (1 - 0.8 * lava(s)) },
        { speciesIndex: row("tumbleweed"), spacing: 6, colonyRadius: 4, scaleRange: [0.6, 1.2], suitability: (s) => (site.onRock(s.x, s.z) ? 0 : 0.2 * smooth(-3, 0, washAt(s.x, s.z)) + 0.25 * site.halo(s.x, s.z)) },
      ];
    },
  },
  air: { turbidity: 3, hazeDensity: 0.55, hazeScaleHeight: 120 },
  skyline: (o) => createMesas(o, MESAS, heightAt, [0.36, 0.165, 0.09]),
};

export const DESERT: Place = {
  says: "A dry river bed between red rocks and tall cacti, buttes at the end of the valley",
  where: { latitude: 33, turn: -29, sun: [1.02, 1, 0.96], shade: [1.1, 1, 0.92], beams: 0.35, mist: 0, eye: 0.74 },
  opens: { clock: 18.45, date: 130 },
  day: [5.2, 20.6],
  year: [40, 340],
  clouds: { cover: 0.5, seed: 12, land: [0.36, 0.24, 0.15] },
  wind: new THREE.Vector3(0.8, -0.6, 2.2),
  views: [[4, 26, -4, -30, 1], [-20, 4, -40, -18, 6], [6, -8, -2, -60, 4], [27, 26, 46, 37, 4], [-25, 8, 6, -60, -3], [10, 60, 30, 0, 3]],
  heightAt,
  grounds: GROUNDS,
  dry: (x, z) => Math.max(Math.abs(x), Math.abs(z)) < SIDE / 2 - 60,
  make: (renderer, clouds, first, telling) => makePlace(DESERT_LAND, renderer, clouds, DESERT.wind, first, telling),
};
