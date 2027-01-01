// The work a set of trees can hand to a worker (workers.ts, growWorker.ts), or do on the page where there is no
// worker: growing a variant and baking its box of light, and drawing or laying the palms' atlas. The same code
// either way, so what a worker makes is what the page would have made, number for number. Each keeps what it
// made between visits (store.ts) when asked to, and takes what was kept.
//
// Plain arithmetic, no three.

import { type ClumpFarLightInput, packClumpFarTwigsVariant } from "./canopy.ts";
import { decode } from "./decode.ts";
import { type Pieces, aloneAt, splitNearWoodPieces, tierShapesOf, woodPieces } from "./geometry.ts";
import { growTree } from "./grow.ts";
import { type LightVolume, bakeLight } from "./light.ts";
import { ALPHA_CUT, type Pixels, coverageMips } from "./mips.ts";
import { PALM_CELL } from "./palm.ts";
import { PALM_ATLAS, PALM_ATLAS_CELL, drawnPalmAtlas, emptyPalmAtlas, finishCell, layPicture, layPictureRows, layStarburst, placeBand, starburstRows } from "./palmAtlas.ts";
import { type LeafSet } from "./scans.ts";
import { buildTreeBoneRig } from "./skeletonRig.ts";
import { type TreeSpecies } from "./species.ts";
import { type Stand } from "./stand.ts";
import { keyText, storeDb, storedGet, storedGetMany, storedPut } from "./store.ts";
import { type CambiumGrowthOptions, growCambiumTree } from "./cambium.ts";
import { growSeasonalTree } from "./seasonal.ts";
import { type SeasonalGrowthOptions } from "./seasonal/types.ts";
import { CAMBIUM_GROWTH_RECIPE, REAL_WOOD_RECIPE, WOOD_RECIPE, type GrownTree, type TreeGrowthModel, type TreeSize } from "./tree.ts";

/** A variant's growth arguments. */
export interface GrowArgs {
  species: TreeSpecies;
  size: TreeSize;
  seed: number;
  stand?: Stand;
  opts: { singleStem?: boolean; footStems?: number };
  growthModel?: TreeGrowthModel;
  seasonal?: SeasonalGrowthOptions;
  cambium?: CambiumGrowthOptions;
}

/** A variant's wood at each distance, built alone at its number (geometry.ts `joinPieces` lays them together). */
export interface VariantWood {
  upper: Pieces;
  footClose: Pieces;
  footFar: Pieces;
  mid: Pieces;
  far: Pieces;
  /** Optional packed clump far-leaf twigs (`count * 20` floats) precomputed in workers when `farMode === "leaves"`. */
  farTwigs?: Float32Array;
  /** `maxBones` used to pack `farTwigs` (guards cached results against mismatched bone budgets). */
  farMaxBones?: number;
}

/** A variant grown, its box of light (light.ts), and its wood where asked for. */
export interface GrownVariant {
  grown: GrownTree;
  volume: LightVolume;
  wood?: VariantWood;
}

/** Which variant a job's is among them all, whether trees grow their own roots, and whether they are drawn in the realistic look (`tierShapesOf`): what its wood is built for. */
export interface WoodFor {
  v: number;
  ownRoots: boolean;
  real: boolean;
}

/** A palm atlas's mips (`coverageMips`) and its cells' mean colours (linear). */
export interface PalmMips {
  levels: Pixels[];
  means: [number, number, number][];
}

/** One of the palms' pictures, to lay in its cell: its leaf sheet, its colour's URL, and how it is laid. */
export interface LaidPicture {
  set: LeafSet;
  url: string;
  fan?: number;
  mirror?: boolean;
}

/** A band of a cell's rows laid (palmAtlas.ts `layPictureRows`): which cell, from which row, and the texels. */
export interface PalmBand {
  cell: number;
  j0: number;
  data: Uint8Array;
}

/** Rows of the far fans' starburst worked out (palmAtlas.ts `starburstRows`): from which row, and their alpha. */
export interface StarRows {
  j0: number;
  alpha: Uint8Array;
}

/** What the palms' atlas is put together from (`palmAtlas`): its pictures' bands, and its starburst's rows. */
export type PalmPiece = PalmBand | StarRows;

/**
 * Whether to keep what a job makes between visits: `true`, and take what was kept for it if there is any; `"put"`,
 * keep it, none having been kept (looked for beforehand, `keptAll`: a look waits for every keeping before it).
 */
export type Keep = boolean | "put";

/**
 * A piece of work, and whether to keep what it makes (`keep`). The palms' pictures are laid whole (`laidPalms`, on
 * the page), or in bands side by side (`palmBand`, a worker each), the far fans' starburst in rows beside them
 * (`starRows`), all put together after (`palmAtlas`, in the worker they are handed to), the same atlas either way. `kept`: what was kept for a job, if anything, without doing it; `keptAll`, for each of several.
 * `wood`: the wood of a tree already grown (a cooked pack's), built as its growing would have built it.
 */
export type Job =
  | { kind: "grow"; args: GrowArgs; lai: number; wood?: WoodFor; farMaxBones?: number; keep: Keep }
  | { kind: "wood"; grown: GrownTree; wood: WoodFor; farLight?: ClumpFarLightInput & { maxBones: number }; keep: false }
  | { kind: "drawnPalms"; keep: Keep }
  | { kind: "laidPalms"; pictures: LaidPicture[]; keep: Keep }
  | { kind: "palmBand"; picture: LaidPicture; cell: number; j0: number; j1: number; keep: false }
  | { kind: "starRows"; j0: number; j1: number; keep: false }
  | { kind: "palmAtlas"; pictures: LaidPicture[]; pieces: PalmPiece[]; keep: Keep }
  | { kind: "kept"; of: Job; keep: false }
  | { kind: "keptAll"; of: Job[]; keep: false };

/** The bands the palms' pictures are laid in, side by side: each cell's rows in runs of `PALM_BAND_ROWS`. */
export const PALM_BAND_ROWS = 256;
export function palmBands(pictures: readonly LaidPicture[]): { picture: LaidPicture; cell: number; j0: number; j1: number }[] {
  return pictures.flatMap((picture, cell) => {
    const h = PALM_ATLAS.cells[cell].h;
    return Array.from({ length: Math.ceil(h / PALM_BAND_ROWS) }, (_, b) => ({ picture, cell, j0: b * PALM_BAND_ROWS, j1: Math.min(h, (b + 1) * PALM_BAND_ROWS) }));
  });
}

/** The rows the far fans' starburst is worked out in, side by side (`starRows`). */
export const STAR_ROWS = 128;
export function starRowsOf(): { j0: number; j1: number }[] {
  const h = PALM_ATLAS.cells[PALM_CELL.fanFar].h;
  return Array.from({ length: Math.ceil(h / STAR_ROWS) }, (_, k) => ({ j0: k * STAR_ROWS, j1: Math.min(h, (k + 1) * STAR_ROWS) }));
}

/**
 * The atlas from its pictures' bands (`palmBand`), in any order: each cell's put in place and finished, then the far
 * fans' starburst, from its rows (`starRows`) where they are among the pieces, else worked out here.
 */
export function palmAtlasOf(pictures: readonly LaidPicture[], pieces: readonly PalmPiece[]): PalmMips {
  const out = emptyPalmAtlas();
  const far = PALM_ATLAS.cells[PALM_CELL.fanFar];
  let alpha: Uint8Array | undefined;
  for (const p of pieces) {
    if ("data" in p) placeBand(out, p.cell, p.j0, p.data);
    else (alpha ??= new Uint8Array(far.w * far.h)).set(p.alpha, p.j0 * far.w);
  }
  const means = pictures.map((_, cell) => finishCell(out, cell));
  means.push(layStarburst(out, PALM_CELL.fanFar, PALM_CELL.fan, alpha));
  return { levels: coverageMips(out, PALM_ATLAS_CELL, ALPHA_CUT, 0), means };
}

/** Dispatch a variant's growth across `classic`, `seasonal`, and `cambium` models without touching `three`. */
export function growByModel(args: GrowArgs): GrownTree {
  const model = args.growthModel ?? "classic";
  if (model === "cambium") {
    return growCambiumTree(args.species, args.size, args.seed, args.stand, {
      ...args.opts,
      ...args.cambium,
    });
  }
  if (model === "seasonal") {
    const isSeasonalCrownPine = args.species.architecture === "broadleaf" && args.species.leafKind === "pine";
    const seasonalOpts: SeasonalGrowthOptions = args.seasonal
      ? { ...args.opts, ...(isSeasonalCrownPine ? { pineBuds: "competing", pineFoliage: "boughs" } : {}), ...args.seasonal }
      : isSeasonalCrownPine
        ? { ...args.opts, pineBuds: "competing", pineFoliage: "boughs" }
        : args.opts;
    return growSeasonalTree(args.species, args.size, args.seed, args.stand, seasonalOpts);
  }
  return growTree(args.species, args.size, args.seed, args.stand, args.opts);
}

/** A variant grown and its light baked, as `createTrees` grows and bakes it; and its wood built, where asked for. */
export function growVariantWith(args: GrowArgs, lai: number, wood?: WoodFor, farMaxBones?: number): GrownVariant {
  const grown = growByModel(args);
  const volume = bakeLight(grown, { lai });
  if (!wood) return { grown, volume };
  const built = variantWoodOf(grown, wood);
  if (farMaxBones && !grown.palm && grown.clumps.count > 0) {
    const rig = buildTreeBoneRig(grown, { maxBones: farMaxBones });
    built.farTwigs = packClumpFarTwigsVariant(grown, rig, volume, wood.v);
    built.farMaxBones = farMaxBones;
  }
  return { grown, volume, wood: built };
}

/** A grown variant's wood at each distance, built alone at its number. */
export function variantWoodOf(grown: GrownTree, wood: WoodFor, farLight?: ClumpFarLightInput & { maxBones: number }): VariantWood {
  const alone = aloneAt(grown, wood.v);
  const shapes = tierShapesOf(wood.real);
  const near = splitNearWoodPieces(alone, shapes[0], wood.ownRoots);
  const out: VariantWood = { ...near, mid: woodPieces(alone, shapes[1], wood.ownRoots, false), far: woodPieces(alone, shapes[2], wood.ownRoots, false) };
  if (farLight && !grown.palm && grown.clumps.count > 0) {
    const rig = buildTreeBoneRig(grown, { maxBones: farLight.maxBones });
    out.farTwigs = packClumpFarTwigsVariant(grown, rig, farLight, wood.v);
    out.farMaxBones = farLight.maxBones;
  }
  return out;
}

/**
 * `value` with every typed array in a buffer of its own. A cooked pack's trees are views of the one file: posted as
 * they are, each message would carry the whole file, and a job handed on to another worker would take the buffer
 * from under the jobs left behind.
 */
export function withOwnBuffers<T>(value: T): T {
  if (ArrayBuffer.isView(value)) return (value as unknown as Float32Array).slice() as unknown as T;
  if (Array.isArray(value)) return value.map((v) => withOwnBuffers(v)) as unknown as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withOwnBuffers(v)])) as T;
  return value;
}

/** The palms' atlas drawn by arithmetic (palmAtlas.ts `drawnPalmAtlas`), with its mips. */
export function drawnPalmMipsOf(): PalmMips {
  const d = drawnPalmAtlas();
  return { levels: coverageMips(d.px, PALM_ATLAS_CELL, ALPHA_CUT, 0), means: d.means };
}

/**
 * The palms' pictures laid in their atlas (`layPicture`), in their cells' order, then the far fans' starburst in
 * the colours of the near fan's picture; with its mips. `albedoOf` fetches a picture's texels; `between`, where
 * given, is awaited after each picture is laid (the page's turn, on the page).
 */
export async function laidPalmMipsOf(pictures: readonly LaidPicture[], albedoOf: (pic: LaidPicture) => Promise<Pixels>, between?: () => Promise<void>): Promise<PalmMips> {
  // (All asked for at once: a picture's fetching need not wait for the one before it to be laid.)
  const albedos = pictures.map((p) => albedoOf(p));
  // (One that fails is not left unhandled while those before it are laid: the loop's await takes it up.)
  for (const a of albedos) a.catch(() => {});
  const out = emptyPalmAtlas();
  const means: [number, number, number][] = [];
  for (const [cell, pic] of pictures.entries()) {
    means.push(layPicture(out, cell, { set: pic.set, albedo: await albedos[cell] }, pic.fan, pic.mirror));
    if (between) await between();
  }
  means.push(layStarburst(out, PALM_CELL.fanFar, PALM_CELL.fan));
  return { levels: coverageMips(out, PALM_ATLAS_CELL, ALPHA_CUT, 0), means };
}

/**
 * The last pictures a worker decoded, by URL: the bands of a cell (and two cells laying one picture) decode it
 * once. A couple kept, no more: each is a few megabytes, and a phone has six workers.
 */
const recent: [string, Promise<Pixels>][] = [];
function decodedRecently(url: string): Promise<Pixels> {
  const hit = recent.find(([u]) => u === url);
  if (hit) return hit[1];
  const p = decode(url);
  recent.unshift([url, p]);
  recent.length = Math.min(recent.length, 2);
  p.catch(() => {
    const i = recent.findIndex(([, q]) => q === p);
    if (i >= 0) recent.splice(i, 1);
  });
  return p;
}

/** Each picture's texels fetched once (two cells may lay one picture), by `decode`. */
function decodedOnce(): (pic: LaidPicture) => Promise<Pixels> {
  const seen = new Map<string, Promise<Pixels>>();
  return (pic) => {
    let p = seen.get(pic.url);
    if (!p) seen.set(pic.url, (p = decode(pic.url)));
    return p;
  };
}

/** What makes a job's result what it is: its key in the store, whole (store.ts `keyText`). */
function keyOf(job: Job): string {
  if (job.kind === "grow") return keyText({ args: job.args, lai: job.lai, wood: job.wood ? { ...job.wood, recipe: job.wood.real ? REAL_WOOD_RECIPE : WOOD_RECIPE } : null, growth: job.args.growthModel === "cambium" ? CAMBIUM_GROWTH_RECIPE : null });
  if (job.kind === "drawnPalms") return "drawn";
  if (job.kind === "laidPalms" || job.kind === "palmAtlas") return keyText(job.pictures);
  return "";
}

/** The kind a job's result is kept under: an atlas laid in bands is the atlas laid whole. */
function keptAs(job: Job): string {
  return job.kind === "palmAtlas" ? "laidPalms" : job.kind;
}

/**
 * Do a job: take what was kept for it if asked to keep (`keep`) and there is any, else make it, and keep it so.
 * `albedoOf` and `between` as `laidPalmMipsOf` takes them (by default each picture fetched and decoded here).
 */
export async function runJob(job: Job, here?: { albedoOf?: (pic: LaidPicture) => Promise<Pixels>; between?: () => Promise<void> }): Promise<GrownVariant | VariantWood | PalmMips | PalmPiece | (GrownVariant | PalmMips | null)[] | null> {
  if (job.kind === "kept") return (await storedGet<GrownVariant | PalmMips>(keptAs(job.of), keyOf(job.of))) ?? null;
  if (job.kind === "keptAll") return (await storedGetMany<GrownVariant | PalmMips>(job.of.map((j) => [keptAs(j), keyOf(j)] as const))).map((v) => v ?? null);
  if (job.kind === "palmBand") {
    const albedo = await decodedRecently(job.picture.url);
    return { cell: job.cell, j0: job.j0, data: layPictureRows(job.cell, { set: job.picture.set, albedo }, job.picture.fan, !!job.picture.mirror, job.j0, job.j1) };
  }
  if (job.kind === "wood") return variantWoodOf(job.grown, job.wood, job.farLight);
  if (job.kind === "starRows") return { j0: job.j0, alpha: starburstRows(PALM_CELL.fanFar, job.j0, job.j1) };
  const key = job.keep ? keyOf(job) : null;
  if (key !== null && job.keep === true) {
    const kept = await storedGet<GrownVariant | PalmMips>(keptAs(job), key);
    if (kept) return kept;
  }
  const value =
    job.kind === "grow"
      ? growVariantWith(job.args, job.lai, job.wood, job.farMaxBones)
      : job.kind === "drawnPalms"
        ? drawnPalmMipsOf()
        : job.kind === "palmAtlas"
          ? palmAtlasOf(job.pictures, job.pieces)
          : await laidPalmMipsOf(job.pictures, here?.albedoOf ?? decodedOnce(), here?.between);
  if (key !== null) {
    const db = await storeDb();
    // (Copied into the store as it is put, so its buffers may be handed on at once.)
    if (db) {
      const put = storedPut(keptAs(job), key, value, db).catch(() => {});
      keeping.add(put);
      void put.finally(() => keeping.delete(put));
    }
  }
  return value;
}

/** What `runJob` is keeping in the store and has not yet kept. */
const keeping = new Set<Promise<unknown>>();

/** Once what `runJob` was keeping in the store, when this was asked, is kept (or failed): a worker closes then. */
export async function keptAllMade(): Promise<void> {
  await Promise.allSettled([...keeping]);
}

/** Keep what a job made, from wherever it was made (here): as `runJob` keeps it, with `keep`. */
export async function keepMade(job: Job, value: unknown): Promise<void> {
  const db = await storeDb();
  if (db) await storedPut(keptAs(job), keyOf(job), value, db);
}

/**
 * Something made once a page for whoever asks for it (the palms' pictures laid), and kept between visits if any of
 * them wants it kept. Whether to keep it is asked as late as it can be (`keepNow`, as the job that would keep it is
 * asked for: a later asker's wish still counts); wished after that, or after it was made, it is kept here
 * (`keepLater`), once.
 */
export class MadeOnce<T> {
  readonly promise: Promise<T>;
  done?: T;
  private wanted: boolean;
  /** Whether the job that makes it was asked to keep it (as `keepNow` last answered). */
  private keeping = false;
  private keptLater = false;
  private readonly keepLater: (made: T) => unknown;
  constructor(keep: boolean, make: (keepNow: () => boolean) => Promise<T>, keepLater: (made: T) => unknown) {
    this.wanted = keep;
    this.keepLater = keepLater;
    this.promise = make(() => (this.keeping = this.wanted)).then((v) => {
      this.done = v;
      this.keepIfLate();
      return v;
    });
  }
  /** Another asker: kept too if it wants it kept. */
  want(keep: boolean): void {
    if (!keep || this.wanted) return;
    this.wanted = true;
    if (this.done !== undefined) this.keepIfLate();
  }
  private keepIfLate(): void {
    if (!this.wanted || this.keeping || this.keptLater) return;
    this.keptLater = true;
    void Promise.resolve()
      .then(() => this.keepLater(this.done as T))
      .catch(() => {});
  }
}

/** Every buffer a value holds in its typed arrays, once each: what a worker hands back without copying. */
export function buffersOf(value: unknown, into: Set<ArrayBuffer> = new Set()): ArrayBuffer[] {
  if (ArrayBuffer.isView(value)) {
    if (value.buffer instanceof ArrayBuffer) into.add(value.buffer);
  } else if (Array.isArray(value)) {
    for (const v of value) buffersOf(v, into);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value)) buffersOf(v, into);
  }
  return [...into];
}
