// Makes a ground from its recipe: lays its bed, lets everything fall on it in turn, then the rain, the water, the snow.

import { GROUND_KINDS, clamp01, linearOf, makeField, noiseAt, noiseField, quantileOf, randomFrom, smooth, softened, wrapped, type GroundField, type GroundKind, type Random, type Rgb } from "./field.ts";
import { createDropper, type Dropper } from "./drop.ts";
import type { GroundCut, GroundTile } from "./cuts.ts";
import { FALLEN_LEAVES, type FallenLeaf } from "./leaves.ts";
import { growStones, type StoneShape } from "./shapes.ts";
import { pave } from "./paving.ts";
import { finishGround, openness, type FinishOptions, type GroundScan } from "./finish.ts";
import type { BladesFall, BitsFall, GroundBed, GroundFall, GroundPatch, GroundRecipe, LeavesFall, MossFall, NeedlesFall, RootsFall, Span, SticksFall, StonesFall } from "./recipe.ts";

/** The pictures a recipe's things are cut from: leaves by their kind, sheets of bits, rocks' faces. */
export interface GroundPictures {
  leaves: Readonly<Record<string, readonly GroundCut[]>>;
  bits: Readonly<Record<string, readonly GroundCut[]>>;
  rocks: Readonly<Record<string, GroundTile>>;
}
/** The names of the pictures a recipe needs. */
export function picturesOf(recipe: GroundRecipe): { leaves: string[]; bits: string[]; rocks: string[] } {
  const leaves = new Set<string>(), bits = new Set<string>(), rocks = new Set<string>();
  for (const f of recipe.falls) {
    if (f.fall === "leaves") for (const id of f.of) { const k: FallenLeaf | undefined = (FALLEN_LEAVES as Record<string, FallenLeaf>)[id]; if (k?.dead) bits.add("dead"); if (!k?.onlyDead) leaves.add(k?.as ?? id); }
    if (f.fall === "bits") bits.add(f.of);
    if (f.fall === "moss") bits.add(`moss-${f.of}`);
    if (f.fall === "sticks" || f.fall === "roots") bits.add("twigs");
    if (f.fall === "stones" && f.rock) rocks.add(f.rock);
  }
  if (recipe.bed.paved?.rock) rocks.add(recipe.bed.paved.rock);
  return { leaves: [...leaves], bits: [...bits], rocks: [...rocks] };
}

export interface MakeOptions extends FinishOptions {
  /** Points a side of the finished ground (1024). It is made at twice as many and halved. */
  points?: number;
  seed?: number;
}

/** Makes a ground, all at once: a second or a few. In a page, let a worker do it (`growGround` tells how far it is). */
export function makeGround(recipe: GroundRecipe, pictures: GroundPictures, options: MakeOptions = {}): GroundScan {
  const steps = growGround(recipe, pictures, options);
  for (;;) { const at = steps.next(); if (at.done) return at.value; }
}

export function* growGround(recipe: GroundRecipe, pictures: GroundPictures, { points = 1024, seed = 1, halve = true, relief = 1 }: MakeOptions = {}): Generator<number, GroundScan> {
  const field = makeField(halve ? points * 2 : points, recipe.size), rnd = randomFrom(seed);
  layBed(field, recipe.bed, seed);
  const paved = recipe.bed.paved;
  if (paved) { if (paved.rock && !pictures.rocks[paved.rock]) throw new Error(`ground: no picture of ${paved.rock}`); pave(field, paved, paved.rock ? pictures.rocks[paved.rock] : undefined, seed + 300); }
  const dropper = createDropper(field);
  if (recipe.bed.crumbs) crumble(field, dropper, recipe.bed, recipe.bed.crumbs, randomFrom(seed + 5));
  yield 0.15;
  for (let i = 0; i < recipe.falls.length; i++) {
    const own = randomFrom(Math.floor(rnd() * 1e9) + i);
    yield* fallOf(field, dropper, recipe.falls[i], pictures, own, seed + i * 31, (part) => 0.15 + (0.7 * (i + part)) / recipe.falls.length);
  }
  yield 0.86;
  weather(field, recipe, seed);
  yield 0.9;
  return finishGround(field, { halve, relief });
}

const within = (rnd: Random, [a, b]: Span): number => a + (b - a) * rnd();
/** No ground is of one tone all over: here it is older, there damper, there it lay in the sun. A thing takes on the tone of its place. */
function drifting(size: number, seed: number, much: number): (tone: Rgb, x: number, y: number) => Rgb {
  return (tone, x, y) => {
    const u = x / size, v = y / size, l = noiseAt(u * 3, v * 3, 3, seed + 401) + 0.6 * noiseAt(u * 8, v * 8, 8, seed + 402), w = noiseAt(u * 4, v * 4, 4, seed + 403), k = Math.max(0.3, 1 + much * l);
    return [tone[0] * k * (1 + 0.35 * much * w), tone[1] * k, tone[2] * k * (1 - 0.5 * much * w)];
  };
}
const linear = (tones: readonly string[]): Rgb[] => tones.map(linearOf);
/** One of them, the first ones oftenest, a little lighter or darker than itself. */
const oneOf = (rnd: Random, tones: readonly Rgb[], vary = 0.2): Rgb => {
  const t = tones[Math.min(tones.length - 1, Math.floor(rnd() ** 1.35 * tones.length))], u = tones[Math.floor(rnd() * tones.length)], k = rnd() * 0.4, l = 1 + (rnd() * 2 - 1) * vary;
  return [(t[0] + (u[0] - t[0]) * k) * l, (t[1] + (u[1] - t[1]) * k) * l, (t[2] + (u[2] - t[2]) * k) * l];
};

function layBed(field: GroundField, bed: GroundBed, seed: number): void {
  const { n, size, height, color, rough, kind, lean } = field, m = size / n, a = linearOf(bed.tone), b = linearOf(bed.tone2 ?? bed.tone), what = GROUND_KINDS.indexOf(bed.as);
  const broad = noiseField(n, 2, 3, seed + 1), fine = noiseField(n, Math.round(size / 0.09), 5, seed + 2, 0.55), tint = noiseField(n, 3, 5, seed + 3, 0.6), grit = noiseField(n, Math.round(size / 0.004), 2, seed + 4, 0.6);
  for (let i = 0; i < n * n; i++) {
    height[i] = broad[i] * bed.broad * 0.5 + fine[i] * bed.fine * 0.5;
    const t = clamp01(0.5 + tint[i] * 0.55), k = 1 + grit[i] * 0.22 + fine[i] * 0.1;
    for (let c = 0; c < 3; c++) color[i * 3 + c] = (a[c] + (b[c] - a[c]) * t) * k;
    rough[i] = bed.rough ?? 0.95; kind[i] = what;
  }
  if (bed.ripples) ripple(field, bed.ripples, seed);
  if (bed.cracks) crack(field, bed.cracks, seed);
  if (bed.bloom) {
    // (It comes up where the ground dries first: on what stands a little higher.)
    const t = linearOf(bed.bloom.tone), salt = noiseField(n, 5, 5, seed + 81, 0.6), near = softened(height, n, 0.02 / m, 1), edge = 1 - bed.bloom.share;
    for (let i = 0; i < n * n; i++) { const w = smooth(edge - 0.25, edge + 0.25, 0.5 + salt[i] * 0.55 + (height[i] - near[i]) * 60) * (0.85 + 0.15 * grit[i]); for (let c = 0; c < 3; c++) color[i * 3 + c] += (t[c] * (0.92 + 0.1 * fine[i]) - color[i * 3 + c]) * w; }
  }
  // (The grain of it, too fine for its height.)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, r = y * n + (x + 1 === n ? 0 : x + 1), d = (y + 1 === n ? 0 : y + 1) * n + x, k = Math.min(1, 0.0012 / m) * 0.35;
    lean[i * 2] = (grit[i] - grit[r]) * k; lean[i * 2 + 1] = (grit[i] - grit[d]) * k;
  }
}

/** Ripples as wind and shallow water leave them: a slow side and a steep one, crests that fork and end. */
function ripple({ n, size, height, color }: GroundField, r: NonNullable<GroundBed["ripples"]>, seed: number): void {
  // (Whole waves both ways across, so that they meet themselves at the edge.)
  const waves = Math.max(1, size / r.apart), kx = Math.round(Math.cos(r.turn) * waves), ky = Math.round(Math.sin(r.turn) * waves) || (kx ? 0 : 1);
  const bend = noiseField(n, 3, 3, seed + 41), swell = noiseField(n, 4, 2, seed + 42), loose = 1.6 * (1 - r.even) + 0.25;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, f = (kx * x + ky * y) / n + bend[i] * loose, p = f - Math.floor(f);
    // Up the wind's side over two thirds of the way, down the lee in the rest.
    const z = p < 0.68 ? smooth(0, 0.68, p) : 1 - smooth(0.68, 1, p), k = 0.75 + 0.35 * swell[i];
    height[i] += z * r.high * k;
    // Coarse dark grains stay on the crests, fine pale ones lie in the troughs.
    const t = 1 + (0.5 - z) * 0.14;
    for (let c = 0; c < 3; c++) color[i * 3 + c] *= t;
  }
}

/** How far each point is from the nearest edge between cells (in cells), and a number of its own for the cell it is in. */
function cellsOf(n: number, cells: number, warp: number, seed: number): { off: Float32Array; own: Float32Array } {
  const rnd = randomFrom(seed), at = new Float32Array(cells * cells * 3), off = new Float32Array(n * n), own = new Float32Array(n * n);
  for (let i = 0; i < at.length; i++) at[i] = rnd();
  const wx = noiseField(n, cells * 1.6, 4, seed + 1, 0.42), wy = noiseField(n, cells * 1.6, 4, seed + 2, 0.42);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, X = (x / n) * cells + wx[i] * warp, Y = (y / n) * cells + wy[i] * warp, ix = Math.floor(X), iy = Math.floor(Y);
    let a = 9, b = 9, ax = 0, ay = 0;
    for (let pass = 0; pass < 2; pass++) for (let j = -2; j <= 2; j++) for (let k = -2; k <= 2; k++) {
      const q = (wrapped(iy + j, cells) * cells + wrapped(ix + k, cells)) * 3, dx = ix + k + 0.1 + at[q] * 0.8 - X, dy = iy + j + 0.1 + at[q + 1] * 0.8 - Y;
      if (!pass) { const d = dx * dx + dy * dy; if (d < a) { a = d; ax = dx; ay = dy; own[i] = at[q + 2]; } }
      else { const ex = dx - ax, ey = dy - ay, l = Math.hypot(ex, ey); if (l > 1e-5) b = Math.min(b, ((ax + dx) * 0.5 * ex + (ay + dy) * 0.5 * ey) / l); }
    }
    off[i] = b;
  }
  return { off, own };
}

/** Mud that has dried: plates with their edges curled, cracks down into the dark between them, and finer ones that have only begun. */
function crack(field: GroundField, r: NonNullable<GroundBed["cracks"]>, seed: number): void {
  const { n, size, height, color } = field, m = size / n, cells = Math.max(2, Math.round(size / r.plate)), wide = cellsOf(n, cells, 0.24, seed + 51), fine = cellsOf(n, cells * 3, 0.3, seed + 151), cell = size / cells;
  const width = noiseField(n, cells * 2, 3, seed + 57), begun = noiseField(n, cells, 3, seed + 58), craze = noiseField(n, Math.round(size / 0.012), 3, seed + 59, 0.6);
  for (let i = 0; i < n * n; i++) {
    const own = wide.own[i], off = wide.off[i] * cell, gap = Math.max(m, r.gap * (0.5 + 0.7 * own + 0.75 * width[i])), edge = smooth(gap * 0.5 - m, gap * 0.5 + m * 1.5 + r.gap * 0.1, off), rim = Math.exp(-off / (r.plate * 0.13));
    // (The finer ones run only part of the way, a fifth as wide and deep.)
    const offF = (fine.off[i] * cell) / 3, gapF = r.gap * 0.26 * smooth(-0.1, 0.5, begun[i] + 0.3 * width[i]), edgeF = gapF > m * 0.4 ? smooth(gapF * 0.5 - m * 0.7, gapF * 0.5 + m, offF) : 1, lipF = gapF > m * 0.4 ? Math.exp(-offF / (r.plate * 0.035)) : 0;
    height[i] += edge * (rim * r.curl + (own - 0.5) * r.curl * 0.7 + lipF * r.curl * 0.12 + craze[i] * r.curl * 0.05) - (1 - edge) * r.deep - (1 - edgeF) * edge * r.deep * 0.22;
    const k = (0.42 + 0.58 * edge) * (0.7 + 0.3 * edgeF) * (1 + rim * 0.12 * edge + (own - 0.5) * 0.16 + craze[i] * 0.07);
    for (let c = 0; c < 3; c++) color[i * 3 + c] *= k;
  }
}

function crumble(field: GroundField, drop: Dropper, bed: GroundBed, r: NonNullable<GroundBed["crumbs"]>, rnd: Random): void {
  const shapes = growStones(14, 77, { round: r.round ?? 0.55, middle: [0.6, 1], least: [0.45, 0.8], rough: 0.09 }, 28), a = linearOf(bed.tone), b = linearOf(bed.tone2 ?? bed.tone);
  for (const [long, i] of sizesFor(rnd, r.cover * field.size * field.size * 1.3, r.size, 2.2, 120000)) {
    rnd.again(i);
    const t = rnd(), k = 0.75 + 0.5 * rnd();
    drop.stone(shapes[Math.floor(rnd() * shapes.length)], { x: rnd() * field.size, y: rnd() * field.size, turn: rnd() * 6.283, long, seed: rnd(), sink: 0.2 + 0.3 * rnd(), rolls: long > 0.006 ? 5 : 2 },
      { tone: [(a[0] + (b[0] - a[0]) * t) * k, (a[1] + (b[1] - a[1]) * t) * k, (a[2] + (b[2] - a[2]) * t) * k], flecks: 0.4, bands: 0, dust: 0, dustTone: a, rough: bed.rough ?? 0.95 }, bed.as);
  }
}

/** Stones of all sizes for so much ground, the largest first, each with the number it was drawn as. */
function sizesFor(rnd: Random, area: number, [least, most]: Span, power: number, limit: number): [long: number, i: number][] {
  const out: [number, number][] = [];
  for (let sum = 0; sum < area && out.length < limit; ) { const d = least * (most / least) ** (rnd() ** power); out.push([d, out.length]); sum += d * d * 0.6; }
  return out.sort((p, q) => q[0] - p[0]);
}

/** Where a thing may fall: tries places until one suits it. */
function placer(field: GroundField, rnd: Random, patch: GroundPatch | undefined, on: readonly GroundKind[] | undefined, low = 0, seed = 0): () => readonly [number, number] | null {
  const { n, size, height, kind } = field, kinds = on?.map((k) => GROUND_KINDS.indexOf(k)), share = patchAt(patch, seed);
  return () => {
    for (let tries = 0; tries < 40; tries++) {
      let x = rnd() * size, y = rnd() * size;
      if (low !== 0) {
        const ax = rnd() * size, ay = rnd() * size, at = (px: number, py: number) => height[Math.floor((py / size) * n) * n + Math.floor((px / size) * n)];
        if (rnd() < Math.abs(low) && (at(ax, ay) < at(x, y)) === low > 0) { x = ax; y = ay; }
      }
      if (share && rnd() > share(x / size, y / size)) continue;
      if (kinds && !kinds.includes(kind[Math.floor((y / size) * n) * n + Math.floor((x / size) * n)])) continue;
      return [x, y];
    }
    return null;
  };
}
function patchAt(patch: GroundPatch | undefined, seed: number): ((u: number, v: number) => number) | null {
  if (!patch) return null;
  const s = (patch.seed ?? 0) * 13 + seed + 900, c = Math.max(1, Math.round(patch.cells)), at = (u: number, v: number) => noiseAt(u * c, v * c, c, s) + 0.5 * noiseAt(u * c * 2, v * c * 2, c * 2, s + 1) + 0.25 * noiseAt(u * c * 4, v * c * 4, c * 4, s + 2);
  const some = new Float32Array(1024);
  for (let i = 0; i < some.length; i++) some[i] = at((i % 32) / 32 + 0.013, Math.floor(i / 32) / 32 + 0.017);
  const edge = quantileOf(some, 1 - patch.share, 1), soft = 0.5 * (1 - (patch.sharp ?? 0.6)) + 0.03;
  return (u, v) => { const k = smooth(edge - soft, edge + soft, at(u, v)); return patch.not ? 1 - k : k; };
}

const BREATH = 400;
function* fallOf(field: GroundField, drop: Dropper, f: GroundFall, pictures: GroundPictures, rnd: Random, seed: number, far: (part: number) => number): Generator<number, void> {
  const area = field.size * field.size;
  const many = function* (count: number, one: (i: number, place: readonly [number, number]) => void, place: () => readonly [number, number] | null): Generator<number, void> {
    for (let i = 0; i < count; i++) { rnd.again(i); const at = place(); if (at) one(i / count, at); if (i % BREATH === BREATH - 1) yield far(i / count); }
  };
  switch (f.fall) {
    case "leaves": yield* many(...leavesFall(drop, f, pictures, rnd, area, drifting(field.size, seed, f.drift ?? 0.12)), placer(field, rnd, f.patch, f.on, f.low, seed)); return;
    case "needles": yield* many(...needlesFall(drop, f, rnd, area, drifting(field.size, seed, f.drift ?? 0.22)), placer(field, rnd, f.patch, f.on, f.low, seed)); return;
    case "sticks": yield* many(...sticksFall(drop, f, pictures, rnd, area), placer(field, rnd, f.patch, f.on, f.low, seed)); return;
    case "blades": yield* many(...bladesFall(drop, f, rnd, area, drifting(field.size, seed, f.drift ?? 0.2)), placer(field, rnd, f.patch, f.on, f.low, seed)); return;
    case "bits": yield* many(...bitsFall(drop, f, pictures, rnd, area), placer(field, rnd, f.patch, f.on, f.low, seed)); return;
    case "moss": yield* many(...mossFall(drop, f, pictures, rnd, area, drifting(field.size, seed, f.drift ?? 0.2)), placer(field, rnd, f.patch, f.on, f.low, seed)); return;
    case "stones": yield* stonesFall(field, drop, f, pictures, rnd, seed, far); return;
    case "fill": fill(field, f.share, linearOf(f.tone), linearOf(f.tone2 ?? f.tone), f.uneven, f.rough ?? 0.95, GROUND_KINDS.indexOf(f.as ?? "soil"), seed); return;
    case "roots": rootsFall(field, drop, f, pictures, rnd); return;
    case "press": press(field, f.flat, patchAt(f.patch, seed)); return;
  }
}
type Many = [count: number, one: (i: number, place: readonly [number, number]) => void];
type Drifts = ReturnType<typeof drifting>;

function leavesFall(drop: Dropper, f: LeavesFall, pictures: GroundPictures, rnd: Random, area: number, there: Drifts): Many {
  const kinds = f.of.map((id) => {
    const fallen: FallenLeaf | undefined = (FALLEN_LEAVES as Record<string, FallenLeaf>)[id], dead = fallen?.dead?.map((i) => pictures.bits.dead?.[i]).filter((c) => c !== undefined) ?? [], cuts = pictures.leaves[fallen?.as ?? id] ?? [];
    if (!cuts.length && !dead.length) throw new Error(`ground: no picture of a ${id} leaf`);
    const long = (fallen?.long ?? [0.07, 0.11]).map((v) => v * (f.size ?? 1)) as unknown as Span;
    return { cuts, dead, long, tones: linear(f.tones ?? fallen?.tones ?? ["#9a7040", "#ab8450", "#7f5a36"]), curl: f.curl ?? fallen?.curl ?? ([0, 0.4] as const), veins: fallen?.veins, fallen: fallen?.fallen };
  });
  const one = kinds.map((k) => ((k.long[0] + k.long[1]) / 2) ** 2 * (k.cuts[0] ?? k.dead[0]).wide * 0.62), mean = one.reduce((a, b) => a + b, 0) / one.length;
  const spots = f.spots ?? [0, 0.6], rot = f.rot ?? [0, 0.4], limp = f.limp ?? [0.15, 0.6], brown = linearOf("#5b3c22"), mould = linearOf("#3d2d20");
  return [Math.round((f.deep * area) / mean), (part, [x, y]) => {
    const k = kinds[Math.floor(rnd() * kinds.length)], long = within(rnd, k.long), photo = !f.green && k.dead.length > 0 && (rnd() < 0.85 || !k.cuts.length), from = photo ? k.dead : k.cuts, own = k.fallen ? 0.8 : photo ? 0.5 : f.green ?? 0, cut = from[Math.floor(rnd() * from.length)], over = rnd() < 0.5;
    // (The first to fall are the oldest: flatter, browner, more of them mould.)
    const age = 1 - part, gone = clamp01(rot[0] + (rot[1] - rot[0]) * (0.25 * rnd() + 0.75 * age * (0.5 + 0.5 * rnd())));
    drop.sheet(cut, { x, y, turn: rnd() * 6.283, long, seed: rnd(), over, curl: within(rnd, k.curl) * (over ? -0.6 : 1) * (1 - gone * 0.7), bend: (rnd() * 2 - 1) * 0.22 * (1 - gone * 0.6), wave: rnd() * (1 - gone * 0.6), limp: clamp01(within(rnd, limp) + gone * 0.35 + age * 0.15), thick: 0.0006 },
      { tone: there(oneOf(rnd, k.tones), x, y), own, veins: photo ? undefined : k.veins, torn: rnd() < (f.torn ?? 0.22) * (0.5 + age) ? 0.25 + 0.6 * rnd() : 0, spots: within(rnd, spots), brown, rot: gone, mould, rough: 0.62 + 0.3 * gone }, "leaf");
  }];
}

function needlesFall(drop: Dropper, f: NeedlesFall, rnd: Random, area: number, there: Drifts): Many {
  const tones = linear(f.tones), mean = ((f.long[0] + f.long[1]) / 2) * f.wide * f.bunch;
  return [Math.round((f.deep * area) / mean), (_part, [x, y]) => {
    const long = within(rnd, f.long), turn = rnd() * 6.283, tone = there(oneOf(rnd, tones, 0.25), x, y), bow = (rnd() - 0.5) * 0.35, limp = 0.25 + 0.4 * rnd();
    for (let b = 0; b < f.bunch; b++) {
      const a = turn + (b - (f.bunch - 1) / 2) * (0.1 + 0.16 * rnd()), path: [number, number][] = [[x, y]];
      for (let s = 1; s <= 3; s++) { const w = a + bow * (s - 1); path.push([path[s - 1][0] + (Math.cos(w) * long) / 3, path[s - 1][1] + (Math.sin(w) * long) / 3]); }
      drop.rod({ path, radius: (t) => (f.wide / 2) * (t > 0.9 ? 1 - (t - 0.9) * 7 : 1), high: 0.8, sink: 0, limp, tone, bark: 0, rough: 0.7, seed: rnd() }, "needle");
    }
  }];
}

/** A line over the ground that wanders as it goes. */
function wander(rnd: Random, x: number, y: number, long: number, crook: number, steps: number): [number, number][] {
  const path: [number, number][] = [[x, y]];
  let a = rnd() * 6.283, turn = 0;
  for (let s = 0; s < steps; s++) { turn = turn * 0.4 + (rnd() - 0.5) * crook * 1.6; a += turn; const [px, py] = path[s]; path.push([px + (Math.cos(a) * long) / steps, py + (Math.sin(a) * long) / steps]); }
  return path;
}

function sticksFall(drop: Dropper, f: SticksFall, pictures: GroundPictures, rnd: Random, area: number): Many {
  const tones = linear(f.tones), skins = pictures.bits.twigs ?? [];
  return [Math.round(f.many * area), (_part, [x, y]) => {
    const long = within(rnd, f.long), thick = (f.thick[0] + (f.thick[1] - f.thick[0]) * rnd() ** 2) / 2, tone = oneOf(rnd, tones, 0.3), taper = 0.35 + 0.4 * rnd(), path = wander(rnd, x, y, long, f.crook ?? 0.35, 6), knot = rnd() * 6, skin = skins[Math.floor(rnd() * skins.length)];
    drop.rod({ path, radius: (t) => thick * (1 - taper * t) * (1 + 0.14 * Math.sin(t * 17 + knot)), high: 1, sink: f.sink ?? 0.12, limp: 0, tone, bark: skin ? 0.3 : f.bark ?? 0.8, rough: 0.9, seed: rnd(), skin, own: 0.45 }, "wood");
    // (A thicker one keeps the stubs of its side twigs.)
    if (thick > 0.0022 && rnd() < 0.6) {
      const at = path[2 + Math.floor(rnd() * 3)], side = wander(rnd, at[0], at[1], long * (0.12 + 0.25 * rnd()), f.crook ?? 0.35, 3), r = thick * 0.5;
      drop.rod({ path: side, radius: (t) => r * (1 - 0.6 * t), high: 1, sink: 0, limp: 0, tone, bark: skin ? 0.3 : f.bark ?? 0.8, rough: 0.9, seed: rnd(), skin, own: 0.45 }, "wood");
    }
  }];
}

function bladesFall(drop: Dropper, f: BladesFall, rnd: Random, area: number, there: Drifts): Many {
  const tones = linear(f.tones), tips = f.tips ? linear(f.tips) : null, mean = ((f.long[0] + f.long[1]) / 2) * ((f.wide[0] + f.wide[1]) / 2) * 0.75, way = rnd() * 6.283, combed = f.combed ?? 0, limp = f.limp ?? [0.3, 0.8];
  return [Math.round((f.deep * area) / mean), (_part, [x, y]) => {
    const long = within(rnd, f.long), wide = within(rnd, f.wide) / 2, a0 = combed ? way + (rnd() - 0.5) * 6.283 * (1 - combed) + (rnd() < 0.5 ? Math.PI : 0) : rnd() * 6.283, bow = (rnd() - 0.5) * 1.1, path: [number, number][] = [[x, y]];
    for (let s = 1; s <= 6; s++) { const a = a0 + bow * (s / 6); path.push([path[s - 1][0] + (Math.cos(a) * long) / 6, path[s - 1][1] + (Math.sin(a) * long) / 6]); }
    drop.rod({ path, radius: (t) => wide * (t < 0.6 ? 1 : 1 - ((t - 0.6) / 0.4) ** 1.6 * 0.85), high: 0.3, sink: 0, limp: within(rnd, limp), tone: there(oneOf(rnd, tones, 0.22), x, y), tip: tips ? there(oneOf(rnd, tips, 0.2), x, y) : undefined, bark: 0, rough: 0.7, seed: rnd() }, "grass");
  }];
}

function bitsFall(drop: Dropper, f: BitsFall, pictures: GroundPictures, rnd: Random, area: number): Many {
  const all = pictures.bits[f.of];
  if (!all?.length) throw new Error(`ground: no pictures of ${f.of}`);
  const cuts = (f.pick ?? all.map((_, i) => i)).map((i) => all[i]).filter(Boolean), tint = linearOf(f.tint ?? "#ffffff");
  return [Math.round(f.many * area), (_part, [x, y]) => {
    const cut = cuts[Math.floor(rnd() * cuts.length)], big = within(rnd, f.long), k = 0.85 + 0.3 * rnd(), t: Rgb = [tint[0] * k, tint[1] * k, tint[2] * k];
    // (`long` is the longer of its two sides, whichever way it lies in its picture.)
    drop.body(cut, { x, y, turn: rnd() * 6.283, long: cut.wide > 1 ? big / cut.wide : big, seed: rnd(), high: f.high * (0.85 + 0.3 * rnd()), sink: within(rnd, f.sink ?? [0.05, 0.2]), relief: f.relief ?? 1, slender: cut.wide < 0.3 }, t, f.rough ?? 0.7, f.as);
  }];
}

function mossFall(drop: Dropper, f: MossFall, pictures: GroundPictures, rnd: Random, area: number, there: Drifts): Many {
  const cuts = pictures.bits[`moss-${f.of}`];
  if (!cuts?.length) throw new Error(`ground: no pictures of ${f.of} moss`);
  const long = f.long ?? (f.of === "feather" ? [0.022, 0.042] : [0.026, 0.046]), mean = ((long[0] + long[1]) / 2) ** 2 * 0.5, tones = f.tones ? linear(f.tones) : null, brown = linearOf("#5d4a26"), mould = linearOf("#2b2b16");
  // One cushion is of one green: each shoot keeps a third of its own. The last picture (a shoot that has gone brown) is seldom used.
  const live = cuts.slice(0, -1), shared: Rgb = [0, 1, 2].map((i) => live.reduce((s, c) => s + c.mean[i], 0) / live.length) as unknown as Rgb;
  return [Math.round((f.deep * area) / mean), (part, [x, y]) => {
    const cut = f.of === "feather" && rnd() > 0.02 ? live[Math.floor(rnd() * live.length)] : cuts[Math.floor(rnd() * cuts.length)], big = within(rnd, long), k = (0.62 + 0.3 * part) * (0.85 + 0.3 * rnd()), own = there(shared.map((v, i) => (v + (cut.mean[i] - v) * 0.3) * k * [0.6, 0.92, 0.8][i]) as unknown as Rgb, x, y);
    if (f.of === "feather") drop.sheet(cut, { x, y, turn: rnd() * 6.283, long: big, seed: rnd(), over: false, curl: -0.25 - 0.3 * rnd(), bend: -0.1 - 0.3 * rnd(), wave: 0.6 * rnd(), limp: 0.72, thick: 0.0016 }, { tone: tones ? oneOf(rnd, tones, 0.2) : own, own: 0.25, spots: 0, brown, rot: 0.6 * Math.max(0, 1 - part * 1.6), mould, rough: 0.88 }, "moss");
    // (A tuft of stars: domed, leaning on its neighbours, so that they close to a carpet.)
    else drop.sheet(cut, { x, y, turn: rnd() * 6.283, long: big, seed: rnd(), over: false, curl: -0.3 - 0.2 * rnd(), bend: -0.3 - 0.2 * rnd(), wave: 0.3 * rnd(), limp: 0.6, thick: 0.003 }, { tone: tones ? oneOf(rnd, tones, 0.2) : own, own: 0.45, spots: 0, brown, rot: 0.75 * Math.max(0, 1 - part * 1.5), mould, rough: 0.9 }, "moss");
  }];
}

function* stonesFall(field: GroundField, drop: Dropper, f: StonesFall, pictures: GroundPictures, rnd: Random, seed: number, far: (part: number) => number): Generator<number, void> {
  const manner = { round: f.round, middle: f.middle, least: f.least, bedded: f.bedded, rough: f.jagged }, m = field.size / field.n;
  // (The same stones twice, for the large on as many points as they are wide.)
  const large = growStones(22, seed + 7, manner, Math.min(128, Math.max(28, Math.ceil((f.size[1] / m) * 0.8)))), small = growStones(22, seed + 7, manner, 28);
  const tones = linear(f.tones), tile = f.rock ? pictures.rocks[f.rock] : undefined, sink = f.sink ?? [0.05, 0.25], dustTone = linearOf(f.dustTone ?? "#6b5a45"), as = f.as ?? "stone", power = f.power ?? 2;
  if (f.rock && !tile) throw new Error(`ground: no picture of ${f.rock}`);
  const place = placer(field, rnd, f.patch, f.on, f.low, seed), had = drop.shareOf(as), area = field.size * field.size;
  const what = GROUND_KINDS.indexOf(as);
  // Sizes for a layer at a time, the large ones first; the small fall between them.
  for (let round = 0; round < 12; round++) {
    rnd.again(-2 - round);
    const sizes = sizesFor(rnd, f.cover * area * (round ? 0.35 : 0.9), f.size, power, 60000);
    for (let i = 0; i < sizes.length; i++) {
      const [long, own] = sizes[i];
      rnd.again(round * 65536 + own);
      let at = place();
      // (After the first layer, only where the ground still shows: or they would lie in towers with holes between.)
      for (let tries = 0; round && at && tries < 40 && field.kind[Math.floor((at[1] / field.size) * field.n) * field.n + Math.floor((at[0] / field.size) * field.n)] === what; tries++) at = place();
      if (!at) continue;
      const big = long / m > 30, set = big ? large : small;
      drop.stone(set[Math.floor(rnd() * set.length)], { x: at[0], y: at[1], turn: rnd() * 6.283, long, seed: rnd(), sink: within(rnd, sink), rolls: 7 },
        { tone: oneOf(rnd, tones, 0.22), tile, tileWide: 0.35, tileStill: f.grain === "ground", own: f.own ?? 0.85, flecks: f.flecks ?? 0.3, bands: f.bands ?? 0, pits: f.pits, dust: (f.dust ?? 0.35) * (0.5 + rnd()), dustTone, rough: f.rough ?? 0.75 }, as);
      if (i % BREATH === BREATH - 1) yield far((round + i / sizes.length) / 12);
    }
    // (On stones that lie there already it is a layer laid once: how much still shows through cannot be told from their kind.)
    if (had > 0.25 || drop.shareOf(as) - had >= f.cover * 0.97 || drop.shareOf(as) > 0.985) break;
  }
}

function rootsFall(field: GroundField, drop: Dropper, f: RootsFall, pictures: GroundPictures, rnd: Random): void {
  const tones = linear(f.tones), skins = (pictures.bits.twigs ?? []).filter((_, i) => i !== 2);
  /** One root and what parts from it, half sunk, here and there under the ground altogether. */
  const root = (x: number, y: number, long: number, thick: number, way: number, sink: number, tone: Rgb, depth: number) => {
    const steps = 18, path: [number, number][] = [[x, y]], knot = rnd() * 6;
    let a = way, turn = 0;
    for (let s = 0; s < steps; s++) { turn = turn * 0.55 + (rnd() - 0.5) * 0.5; a += turn; const [px, py] = path[s]; path.push([px + (Math.cos(a) * long) / steps, py + (Math.sin(a) * long) / steps]); }
    if (depth < 2) for (let k = 0; k < 3 - depth; k++) { const at = 3 + Math.floor(rnd() * (steps - 6)), t = at / steps, side = rnd() < 0.5 ? 1 : -1, [px, py] = path[at], [qx, qy] = path[at + 1]; root(px, py, long * (0.25 + 0.3 * rnd()), thick * (1 - 0.75 * t) * (0.4 + 0.3 * rnd()), Math.atan2(qy - py, qx - px) + side * (0.5 + 0.5 * rnd()), sink * 0.9, tone, depth + 1); }
    drop.rod({ path, radius: (t) => thick * (1 - 0.8 * t) * (1 + 0.16 * Math.sin(t * 21 + knot) + 0.1 * Math.sin(t * 47 + knot * 3)), high: 0.8, sink, limp: 0.75, tone, bark: 0.5, rough: 0.85, seed: rnd(), skin: skins[Math.floor(rnd() * skins.length)], own: 0.25, dive: depth ? 1.1 : 1.8, bank: 0.55 }, "wood");
  };
  for (let i = 0; i < f.many; i++) { rnd.again(i); root(rnd() * field.size, rnd() * field.size, field.size * (0.6 + 0.35 * rnd()), within(rnd, f.thick) / 2, rnd() * 6.283, within(rnd, f.sink), oneOf(rnd, tones, 0.15), 0); }
}

/** Fine earth, sand or dust run into the hollows until it has buried so much of the ground. */
function fill(field: GroundField, share: number, a: Rgb, b: Rgb, uneven: number, roughness: number, what: number, seed: number): void {
  const { n, size, height, color, rough, lean, kind } = field, m = size / n, near = softened(height, n, 0.05 / m, 2), over = new Float32Array(n * n), swell = noiseField(n, Math.round(size / 0.2), 4, seed + 61), grit = noiseField(n, Math.round(size / 0.005), 2, seed + 62), tint = noiseField(n, 4, 4, seed + 63, 0.6);
  for (let i = 0; i < over.length; i++) over[i] = height[i] - near[i] - swell[i] * uneven * 0.5;
  const level = quantileOf(over, share);
  for (let i = 0; i < over.length; i++) {
    const deep = level - over[i];
    if (deep <= 0) continue;
    const w = clamp01(deep / 0.0012), t = clamp01(0.5 + tint[i] * 0.6), k = 1 + grit[i] * 0.2;
    height[i] += deep;
    for (let c = 0; c < 3; c++) color[i * 3 + c] += ((a[c] + (b[c] - a[c]) * t) * k - color[i * 3 + c]) * w;
    rough[i] += (roughness - rough[i]) * w;
    if (w > 0.5) { kind[i] = what; lean[i * 2] = 0; lean[i * 2 + 1] = 0; }
  }
}

function press(field: GroundField, flat: number, share: ((u: number, v: number) => number) | null): void {
  const { n, size, height } = field, broad = softened(height, n, 0.06 / (size / n), 2), near = softened(height, n, 0.004 / (size / n), 1);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, k = flat * (share ? share(x / n, y / n) : 1), up = near[i] - broad[i];
    // (What stands up is trodden down; a hollow stays one.)
    height[i] = height[i] - (up > 0 ? up * k : up * k * 0.35) - (height[i] - near[i]) * k * 0.3;
  }
}

/** Rain darkens it, water stands in its hollows, snow lies on what is open to the sky. */
function weather(field: GroundField, recipe: GroundRecipe, seed: number): void {
  const { n, size, height, color, rough, lean, kind } = field, m = size / n, wet = recipe.wet ?? 0;
  if (wet > 0) for (let i = 0; i < n * n; i++) {
    // (Water in its pores: darker, the more so the rougher it was dry, and a little deeper in colour.)
    const k = 1 - wet * 0.5 * clamp01(rough[i] * 1.3 - 0.25), l = 0.2126 * color[i * 3] + 0.7152 * color[i * 3 + 1] + 0.0722 * color[i * 3 + 2];
    for (let c = 0; c < 3; c++) color[i * 3 + c] = Math.max(0, l + (color[i * 3 + c] - l) * (1 + 0.18 * wet)) * k;
    rough[i] += (0.3 - rough[i]) * wet * 0.75;
  }
  if (recipe.water) {
    const level = quantileOf(softened(height, n, 0.004 / m, 1), recipe.water), tone = linearOf(recipe.waterTone ?? "#3a3022"), what = GROUND_KINDS.indexOf("water");
    for (let i = 0; i < n * n; i++) {
      const deep = level - height[i];
      if (deep > 0) {
        const t = 1 - Math.exp(-deep / 0.018), w = clamp01(deep / 0.0015);
        for (let c = 0; c < 3; c++) color[i * 3 + c] = color[i * 3 + c] * (1 - 0.45 * w) * (1 - t) + tone[c] * t;
        rough[i] += (0.04 - rough[i]) * w; height[i] = level; lean[i * 2] *= 1 - w; lean[i * 2 + 1] *= 1 - w;
        if (w > 0.5) kind[i] = what;
      } else {
        const near = Math.exp(deep / 0.006);
        for (let c = 0; c < 3; c++) color[i * 3 + c] *= 1 - 0.45 * near * (1 - wet);
        rough[i] += (0.32 - rough[i]) * near;
      }
    }
  }
  if (recipe.snow) snowOn(field, recipe.snow, seed);
  if (recipe.frost) frostOn(field, recipe.frost, seed);
}

/** Rime: a skin of white needles on whatever sticks out into the cold air, leaf edges and blades before the ground they lie on. */
function frostOn({ n, size, height, color, rough, kind }: GroundField, f: number, seed: number): void {
  const m = size / n, near = softened(height, n, 0.004 / m, 2), sky = openness(height, n, m), grain = noiseField(n, Math.round(size / 0.0022), 2, seed + 91, 0.7), patch = noiseField(n, 5, 4, seed + 92, 0.6), snow = GROUND_KINDS.indexOf("snow"), water = GROUND_KINDS.indexOf("water");
  for (let i = 0; i < n * n; i++) {
    if (kind[i] === snow || kind[i] === water) continue;
    const out = smooth(-0.0012, 0.0016, height[i] - near[i]), w = clamp01(smooth(1.02 - f * 0.95, 1.5 - f * 0.75, out * 0.75 + sky[i] * 0.45 + patch[i] * 0.16 + grain[i] * 0.3)) * (0.5 + 0.4 * f), l = 0.74 + 0.1 * grain[i];
    color[i * 3] += (l * 0.94 - color[i * 3]) * w; color[i * 3 + 1] += (l * 0.985 - color[i * 3 + 1]) * w; color[i * 3 + 2] += (l * 1.04 - color[i * 3 + 2]) * w;
    rough[i] += (0.7 - rough[i]) * w; height[i] += Math.max(0, grain[i]) * w * 0.0005;
  }
}

/**
 * Snow: it lies as a blanket over what is under it, thick in the hollows and thin on the heights, and stays as a cap on
 * what is flat enough to hold it. Little of it lies in patches; what is steep, or lies in under something, stays bare.
 */
function snowOn({ n, size, height, color, rough, lean, kind }: GroundField, s: number, seed: number): void {
  const m = size / n, deep = 0.045 * Math.min(1, s) ** 2.6, what = GROUND_KINDS.indexOf("snow");
  const skin = softened(height, n, 0.0025 / m, 2), near = softened(height, n, (0.006 + deep) / m, 2), wide = softened(height, n, (0.02 + deep * 2) / m, 2), sky = openness(softened(height, n, 0.005 / m, 1), n, m);
  const drift = noiseField(n, 4, 4, seed + 71, 0.55), patch = noiseField(n, Math.round(size / 0.05), 4, seed + 73, 0.6), grain = noiseField(n, Math.round(size / 0.0028), 2, seed + 72), lies = new Float32Array(n * n);
  for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i++) {
    const e = skin[y * n + (x + 1 === n ? 0 : x + 1)], d = skin[(y + 1 === n ? 0 : y + 1) * n + x], steep = Math.hypot(e - skin[i], d - skin[i]) / m, open = clamp01((sky[i] - 0.3) * 1.7);
    const falls = deep * Math.max(0.15, 1 + 0.55 * drift[i] + 0.5 * patch[i] * (1 - s)) * open;
    const cap = height[i] + falls * smooth(0.95, 0.35, steep), blanket = Math.min(near[i], wide[i] + deep) + falls * 0.75, top = Math.max(cap, blanket);
    lies[i] = Math.max(0, top - height[i]);
  }
  // (Where it ends it is round, not cut: as thick there as it is on the average near by.)
  const round = softened(lies, n, (0.0015 + deep * 0.3) / m, 2);
  for (let i = 0; i < n * n; i++) {
    const over = Math.min(lies[i], round[i] * 1.25), w = smooth(0.0007, 0.0034, over + grain[i] * 0.0007);
    if (w <= 0) continue;
    const light = 0.87 + grain[i] * 0.04;
    height[i] += (over + (Math.max(skin[i], height[i]) - height[i]) * 0.6) * w;
    color[i * 3] += (light * 0.975 - color[i * 3]) * w; color[i * 3 + 1] += (light - color[i * 3 + 1]) * w; color[i * 3 + 2] += (Math.min(1, light * 1.035) - color[i * 3 + 2]) * w;
    rough[i] += (0.62 - rough[i]) * w; lean[i * 2] *= 1 - w; lean[i * 2 + 1] *= 1 - w;
    if (w > 0.5) kind[i] = what;
  }
}
export type { StoneShape };
