// Binary cooked tree asset packs (`.ctrees`, magic `CTR1`).
//
// Pre-bakes Cambium/Seasonal/Classic procedural growth, radiative light volumes,
// near/mid/far wood & foliage meshes (already bone-rigged and FP16-quantized),
// and wind rigs into a single 4-byte-aligned binary buffer so game clients load
// 10/10 trees in < 40 ms with zero runtime tree simulation or meshing.
//
// Pure TypeScript / browser-safe (no Node built-ins) so runtime games and workers
// unpack views directly over fetched ArrayBuffers with zero-copy slicing.

import { encodeHalfBits, heldHalf } from "./half.ts";
import { type Pieces, type Range } from "./geometry.ts";
import { LIGHT_CELLS, type LightVolume, SIGMA_MAX, setQuantizedLight } from "./light.ts";
import { type Lobe } from "./lobes.ts";
import { type Pixels } from "./mips.ts";
import { type PalmCrown } from "./palm.ts";
import { type TreeBoneRig } from "./skeletonRig.ts";
import { type TreeSpecies } from "./species.ts";
import { type GrownTree, type Skeleton, type TreeGrafts, type TreeGrowthModel, type TreeSize } from "./tree.ts";
import { type TreeLook } from "./styles.ts";
import { type VariantWindRig } from "./wind.ts";
import { type GrowArgs } from "./work.ts";

export const COOKED_TREES_MAGIC = "CTR1";
export const COOKED_TREES_VERSION = 1;

const MAGIC_BYTES = [0x43, 0x54, 0x52, 0x31] as const;
const FLAG_HAS_GEOMETRY = 1 << 0;
const FLAG_HAS_PALM = 1 << 1;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/** Options controlling `cookTrees` output size vs load-speed tradeoff. */
export interface CookTreesOptions {
  /**
   * Include pre-meshed, bone-rigged, FP16-encoded GPU vertex/index buffers (`"instant"` mode, default `true`).
   * Set `false` for `"compact"` packs containing only `GrownTree` + quantized `LightVolume` (skips tree
   * growth and `bakeLight`, still runs local meshing).
   */
  includeGeometry?: boolean;
  /** Keep `TreeGrafts` arrays inside `GrownTree` even when `includeGeometry` is `true` (default `false` unless `bakedPineShoots` is active). */
  keepGrafts?: boolean;
  /** Override max bones per rig (`1..256`). Defaults to `options.maxBones ?? 64`. */
  maxBones?: number;
}

export interface CookedVariantEntry {
  key: string;
  speciesName: string;
  grown: GrownTree;
  volume: LightVolume;
}

export interface CookedGeometryData {
  look: TreeLook;
  ownRoots: boolean;
  maxBones: number;
  scansSig: string;
  vertices: "half" | "full";
  lobes: Lobe[][];
  boneRigs: TreeBoneRig[];
  windRigs: VariantWindRig[];
  packedRigs: Float32Array[];
  impBounds: { cx: number; cy: number; cz: number; radius: number }[];
  dabSets: Pieces[];
  sheetSets: Pieces[];
  strokeSets: Pieces[];
  frondSets: Pieces[];
  woodSets: Pieces[];
  footClose: Pieces;
  footFar: Pieces;
  lightAtlas?: { data: Uint8Array; width: number; height: number; depth: number; perColumn: number };
  placeholderMips?: Pixels[];
}

export interface CookedTreesPack {
  version: number;
  growthModel: TreeGrowthModel;
  variants: CookedVariantEntry[];
  geometry?: CookedGeometryData;
}

// Precomputed 256-entry LUTs reconstruct `LightVolume.sigma` & `sky` in ~0.2 ms for an entire forest.
const SIGMA_FROM_BYTE = Float32Array.from({ length: 256 }, (_, b) => {
  const u = b / 255;
  return u * u * SIGMA_MAX;
});
const SKY_FROM_BYTE = Float32Array.from({ length: 256 }, (_, b) => b / 255);

/** Check whether a byte buffer starts with the `CTR1` binary `.ctrees` header. */
export function isCookedTrees(input: ArrayBuffer | ArrayBufferView): boolean {
  const bytes =
    input instanceof ArrayBuffer
      ? new Uint8Array(input)
      : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  if (bytes.byteLength < 16) return false;
  return (
    bytes[0] === MAGIC_BYTES[0] &&
    bytes[1] === MAGIC_BYTES[1] &&
    bytes[2] === MAGIC_BYTES[2] &&
    bytes[3] === MAGIC_BYTES[3]
  );
}

function roundSig(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 1e5) / 1e5;
}

/** Canonical JSON value sanitizer so undefined/float noise never breaks key matching. */
function cleanValue(v: unknown): unknown {
  if (v === undefined || v === null) return null;
  if (typeof v === "number") return roundSig(v);
  if (typeof v === "boolean" || typeof v === "string") return v;
  if (Array.isArray(v)) return v.map(cleanValue);
  if (ArrayBuffer.isView(v)) {
    const arr = v as unknown as ArrayLike<number>;
    const out = new Array<number>(arr.length);
    for (let i = 0; i < arr.length; i++) out[i] = roundSig(arr[i]);
    return out;
  }
  if (typeof v === "object") {
    const obj = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(obj).sort()) {
      const val = obj[k];
      if (val !== undefined) out[k] = cleanValue(val);
    }
    return out;
  }
  return v;
}

/** Deterministic FNV-1a 64-bit hex digest (two independent 32-bit lanes) for compact variant keys. */
function hashStr64(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (c + i) & 0xffff;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}

const COSMETIC_SPECIES_KEYS = new Set([
  "latin",
  "regions",
  "crownRatio",
  "baseRatio",
  "heightRange",
  "leafColor",
  "leafColors",
  "autumnColors",
  "leafVariation",
  "treeVariation",
  "throughTint",
  "barkColor",
  "barkPale",
  "deadColor",
]);

function structuralSpeciesKey(sp: TreeSpecies): Record<string, unknown> {
  // Cosmetic surface palettes and ecological range metadata never alter geometry, light volumes, or bones.
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(sp).sort()) {
    if (COSMETIC_SPECIES_KEYS.has(k)) continue;
    const val = (sp as unknown as Record<string, unknown>)[k];
    if (val !== undefined) out[k] = cleanValue(val);
  }
  return out;
}

/**
 * Deterministic variant key hashing all structural growth, light-volume, and mesh inputs.
 * Ignores cosmetic leaf/bark colors so look-graded packs match on the Instant Fast Path.
 */
export function variantShapeKeyOf(args: GrowArgs, lai: number): string {
  const payload = JSON.stringify({
    v: COOKED_TREES_VERSION,
    model: args.growthModel ?? "classic",
    species: structuralSpeciesKey(args.species),
    size: cleanValue(args.size),
    seed: roundSig(args.seed),
    stand: args.stand ? cleanValue(args.stand) : null,
    opts: cleanValue(args.opts),
    seasonal: args.seasonal ? cleanValue(args.seasonal) : null,
    cambium: args.cambium ? cleanValue(args.cambium) : null,
    lai: roundSig(lai),
  });
  return hashStr64(payload);
}

/** Canonical signature for scan options that alter geometry/shoots/close organs. */
export function scansSigOf(
  scans:
    | false
    | {
        looks?: Readonly<Record<string, unknown>>;
        shootFoliage?: boolean;
        bakedPineShoots?: boolean | unknown;
      }
    | undefined,
  look: TreeLook,
  model: TreeGrowthModel,
): string {
  if (look !== "real") return look;
  if (scans === false) return "real:none";
  const shootFoliage = scans?.shootFoliage ?? (model === "seasonal" || model === "cambium");
  const baked = Boolean(scans?.bakedPineShoots);
  const looks = scans?.looks ? cleanValue(scans.looks) : null;
  return JSON.stringify({ real: true, shootFoliage, baked, looks });
}

/** Shallow-clone a `Pieces` wrapper so `letGoOfPieces` never mutates a cached `CookedTreesPack`. */
export function cloneCookedPieces(p: Pieces): Pieces {
  const attributes: Pieces["attributes"] = {};
  for (const [k, a] of Object.entries(p.attributes)) {
    attributes[k] = {
      array: a.array,
      size: a.size,
      ...(a.halfBits ? { halfBits: a.halfBits } : {}),
    };
  }
  return {
    attributes,
    index: p.index,
    ranges: p.ranges,
    ...(p.vertexNodes ? { vertexNodes: p.vertexNodes } : {}),
  };
}

// ---- Binary Packing & Unpacking ---------------------------------------------

interface SliceRef {
  /** Byte offset relative to the start of the aligned binary payload. */
  o: number;
  /** Byte length of this slice. */
  l: number;
}

interface ManifestSkeleton {
  count: number;
  x: SliceRef;
  y: SliceRef;
  z: SliceRef;
  radius: SliceRef;
  parent: SliceRef;
  order: SliceRef;
  limb: SliceRef;
  along: SliceRef;
}

interface ManifestClumps {
  count: number;
  x: SliceRef;
  y: SliceRef;
  z: SliceRef;
  radius: SliceRef;
  nx: SliceRef;
  ny: SliceRef;
  nz: SliceRef;
  node: SliceRef;
  depth: SliceRef;
  tx: SliceRef;
  ty: SliceRef;
  tz: SliceRef;
}

interface ManifestGrafts {
  count: number;
  node: SliceRef;
  x: SliceRef;
  y: SliceRef;
  z: SliceRef;
  dx: SliceRef;
  dy: SliceRef;
  dz: SliceRef;
  ux: SliceRef;
  uy: SliceRef;
  uz: SliceRef;
  scale: SliceRef;
  ethylene: SliceRef;
  sunVis: SliceRef;
  kind: SliceRef;
}

interface ManifestVariant {
  key: string;
  speciesName: string;
  grown: {
    size: TreeSize;
    skeleton: ManifestSkeleton;
    clumps: ManifestClumps;
    nodeState?: SliceRef;
    clumpEthylene?: SliceRef;
    grafts?: ManifestGrafts;
    forkSections?: "areaWeighted";
    joinedForks?: boolean;
    buttress?: number;
    habit?: { sprayHang?: number; pads?: number; clusters?: number };
    palm?: PalmCrown;
    leafArea?: number;
    clumpShare?: number;
    singleStem?: boolean;
  };
  volume: {
    nx: number;
    ny: number;
    nz: number;
    min: [number, number, number];
    size: [number, number, number];
    leafArea: number;
    woodShadow: number;
    sigmaQ: SliceRef;
    skyQ: SliceRef;
  };
}

interface ManifestAttr {
  tag: "f32" | "u16h";
  size: number;
  s: SliceRef;
}

interface ManifestPieces {
  attrs: Record<string, ManifestAttr>;
  idxTag: "u16" | "u32";
  idx: SliceRef;
  ranges: Range[];
}

interface ManifestBoneRig {
  count: number;
  rawNodeCount: number;
  maxDepth: number;
  workgroupBytes: number;
  totalSailArea: number;
  headX: SliceRef;
  headY: SliceRef;
  headZ: SliceRef;
  tailX: SliceRef;
  tailY: SliceRef;
  tailZ: SliceRef;
  parent: SliceRef;
  depth: SliceRef;
  order: SliceRef;
  radiusHead: SliceRef;
  radiusTail: SliceRef;
  length: SliceRef;
  sailArea: SliceRef;
  exposedSailArea: SliceRef;
  clumpCount: SliceRef;
  isTip: SliceRef;
  cpOffX: SliceRef;
  cpOffY: SliceRef;
  cpOffZ: SliceRef;
  nodeBone: SliceRef;
  nodeT: SliceRef;
  clumpBone: SliceRef;
  clumpT: SliceRef;
}

interface ManifestGeometry {
  look: TreeLook;
  ownRoots: boolean;
  maxBones: number;
  scansSig: string;
  vertices: "half" | "full";
  lobes: Lobe[][];
  windRigs: VariantWindRig[];
  packedRigs: SliceRef[];
  impBounds: { cx: number; cy: number; cz: number; radius: number }[];
  boneRigs: ManifestBoneRig[];
  dabSets: ManifestPieces[];
  sheetSets: ManifestPieces[];
  strokeSets: ManifestPieces[];
  frondSets: ManifestPieces[];
  woodSets: ManifestPieces[];
  footClose: ManifestPieces;
  footFar: ManifestPieces;
  lightAtlas?: { width: number; height: number; depth: number; perColumn: number; data: SliceRef };
  placeholderMips?: { width: number; height: number; data: SliceRef }[];
}

interface CtrManifest {
  v: number;
  growthModel: TreeGrowthModel;
  variants: ManifestVariant[];
  geometry?: ManifestGeometry;
}

const align4 = (n: number) => (n + 3) & ~3;

class BinaryWriter {
  private chunks: Uint8Array[] = [];
  private cursor = 0;

  push(view: ArrayBufferView): SliceRef {
    const byteLen = view.byteLength;
    const o = align4(this.cursor);
    if (o > this.cursor) {
      this.chunks.push(new Uint8Array(o - this.cursor));
    }
    if (byteLen > 0) {
      this.chunks.push(new Uint8Array(view.buffer, view.byteOffset, byteLen));
    }
    this.cursor = o + byteLen;
    return { o, l: byteLen };
  }

  totalBytes(): number {
    return align4(this.cursor);
  }

  writeInto(target: Uint8Array, offset: number): void {
    let cur = 0;
    for (const c of this.chunks) {
      target.set(c, offset + cur);
      cur += c.byteLength;
    }
  }
}

function viewAs<T extends ArrayBufferView>(
  bytes: Uint8Array,
  payloadBase: number,
  ref: SliceRef,
  Ctor: { new (buffer: ArrayBuffer, byteOffset: number, length: number): T; BYTES_PER_ELEMENT: number },
): T {
  const bpe = Ctor.BYTES_PER_ELEMENT;
  const count = ref.l / bpe;
  if (count === 0) return new Ctor(new ArrayBuffer(0), 0, 0);
  const absOffset = bytes.byteOffset + payloadBase + ref.o;
  if (absOffset % bpe === 0) {
    return new Ctor(bytes.buffer as ArrayBuffer, absOffset, count);
  }
  // Safe fallback for unaligned subarrays.
  const copy = bytes.slice(payloadBase + ref.o, payloadBase + ref.o + ref.l);
  return new Ctor(copy.buffer, 0, count);
}

function quantizeSigma(sigma: Float32Array): Uint8Array {
  const out = new Uint8Array(sigma.length);
  for (let i = 0; i < sigma.length; i++) {
    out[i] = Math.round(Math.sqrt(Math.min(1, Math.max(0, sigma[i] / SIGMA_MAX))) * 255);
  }
  return out;
}

function quantizeSky(sky: Float32Array): Uint8Array {
  const out = new Uint8Array(sky.length);
  for (let i = 0; i < sky.length; i++) {
    out[i] = Math.round(Math.min(1, Math.max(0, sky[i])) * 255);
  }
  return out;
}

function packPieces(
  w: BinaryWriter,
  p: Pieces,
  halfVertices: boolean,
  isFrondSet: boolean,
): ManifestPieces {
  const attrs: Record<string, ManifestAttr> = {};
  for (const [name, a] of Object.entries(p.attributes)) {
    const useHalf = halfVertices && heldHalf(name, isFrondSet);
    if (useHalf) {
      const bits = a.halfBits ?? encodeHalfBits(a.array, a.size);
      attrs[name] = { tag: "u16h", size: a.size, s: w.push(bits) };
    } else {
      attrs[name] = { tag: "f32", size: a.size, s: w.push(a.array) };
    }
  }
  let idxTag: "u16" | "u32";
  let idxRef: SliceRef;
  if (p.index instanceof Uint16Array) {
    idxTag = "u16";
    idxRef = w.push(p.index);
  } else {
    let most = 0;
    for (let i = 0; i < p.index.length; i++) if (p.index[i] > most) most = p.index[i];
    if (most < 0x10000) {
      idxTag = "u16";
      idxRef = w.push(new Uint16Array(p.index));
    } else {
      idxTag = "u32";
      idxRef = w.push(p.index);
    }
  }
  return { attrs, idxTag, idx: idxRef, ranges: p.ranges };
}

function unpackPieces(bytes: Uint8Array, payloadBase: number, mp: ManifestPieces): Pieces {
  const attributes: Pieces["attributes"] = {};
  for (const [name, ma] of Object.entries(mp.attrs)) {
    if (ma.tag === "u16h") {
      attributes[name] = {
        array: new Float32Array(0),
        size: ma.size,
        halfBits: viewAs(bytes, payloadBase, ma.s, Uint16Array),
      };
    } else {
      attributes[name] = {
        array: viewAs(bytes, payloadBase, ma.s, Float32Array),
        size: ma.size,
      };
    }
  }
  const index =
    mp.idxTag === "u16"
      ? viewAs(bytes, payloadBase, mp.idx, Uint16Array)
      : viewAs(bytes, payloadBase, mp.idx, Uint32Array);
  return { attributes, index, ranges: mp.ranges };
}

/** Serialize a `CookedTreesPack` into an aligned binary `CTR1` container (`Uint8Array`). */
export function packCookedTrees(pack: CookedTreesPack): Uint8Array {
  const w = new BinaryWriter();

  const packSkel = (sk: Skeleton): ManifestSkeleton => ({
    count: sk.count,
    x: w.push(sk.x),
    y: w.push(sk.y),
    z: w.push(sk.z),
    radius: w.push(sk.radius),
    parent: w.push(sk.parent),
    order: w.push(sk.order),
    limb: w.push(sk.limb),
    along: w.push(sk.along),
  });

  const packGrafts = (gr: TreeGrafts): ManifestGrafts => ({
    count: gr.count,
    node: w.push(gr.node),
    x: w.push(gr.x),
    y: w.push(gr.y),
    z: w.push(gr.z),
    dx: w.push(gr.dx),
    dy: w.push(gr.dy),
    dz: w.push(gr.dz),
    ux: w.push(gr.ux),
    uy: w.push(gr.uy),
    uz: w.push(gr.uz),
    scale: w.push(gr.scale),
    ethylene: w.push(gr.ethylene),
    sunVis: w.push(gr.sunVis),
    kind: w.push(gr.kind),
  });

  const mVariants: ManifestVariant[] = pack.variants.map((v) => {
    const g = v.grown;
    const cl = g.clumps;
    const vol = v.volume;
    return {
      key: v.key,
      speciesName: v.speciesName,
      grown: {
        size: g.size,
        skeleton: packSkel(g.skeleton),
        clumps: {
          count: cl.count,
          x: w.push(cl.x),
          y: w.push(cl.y),
          z: w.push(cl.z),
          radius: w.push(cl.radius),
          nx: w.push(cl.nx),
          ny: w.push(cl.ny),
          nz: w.push(cl.nz),
          node: w.push(cl.node),
          depth: w.push(cl.depth),
          tx: w.push(cl.tx),
          ty: w.push(cl.ty),
          tz: w.push(cl.tz),
        },
        ...(g.nodeState ? { nodeState: w.push(g.nodeState) } : {}),
        ...(g.clumpEthylene ? { clumpEthylene: w.push(g.clumpEthylene) } : {}),
        ...(g.grafts ? { grafts: packGrafts(g.grafts) } : {}),
        ...(g.forkSections ? { forkSections: g.forkSections } : {}),
        ...(g.joinedForks !== undefined ? { joinedForks: g.joinedForks } : {}),
        ...(g.buttress !== undefined ? { buttress: g.buttress } : {}),
        ...(g.habit ? { habit: g.habit } : {}),
        ...(g.palm ? { palm: g.palm } : {}),
        ...(g.leafArea !== undefined ? { leafArea: g.leafArea } : {}),
        ...(g.clumpShare !== undefined ? { clumpShare: g.clumpShare } : {}),
        ...(g.singleStem !== undefined ? { singleStem: g.singleStem } : {}),
      },
      volume: {
        nx: vol.nx ?? LIGHT_CELLS[0],
        ny: vol.ny ?? LIGHT_CELLS[1],
        nz: vol.nz ?? LIGHT_CELLS[2],
        min: vol.min,
        size: vol.size,
        leafArea: vol.leafArea,
        woodShadow: vol.woodShadow,
        sigmaQ: w.push(quantizeSigma(vol.sigma)),
        skyQ: w.push(quantizeSky(vol.sky)),
      },
    };
  });

  let mGeom: ManifestGeometry | undefined;
  const geom = pack.geometry;
  if (geom) {
    const halfV = geom.vertices === "half";
    mGeom = {
      look: geom.look,
      ownRoots: geom.ownRoots,
      maxBones: geom.maxBones,
      scansSig: geom.scansSig,
      vertices: geom.vertices,
      lobes: geom.lobes,
      windRigs: geom.windRigs,
      packedRigs: geom.packedRigs.map((pr) => w.push(pr)),
      impBounds: geom.impBounds,
      boneRigs: geom.boneRigs.map((br) => ({
        count: br.count,
        rawNodeCount: br.rawNodeCount,
        maxDepth: br.maxDepth,
        workgroupBytes: br.workgroupBytes,
        totalSailArea: br.totalSailArea,
        headX: w.push(br.headX),
        headY: w.push(br.headY),
        headZ: w.push(br.headZ),
        tailX: w.push(br.tailX),
        tailY: w.push(br.tailY),
        tailZ: w.push(br.tailZ),
        parent: w.push(br.parent),
        depth: w.push(br.depth),
        order: w.push(br.order),
        radiusHead: w.push(br.radiusHead),
        radiusTail: w.push(br.radiusTail),
        length: w.push(br.length),
        sailArea: w.push(br.sailArea),
        exposedSailArea: w.push(br.exposedSailArea),
        clumpCount: w.push(br.clumpCount),
        isTip: w.push(br.isTip),
        cpOffX: w.push(br.cpOffX),
        cpOffY: w.push(br.cpOffY),
        cpOffZ: w.push(br.cpOffZ),
        nodeBone: w.push(br.nodeBone),
        nodeT: w.push(br.nodeT),
        clumpBone: w.push(br.clumpBone),
        clumpT: w.push(br.clumpT),
      })),
      dabSets: geom.dabSets.map((s) => packPieces(w, s, halfV, false)),
      sheetSets: geom.sheetSets.map((s) => packPieces(w, s, halfV, false)),
      strokeSets: geom.strokeSets.map((s) => packPieces(w, s, halfV, false)),
      frondSets: geom.frondSets.map((s) => packPieces(w, s, halfV, true)),
      woodSets: geom.woodSets.map((s) => packPieces(w, s, halfV, false)),
      footClose: packPieces(w, geom.footClose, halfV, false),
      footFar: packPieces(w, geom.footFar, halfV, false),
      ...(geom.lightAtlas
        ? {
            lightAtlas: {
              width: geom.lightAtlas.width,
              height: geom.lightAtlas.height,
              depth: geom.lightAtlas.depth,
              perColumn: geom.lightAtlas.perColumn,
              data: w.push(geom.lightAtlas.data),
            },
          }
        : {}),
      ...(geom.placeholderMips
        ? { placeholderMips: geom.placeholderMips.map((m) => ({ width: m.width, height: m.height, data: w.push(m.data) })) }
        : {}),
    };
  }

  const manifest: CtrManifest = {
    v: COOKED_TREES_VERSION,
    growthModel: pack.growthModel,
    variants: mVariants,
    ...(mGeom ? { geometry: mGeom } : {}),
  };

  const manifestBytes = textEncoder.encode(JSON.stringify(manifest));
  const payloadBase = align4(16 + manifestBytes.byteLength);
  const totalBytes = payloadBase + w.totalBytes();
  const out = new Uint8Array(totalBytes);
  const dv = new DataView(out.buffer);
  out.set(MAGIC_BYTES, 0);
  dv.setUint32(4, COOKED_TREES_VERSION, true);
  dv.setUint32(8, manifestBytes.byteLength, true);
  const hasPalm = pack.variants.some((v) => Boolean(v.grown.palm));
  const flags = (mGeom ? FLAG_HAS_GEOMETRY : 0) | (hasPalm ? FLAG_HAS_PALM : 0);
  dv.setUint32(12, flags, true);
  out.set(manifestBytes, 16);
  w.writeInto(out, payloadBase);
  return out;
}

/**
 * Unpack a `CTR1` binary container (`ArrayBuffer` or `Uint8Array`) or return an already-unpacked `CookedTreesPack`.
 * Typed arrays use zero-copy views directly into the backing `ArrayBuffer` when 4-byte aligned.
 */
export function unpackCookedTrees(input: ArrayBuffer | Uint8Array | CookedTreesPack): CookedTreesPack {
  if (!(input instanceof ArrayBuffer) && !ArrayBuffer.isView(input)) {
    return input;
  }
  const bytes =
    input instanceof ArrayBuffer
      ? new Uint8Array(input)
      : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  if (!isCookedTrees(bytes)) {
    throw new Error("unpackCookedTrees: invalid CTR1 header");
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = dv.getUint32(4, true);
  if (version !== COOKED_TREES_VERSION) {
    throw new Error(`unpackCookedTrees: unsupported CTR1 version ${version}`);
  }
  const manifestLen = dv.getUint32(8, true);
  const payloadBase = align4(16 + manifestLen);
  if (payloadBase > bytes.byteLength) {
    throw new Error("unpackCookedTrees: truncated CTR1 manifest");
  }
  const manifest = JSON.parse(textDecoder.decode(bytes.subarray(16, 16 + manifestLen))) as CtrManifest;

  const f32 = (ref: SliceRef) => viewAs(bytes, payloadBase, ref, Float32Array);
  const i32 = (ref: SliceRef) => viewAs(bytes, payloadBase, ref, Int32Array);
  const u16 = (ref: SliceRef) => viewAs(bytes, payloadBase, ref, Uint16Array);
  const u8 = (ref: SliceRef) => viewAs(bytes, payloadBase, ref, Uint8Array);

  const variants: CookedVariantEntry[] = manifest.variants.map((mv) => {
    const mg = mv.grown;
    const ms = mg.skeleton;
    const mc = mg.clumps;
    const skeleton: Skeleton = {
      count: ms.count,
      x: f32(ms.x),
      y: f32(ms.y),
      z: f32(ms.z),
      radius: f32(ms.radius),
      parent: i32(ms.parent),
      order: u8(ms.order),
      limb: i32(ms.limb),
      along: f32(ms.along),
    };
    const clumps: GrownTree["clumps"] = {
      count: mc.count,
      x: f32(mc.x),
      y: f32(mc.y),
      z: f32(mc.z),
      radius: f32(mc.radius),
      nx: f32(mc.nx),
      ny: f32(mc.ny),
      nz: f32(mc.nz),
      node: i32(mc.node),
      depth: f32(mc.depth),
      tx: f32(mc.tx),
      ty: f32(mc.ty),
      tz: f32(mc.tz),
    };
    let grafts: TreeGrafts | undefined;
    if (mg.grafts) {
      const mgr = mg.grafts;
      grafts = {
        count: mgr.count,
        node: i32(mgr.node),
        x: f32(mgr.x),
        y: f32(mgr.y),
        z: f32(mgr.z),
        dx: f32(mgr.dx),
        dy: f32(mgr.dy),
        dz: f32(mgr.dz),
        ux: f32(mgr.ux),
        uy: f32(mgr.uy),
        uz: f32(mgr.uz),
        scale: f32(mgr.scale),
        ethylene: f32(mgr.ethylene),
        sunVis: f32(mgr.sunVis),
        kind: u8(mgr.kind),
      };
    }
    const grown: GrownTree = {
      size: mg.size,
      skeleton,
      clumps,
      ...(mg.nodeState ? { nodeState: u8(mg.nodeState) } : {}),
      ...(mg.clumpEthylene ? { clumpEthylene: f32(mg.clumpEthylene) } : {}),
      ...(grafts ? { grafts } : {}),
      ...(mg.forkSections ? { forkSections: mg.forkSections } : {}),
      ...(mg.joinedForks !== undefined ? { joinedForks: mg.joinedForks } : {}),
      ...(mg.buttress !== undefined ? { buttress: mg.buttress } : {}),
      ...(mg.habit ? { habit: mg.habit } : {}),
      ...(mg.palm ? { palm: mg.palm } : {}),
      ...(mg.leafArea !== undefined ? { leafArea: mg.leafArea } : {}),
      ...(mg.clumpShare !== undefined ? { clumpShare: mg.clumpShare } : {}),
      ...(mg.singleStem !== undefined ? { singleStem: mg.singleStem } : {}),
    };

    const mvol = mv.volume;
    const sq = u8(mvol.sigmaQ);
    const kq = u8(mvol.skyQ);
    const nCells = sq.length;
    let decodedSigma: Float32Array | null = null;
    let decodedSky: Float32Array | null = null;
    const volume: LightVolume = {
      nx: mvol.nx,
      ny: mvol.ny,
      nz: mvol.nz,
      min: mvol.min,
      size: mvol.size,
      get sigma(): Float32Array {
        if (!decodedSigma) {
          decodedSigma = new Float32Array(nCells);
          for (let i = 0; i < nCells; i++) decodedSigma[i] = SIGMA_FROM_BYTE[sq[i]];
        }
        return decodedSigma;
      },
      set sigma(v: Float32Array) {
        decodedSigma = v;
      },
      get sky(): Float32Array {
        if (!decodedSky) {
          decodedSky = new Float32Array(nCells);
          for (let i = 0; i < nCells; i++) decodedSky[i] = SKY_FROM_BYTE[kq[i]];
        }
        return decodedSky;
      },
      set sky(v: Float32Array) {
        decodedSky = v;
      },
      leafArea: mvol.leafArea,
      woodShadow: mvol.woodShadow,
    };
    setQuantizedLight(volume, sq, kq);
    return { key: mv.key, speciesName: mv.speciesName, grown, volume };
  });

  let geometry: CookedGeometryData | undefined;
  const mg = manifest.geometry;
  if (mg) {
    geometry = {
      look: mg.look,
      ownRoots: mg.ownRoots,
      maxBones: mg.maxBones,
      scansSig: mg.scansSig,
      vertices: mg.vertices,
      lobes: mg.lobes,
      windRigs: mg.windRigs,
      packedRigs: mg.packedRigs.map(f32),
      impBounds: mg.impBounds,
      boneRigs: mg.boneRigs.map((br) => ({
        count: br.count,
        rawNodeCount: br.rawNodeCount,
        maxDepth: br.maxDepth,
        workgroupBytes: br.workgroupBytes,
        totalSailArea: br.totalSailArea,
        headX: f32(br.headX),
        headY: f32(br.headY),
        headZ: f32(br.headZ),
        tailX: f32(br.tailX),
        tailY: f32(br.tailY),
        tailZ: f32(br.tailZ),
        parent: i32(br.parent),
        depth: u16(br.depth),
        order: u8(br.order),
        radiusHead: f32(br.radiusHead),
        radiusTail: f32(br.radiusTail),
        length: f32(br.length),
        sailArea: f32(br.sailArea),
        exposedSailArea: f32(br.exposedSailArea),
        clumpCount: u16(br.clumpCount),
        isTip: u8(br.isTip),
        cpOffX: f32(br.cpOffX),
        cpOffY: f32(br.cpOffY),
        cpOffZ: f32(br.cpOffZ),
        nodeBone: i32(br.nodeBone),
        nodeT: f32(br.nodeT),
        clumpBone: i32(br.clumpBone),
        clumpT: f32(br.clumpT),
      })),
      dabSets: mg.dabSets.map((s) => unpackPieces(bytes, payloadBase, s)),
      sheetSets: mg.sheetSets.map((s) => unpackPieces(bytes, payloadBase, s)),
      strokeSets: mg.strokeSets.map((s) => unpackPieces(bytes, payloadBase, s)),
      frondSets: mg.frondSets.map((s) => unpackPieces(bytes, payloadBase, s)),
      woodSets: mg.woodSets.map((s) => unpackPieces(bytes, payloadBase, s)),
      footClose: unpackPieces(bytes, payloadBase, mg.footClose),
      footFar: unpackPieces(bytes, payloadBase, mg.footFar),
      ...(mg.lightAtlas
        ? {
            lightAtlas: {
              width: mg.lightAtlas.width,
              height: mg.lightAtlas.height,
              depth: mg.lightAtlas.depth,
              perColumn: mg.lightAtlas.perColumn,
              data: u8(mg.lightAtlas.data),
            },
          }
        : {}),
      ...(mg.placeholderMips
        ? { placeholderMips: mg.placeholderMips.map((m) => ({ width: m.width, height: m.height, data: u8(m.data) })) }
        : {}),
    };
  }

  return {
    version: manifest.v,
    growthModel: manifest.growthModel,
    variants,
    ...(geometry ? { geometry } : {}),
  };
}
