// A baked pack (cooked.ts) made small to keep and to send, and opened again: the same bytes, to the bit.
// A pack is laid out to be read where it lies, so it is large and full of near repeats: the numbers of one
// vertex differ little from the last one's. Squeezed, each run of numbers is written as what each differs by from
// the one before, its low bytes together and its high bytes together, and all of it deflated: about a quarter of
// the size, where deflating it as it lies gives two fifths. The browser's own inflater opens it.
//
// The file: "CTZ1", how long the pack is, how long the list of runs is, the runs (JSON: `[bytes, word, stride]`,
// the whole pack in order; `word` 0 is as it lay), then the deflated bytes with their check sum (gzip's own).
import { isCookedTrees } from "./cooked.ts";

const MAGIC = 0x315a5443; // "CTZ1", little end first
type Run = [bytes: number, word: 0 | 1 | 2 | 4, stride: number];
/** What a run is tried as: numbers of so many bytes, so many to a vertex. */
const WAYS: readonly (readonly [1 | 2 | 4, number])[] = [[1, 1], [2, 1], [2, 2], [2, 3], [2, 4], [4, 1], [4, 2], [4, 3], [4, 4]];
/** As much of a run as is tried (bytes): enough to tell the ways apart. */
const TRIED = 48 * 1024;

const bytesOf = (input: ArrayBuffer | ArrayBufferView): Uint8Array =>
  input instanceof ArrayBuffer ? new Uint8Array(input) : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);

async function through(bytes: Uint8Array, by: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(by as ReadableWritablePair<Uint8Array, Uint8Array<ArrayBuffer>>);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const words = (bytes: Uint8Array, word: 1 | 2 | 4): Uint8Array | Uint16Array | Uint32Array =>
  word === 1 ? bytes : word === 2 ? new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2) : new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);

/** A run as its differences. (`from` begins on a whole word.) */
function fold(from: Uint8Array, word: 1 | 2 | 4, stride: number): Uint8Array {
  const w = words(from, word), n = w.length, rows = n / stride, up = 32 - 8 * word, out = new Uint8Array(from.byteLength);
  for (let c = 0, q = 0; c < stride; c++) {
    for (let r = 0, i = c, last = 0; r < rows; r++, i += stride, q++) {
      // (The difference round the word's own end, its sign in its lowest bit: small either way is small.)
      const d = ((w[i] - last) << up) >> up, z = (d << 1) ^ (d >> 31);
      last = w[i];
      for (let b = 0; b < word; b++) out[q + b * n] = z >>> (8 * b);
    }
  }
  return out;
}

/** `fold` undone, into `to`. */
function unfold(from: Uint8Array, to: Uint8Array, word: 1 | 2 | 4, stride: number): void {
  const w = words(to, word), n = w.length, rows = n / stride;
  for (let c = 0, q = 0; c < stride; c++) {
    for (let r = 0, i = c, last = 0; r < rows; r++, i += stride, q++) {
      let z = from[q];
      if (word > 1) z |= from[q + n] << 8;
      if (word > 2) z |= (from[q + 2 * n] << 16) | (from[q + 3 * n] << 24);
      last = (last + ((z >>> 1) ^ -(z & 1))) | 0;
      w[i] = last;
    }
  }
}

/** Where each array of a pack lies, from its own list of what is in it. */
function slices(pack: Uint8Array): [number, number][] {
  const dv = new DataView(pack.buffer, pack.byteOffset, pack.byteLength), long = dv.getUint32(8, true), base = (16 + long + 3) & ~3;
  const found: [number, number][] = [];
  const look = (v: unknown): void => {
    if (!v || typeof v !== "object") return;
    const { o, l } = v as { o?: unknown; l?: unknown };
    if (typeof o === "number" && typeof l === "number") found.push([base + o, l]);
    else for (const inner of Object.values(v)) look(inner);
  };
  look(JSON.parse(new TextDecoder().decode(pack.subarray(16, 16 + long))));
  return found.filter(([, l]) => l > 0).sort((a, b) => a[0] - b[0]);
}

/** Whether bytes are a pack squeezed by `squeezeCookedTrees`. */
export function isSqueezedTrees(input: ArrayBuffer | ArrayBufferView): boolean {
  const b = bytesOf(input);
  return b.byteLength >= 12 && new DataView(b.buffer, b.byteOffset, 4).getUint32(0, true) === MAGIC;
}

/**
 * A baked pack (`packCookedTrees`) made small, for a file or a download: about a quarter of it. `openCookedTrees`
 * gives back the same bytes. Slow beside opening it: for when trees are baked, not when they are drawn.
 */
export async function squeezeCookedTrees(input: ArrayBuffer | Uint8Array): Promise<Uint8Array> {
  if (isSqueezedTrees(input)) return bytesOf(input);
  if (!isCookedTrees(input)) throw new Error("squeezeCookedTrees: not a pack of baked trees");
  // (A copy, so that every array begins on a whole word.)
  const pack = bytesOf(input).slice(), runs: Run[] = [], parts: Uint8Array[] = [];
  const add = (a: number, b: number, word: Run[1], stride: number) => {
    if (b <= a) return;
    runs.push([b - a, word, stride]);
    parts.push(word ? fold(pack.subarray(a, b), word, stride) : pack.subarray(a, b));
  };
  let at = 0;
  for (const [from, long] of slices(pack)) {
    if (from < at) continue;
    add(at, from, 0, 1);
    const ways = long < 64 ? [] : WAYS.filter(([word, stride]) => from % word === 0 && long % (word * stride) === 0);
    const some = Math.min(long, Math.floor(TRIED / 48) * 48), begin = from + (some < long ? Math.floor((long - some) / 96) * 48 : 0);
    const size = async (bytes: Uint8Array) => (await through(bytes, new CompressionStream("gzip"))).byteLength;
    const tried = await Promise.all([size(pack.subarray(begin, begin + some)), ...ways.map(([word, stride]) => size(fold(pack.subarray(begin, begin + some), word, stride)))]);
    const best = tried.indexOf(Math.min(...tried));
    const [word, stride] = best ? ways[best - 1] : ([0, 1] as const);
    add(from, from + long, word, stride);
    at = from + long;
  }
  add(at, pack.byteLength, 0, 1);
  const body = new Uint8Array(pack.byteLength);
  parts.reduce((o, p) => (body.set(p, o), o + p.byteLength), 0);
  const list = new TextEncoder().encode(JSON.stringify(runs)), small = await through(body, new CompressionStream("gzip"));
  const out = new Uint8Array(12 + list.byteLength + small.byteLength), dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, pack.byteLength, true);
  dv.setUint32(8, list.byteLength, true);
  out.set(list, 12);
  out.set(small, 12 + list.byteLength);
  return out;
}

/** A pack ready for `createTrees({ cooked })`: a squeezed one opened, one that was not as it is. */
export async function openCookedTrees(input: ArrayBuffer | Uint8Array): Promise<Uint8Array> {
  const file = bytesOf(input);
  if (!isSqueezedTrees(file)) {
    if (!isCookedTrees(file)) throw new Error("openCookedTrees: not a pack of baked trees");
    return file;
  }
  const dv = new DataView(file.buffer, file.byteOffset, file.byteLength), whole = dv.getUint32(4, true), long = dv.getUint32(8, true);
  if (12 + long > file.byteLength) throw new Error("openCookedTrees: the pack is cut short");
  const runs = JSON.parse(new TextDecoder().decode(file.subarray(12, 12 + long))) as Run[];
  const body = await through(file.subarray(12 + long), new DecompressionStream("gzip"));
  if (body.byteLength !== whole || runs.reduce((n, r) => n + r[0], 0) !== whole) throw new Error("openCookedTrees: the pack is not whole");
  const pack = new Uint8Array(whole);
  let at = 0;
  for (const [bytes, word, stride] of runs) {
    const from = body.subarray(at, at + bytes);
    if (word) unfold(from, pack.subarray(at, at + bytes), word, stride);
    else pack.set(from, at);
    at += bytes;
  }
  return pack;
}
