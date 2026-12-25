// The grove's ground and trees, in plain numbers: read by the page (main.ts) and by the tool that grows its
// trees (tools/cook-grove.mjs). East is +x, south is +z, metres. The water stands at y = 0.

/** Side of the drawn ground (m), centred on the pond. */
export const SIDE = 384;
/** The low sun: from the west, a little to the south, 22 degrees up. Everything baked on the ground is for it. */
export const SUN: readonly [number, number, number] = (() => {
  const up = (22 * Math.PI) / 180, from = (252 * Math.PI) / 180;
  return [Math.sin(from) * Math.cos(up), Math.sin(up), -Math.cos(from) * Math.cos(up)];
})();

const bump = (x: number, z: number, cx: number, cz: number, rx: number, rz: number) => Math.exp(-(((x - cx) / rx) ** 2) - ((z - cz) / rz) ** 2);
const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** How far out from the pond's middle a place is: 1 on its shore line, before the ground's own rise. A long pond with a bay. */
export function shore(x: number, z: number): number {
  const a = Math.atan2(z + 4, x);
  const wobble = 1 + 0.10 * Math.sin(a * 2 + 0.6) + 0.07 * Math.sin(a * 3 - 1.1) + 0.03 * Math.sin(a * 7 + 0.4);
  return Math.hypot(x / 30, (z + 4) / 17) / wobble;
}

/** The ground (m). */
export function heightAt(x: number, z: number): number {
  const s = shore(x, z);
  const bed = -1.7 * (1 - smooth(0.2, 1.02, s));
  const bank = 1.15 * smooth(0.98, 1.5, s) + 0.9 * smooth(1.4, 3.2, s);
  const land =
    8.5 * bump(x, z, 44, -62, 34, 26) + // the pines' knoll
    5.0 * bump(x, z, -74, -58, 46, 34) +
    3.0 * bump(x, z, 78, 26, 40, 44) +
    2.2 * bump(x, z, -52, 58, 38, 30) +
    17 * smooth(88, 215, Math.hypot(x, z)) + // the bowl the grove lies in, so a walker never sees past the wood
    0.45 * Math.sin(x * 0.071 + 0.6) * Math.sin(z * 0.083 - 0.3) + 0.12 * Math.sin(x * 0.23 + z * 0.17);
  return bed + bank + land * smooth(1.05, 2.1, s);
}

/** The foot path: from the south bank round the west end of the pond and up toward the knoll. Points (x, z), eased between. */
const PATH: readonly (readonly [number, number])[] = [[34, 96], [22, 66], [8, 44], [-14, 30], [-38, 20], [-50, 0], [-44, -24], [-20, -40], [8, -46], [30, -52]];
export function pathAt(x: number, z: number): number {
  let d = Infinity;
  for (let i = 1; i < PATH.length; i++) {
    const [ax, az] = PATH[i - 1], [bx, bz] = PATH[i];
    const u = bx - ax, v = bz - az, t = Math.min(1, Math.max(0, ((x - ax) * u + (z - az) * v) / (u * u + v * v)));
    d = Math.min(d, Math.hypot(x - ax - u * t, z - az - v * t));
  }
  // (Metres in from its ragged edge: positive on it.)
  return 0.85 + 0.22 * Math.sin(x * 0.9 + z * 0.6) - d;
}

/** The species, by their names in webgpu-trees. A tree's `species` is its row here. */
export const SPECIES = ["Oak", "Silver birch", "Scots pine", "Weeping willow", "Hawthorn", "Beech", "Spruce", "Rowan", "Black alder", "Ash"] as const;
const [OAK, BIRCH, PINE, WILLOW, HAWTHORN, BEECH, SPRUCE, ROWAN, ALDER, ASH] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

/**
 * Pictures set otherwise than the library has them (`TreesOptions.scans`): the same for the page and the tool that
 * bakes its trees, or the page makes every mesh again. The hawthorn's own sprig is pictured in May blossom, which
 * leaves it pale yellow in July: plain leaves here.
 */
export const SCANS = {
  looks: {
    Hawthorn: { leaves: "elliptic", leafCm: 5, spray: "alternate", perSpray: 12, flowers: undefined, flowering: undefined },
  },
} as const;

export interface Shape { id: string; species: number; height: number; crownRadius: number; crownBase: number; trunkRadius: number; seed: number; ideal?: number }
/** The shapes that are grown (tools/cook-grove.mjs), drawn all the way to the ideal of their kind unless `ideal` says less: a birch's ideal closes to a dome of long even falls and reads as a willow, so they are left as they grow. Every tree of the grove is one of them, turned and a little scaled. */
export const SHAPES: readonly Shape[] = [
  { id: "oakOld", species: OAK, height: 17, crownRadius: 11, crownBase: 2.8, trunkRadius: 0.85, seed: 7 },
  { id: "oakRound", species: OAK, height: 14, crownRadius: 7.6, crownBase: 2.6, trunkRadius: 0.46, seed: 12 },
  { id: "oakTall", species: OAK, height: 19, crownRadius: 9.4, crownBase: 4.2, trunkRadius: 0.6, seed: 23 },
  { id: "birchWide", species: BIRCH, height: 16, crownRadius: 5, crownBase: 3.2, trunkRadius: 0.22, seed: 5, ideal: 0 },
  { id: "birchSlim", species: BIRCH, height: 13.5, crownRadius: 3.9, crownBase: 2.8, trunkRadius: 0.17, seed: 14, ideal: 0 },
  { id: "birchTall", species: BIRCH, height: 19, crownRadius: 5.4, crownBase: 4.6, trunkRadius: 0.27, seed: 31, ideal: 0 },
  { id: "pineWide", species: PINE, height: 17, crownRadius: 7.6, crownBase: 7.2, trunkRadius: 0.44, seed: 9 },
  { id: "pineLow", species: PINE, height: 14, crownRadius: 6.6, crownBase: 5, trunkRadius: 0.38, seed: 17 },
  { id: "pineTall", species: PINE, height: 21, crownRadius: 7, crownBase: 10.5, trunkRadius: 0.46, seed: 26 },
  { id: "willow", species: WILLOW, height: 12, crownRadius: 8.2, crownBase: 1.3, trunkRadius: 0.55, seed: 3 },
  { id: "thornWide", species: HAWTHORN, height: 5.2, crownRadius: 3.1, crownBase: 0.7, trunkRadius: 0.13, seed: 4 },
  { id: "thornLow", species: HAWTHORN, height: 5, crownRadius: 2.6, crownBase: 0.6, trunkRadius: 0.11, seed: 19 },
  { id: "beechOld", species: BEECH, height: 22, crownRadius: 9.2, crownBase: 5.2, trunkRadius: 0.62, seed: 8 },
  { id: "beechTall", species: BEECH, height: 24, crownRadius: 6.6, crownBase: 9, trunkRadius: 0.4, seed: 21 },
  { id: "beechYoung", species: BEECH, height: 6, crownRadius: 2.3, crownBase: 0.7, trunkRadius: 0.06, seed: 15 },
  { id: "spruceTall", species: SPRUCE, height: 25, crownRadius: 4, crownBase: 2.4, trunkRadius: 0.32, seed: 6 },
  { id: "spruceYoung", species: SPRUCE, height: 5.5, crownRadius: 1.7, crownBase: 0.2, trunkRadius: 0.07, seed: 13 },
  { id: "rowan", species: ROWAN, height: 7.5, crownRadius: 2.7, crownBase: 1.8, trunkRadius: 0.1, seed: 11 },
  { id: "alder", species: ALDER, height: 13, crownRadius: 3.8, crownBase: 2.4, trunkRadius: 0.2, seed: 10 },
  { id: "ash", species: ASH, height: 21, crownRadius: 7.4, crownBase: 6, trunkRadius: 0.4, seed: 16 },
  { id: "oakYoung", species: OAK, height: 5.5, crownRadius: 2.2, crownBase: 0.9, trunkRadius: 0.07, seed: 27 },
  { id: "birchYoung", species: BIRCH, height: 6.5, crownRadius: 1.7, crownBase: 1, trunkRadius: 0.06, seed: 33, ideal: 0 },
];

export interface Placed { x: number; y: number; z: number; shape: number; scale: number; yaw: number }

function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Trees set by hand, where a walker sees them close: [x, z, shape, scale, yaw]. */
const SET: readonly (readonly [number, number, string, number, number])[] = [
  // The old oak on the south-east bank, and two of its kind behind it.
  [27, 24, "oakOld", 1, 0.6], [55, 12, "oakRound", 1, 2.1], [62, 44, "oakTall", 0.95, 4.0],
  // Birches down the west bank, in two loose groups, and a pair across the water.
  [-37, 8, "birchWide", 1, 0.2], [-45, 13, "birchSlim", 1, 1.9], [-34, -14, "birchTall", 0.95, 3.3], [-39, -9, "birchSlim", 0.92, 5.1],
  [-58, 26, "birchWide", 0.95, 2.6], [-63, 16, "birchTall", 1, 0.9], [-2, -30, "birchWide", 0.96, 4.4], [4, -34, "birchSlim", 1.04, 1.2],
  // The willow at the water's west end of the north shore.
  [-21, -25, "willow", 1, 0.8],
  // Pines on the knoll.
  [36, -50, "pineWide", 1, 0.4], [47, -58, "pineTall", 1, 2.2], [56, -52, "pineLow", 1.05, 3.9], [42, -70, "pineTall", 0.95, 5.2],
  [60, -68, "pineWide", 1.04, 1.4], [30, -62, "pineLow", 0.95, 2.9], [70, -60, "pineTall", 1.02, 0.1],
];

/** Every tree: those set by hand, and the wood round the clearing, thicker the farther out. */
export function plant(): Placed[] {
  const out: Placed[] = [];
  const put = (x: number, z: number, id: string, scale: number, yaw: number) => {
    const shape = SHAPES.findIndex((s) => s.id === id);
    if (shape < 0) throw new Error(`no shape "${id}"`);
    out.push({ x, z, y: heightAt(x, z) - 0.04, shape, scale, yaw });
  };
  for (const [x, z, id, scale, yaw] of SET) put(x, z, id, scale, yaw);
  const rnd = random(20261225);
  for (let tries = 0; tries < 9000 && out.length < 340; tries++) {
    const a = rnd() * Math.PI * 2, r = 70 + Math.sqrt(rnd()) * 118;
    const x = Math.cos(a) * r * 1.06, z = Math.sin(a) * r;
    // (A gap to the south-west lets the low sun in over the water, and one to the south is where the path comes from.)
    const bearing = Math.atan2(x, -z);
    const gap = Math.max(bump(bearing, 0, -1.9, 0, 0.36, 1), bump(bearing, 0, 2.86, 0, 0.17, 1));
    if (rnd() > smooth(74, 128, r) * (1 - 0.94 * gap * (1 - smooth(140, 185, r)))) continue;
    if (Math.abs(x) > SIDE / 2 - 6 || Math.abs(z) > SIDE / 2 - 6 || shore(x, z) < 1.6 || pathAt(x, z) > -3) continue;
    // Pines hold the north-east, birches the west, oaks the rest, each straying into the next.
    const pines = smooth(-0.1, 0.7, Math.cos(bearing - 0.65)) * 0.8, birches = smooth(0, 0.8, Math.cos(bearing + 1.7)) * 0.62;
    const pick = rnd(), which = rnd();
    const id = pick < pines ? ["pineWide", "pineTall", "pineTall", "pineLow"][Math.floor(which * 4)]
      : pick < pines + birches ? ["birchWide", "birchTall", "birchSlim"][Math.floor(which * 3)]
      : ["oakRound", "oakTall", "oakTall"][Math.floor(which * 3)];
    const s = SHAPES.find((q) => q.id === id)!;
    if (out.some((t) => Math.hypot(t.x - x, t.z - z) < 0.62 * (SHAPES[t.shape].crownRadius + s.crownRadius))) continue;
    put(x, z, id, 0.86 + 0.28 * rnd(), rnd() * Math.PI * 2);
  }
  // Thorns fill the wood's edge and stand between the trunks, so it closes at eye height.
  for (let tries = 0, thorns = 0; tries < 9000 && thorns < 260; tries++) {
    const a = rnd() * Math.PI * 2, r = 66 + Math.sqrt(rnd()) * 100, x = Math.cos(a) * r * 1.06, z = Math.sin(a) * r;
    if (rnd() > 0.12 + 0.88 * smooth(84, 112, r) || Math.abs(x) > SIDE / 2 - 6 || Math.abs(z) > SIDE / 2 - 6 || pathAt(x, z) > -2.6) continue;
    if (out.some((t) => Math.hypot(t.x - x, t.z - z) < (SHAPES[t.shape].species === HAWTHORN ? 3.4 : 1.6))) continue;
    put(x, z, rnd() < 0.55 ? "thornWide" : "thornLow", 0.72 + 0.4 * rnd(), rnd() * Math.PI * 2);
    thorns++;
  }
  return out;
}
