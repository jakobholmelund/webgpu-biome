// What lies where on the ferns' picture sheets, and how a frond's leaflets are set along it. Plain numbers with no
// imports: the geometry (`ferns.ts`), the picture loader (`fernPictures.ts`) and the script that puts the sheets
// together (`packages/biome/tools/scans/ferns.mjs`) all read it, so the whole fronds drawn far off are the very fronds
// that stand close by leaflet by leaflet.

/** One picture on a sheet, 0..1, y up. What it shows lies along x: its foot at the left end, its midrib at half height. */
export interface FernCell {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export type FernSheetId = "lady" | "bracken" | "sword" | "royal" | "hart";
export const FERN_SHEET_IDS: readonly FernSheetId[] = ["lady", "bracken", "sword", "royal", "hart"];
/** Side of a sheet in texels, and the empty margin inside each cell's two ends (in sheet units). */
export const FERN_SHEET_SIZE = 1024;
export const FERN_CELL_PAD = 6 / FERN_SHEET_SIZE;

export interface FernSheet {
  readonly id: FernSheetId;
  /** Green pictures. The withered twin of each lies `dead` away from it. */
  readonly cells: Readonly<Record<string, FernCell>>;
  readonly dead: readonly [number, number];
}

const row = (y: number, h: number, w = 0.5): FernCell => ({ x: 0, y, w, h });

export const FERN_SHEETS: Readonly<Record<FernSheetId, FernSheet>> = {
  lady: { id: "lady", dead: [0.5, 0], cells: { a: row(0, 1 / 6), b: row(1 / 6, 1 / 6), c: row(2 / 6, 1 / 6), frond0: row(0.5, 0.25), frond1: row(0.75, 0.25) } },
  bracken: { id: "bracken", dead: [0.5, 0], cells: { a: row(0, 0.125), b: row(0.125, 0.125), pinna: row(0.25, 0.25), blade: row(0.5, 0.5) } },
  sword: { id: "sword", dead: [0.5, 0], cells: { a: row(0, 0.125), b: row(0.125, 0.125), c: row(0.25, 0.125), d: row(0.375, 0.125), frond0: row(0.5, 0.25), frond1: row(0.75, 0.25) } },
  royal: { id: "royal", dead: [0.5, 0], cells: { a: row(0, 0.25), fertile: row(0.25, 0.25), frond0: row(0.5, 0.25), frond1: row(0.75, 0.25) } },
  hart: { id: "hart", dead: [0, 0.5], cells: { a: row(0, 0.25, 1), b: row(0.25, 0.25, 1) } },
};

/** One leaflet on a stalk: where (0 foot..1 tip), which side, how long (share of the stalk's length), its angle from the stalk (rad). */
export interface FernSpot {
  t: number;
  side: 1 | -1;
  len: number;
  turn: number;
  /** Which of the sheet's leaflet pictures, and how wide against that picture's own proportions. */
  cell: string;
  wide: number;
  /** 0..1, its own chance, for tone, twist and droop. */
  luck: number;
}

const chance = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
};
const rise = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function pairs(n: number, from: number, to: number, crowd: number, seed: number, at: (q: number, luck: number, i: number) => Omit<FernSpot, "t" | "side" | "luck">, offset = 0.12): FernSpot[] {
  const out: FernSpot[] = [];
  for (let i = 0; i < n; i++) for (const side of [1, -1] as const) {
    // (Sub-opposite: the two of a pair never leave the stalk at quite the same place.)
    const luck = chance(seed * 31 + i * 7 + side * 3), x = Math.min(1, (i + (side > 0 ? 0 : offset * 2) + (luck - 0.5) * offset) / (n - 1));
    const q = Math.max(0, x * (1 + crowd) - crowd * x * x);
    out.push({ t: from + (to - from) * q, side, luck, ...at(q, luck, i) });
  }
  return out;
}

const DEG = Math.PI / 180;

/** A lance, widest a third up, narrowed again at the foot. `which` 0: lady fern, finely cut; 1: male fern, broader and coarser. */
export function ladySpots(which: number): FernSpot[] {
  const broad = which ? 0.172 : 0.158, low = which ? 0.4 : 0.52, widest = which ? 0.36 : 0.3;
  return pairs(which ? 21 : 22, 0.17, 0.965, 0.34, 11 + which, (q, luck) => {
    const up = low + (1 - low) * rise(-0.06, widest, q), down = q < widest ? 1 : 1 - ((q - widest) / (1 - widest)) ** 1.55;
    return { len: broad * Math.max(0.09, up * down) * (0.93 + 0.14 * luck), turn: (92 - 30 * q ** 1.3) * DEG, cell: which ? (luck > 0.8 ? "c" : "b") : "a", wide: 1.06 - 0.1 * luck + 0.2 * q };
  });
}
/** The frond's own last bit, one leaflet picture on the end of the stalk. */
export const LADY_TIP = { from: 0.925, len: 0.075, cell: "a", wide: 0.8 };

/** Sword fern: narrow, once divided, near the same width for most of its length. */
export function swordSpots(which: number): FernSpot[] {
  return pairs(which ? 27 : 29, 0.12, 0.97, 0.3, 23 + which, (q, luck, i) => {
    const up = 0.62 + 0.38 * rise(-0.05, 0.26, q), down = q < 0.5 ? 1 : 1 - ((q - 0.5) / 0.5) ** 1.7;
    return { len: 0.128 * Math.max(0.12, up * down) * (0.95 + 0.1 * luck), turn: (86 - 34 * q ** 1.5) * DEG, cell: "abcd"[(i * 3 + which + (luck > 0.6 ? 1 : 0)) % 4], wide: 1.12 + 0.12 * luck };
  }, 0.2);
}
export const SWORD_TIP = { from: 0.955, len: 0.05, cell: "a", wide: 1.3 };

/** Royal fern: few wide-set side branches, each with its own rounded leaflets. */
export function royalSpots(which: number): FernSpot[] {
  return pairs(which ? 7 : 8, 0.3, 0.93, 0.24, 37 + which, (q, luck) => ({
    len: 0.235 * (0.8 + 0.2 * rise(0, 0.25, q)) * (1 - 0.62 * rise(0.35, 1.05, q)) * (0.94 + 0.12 * luck), turn: (74 - 26 * q) * DEG, cell: "a", wide: 0.92 + 0.12 * luck,
  }), 0.2);
}
export const ROYAL_TIP = { from: 0.9, len: 0.14, cell: "a", wide: 0.95 };

/** A bracken blade's side branches, from the fork (0) to its tip: the lowest pair is nearly as big as all the rest. */
export function brackenSpots(): FernSpot[] {
  return pairs(12, 0.02, 0.965, 0.42, 53, (q, luck) => ({
    len: 0.52 * Math.max(0.07, (1 - q) ** 0.98) * (0.94 + 0.12 * luck), turn: (74 - 18 * q) * DEG, cell: "pinna", wide: 0.95 - 0.12 * q,
  }), 0.08);
}
export const BRACKEN_TIP = { from: 0.94, len: 0.065, cell: "a", wide: 0.8 };

/** The leaflets along one of those branches. `n` pairs. */
export function brackenLeaflets(n: number, seed = 0): FernSpot[] {
  return pairs(n, 0.045, 0.955, 0.36, 71 + seed, (q, luck, i) => ({
    len: 0.225 * Math.max(0.16, (1 - q) ** 0.72) * (0.92 + 0.16 * luck), turn: (80 - 22 * q) * DEG, cell: (i + (luck > 0.7 ? 1 : 0)) % 2 ? "b" : "a", wide: 0.98 + 0.1 * luck + 0.35 * q,
  }), 0.16);
}
export const LEAFLET_TIP = { from: 0.92, len: 0.085, cell: "a", wide: 0.7 };
