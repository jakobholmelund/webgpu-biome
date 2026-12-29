// A range (`raiseRange`) as the skyline of a place: one mesh, fine where the land is broken; walls, ledges, fallen rock, snow,
// grass and wood by where each would be. It throws its shade over the whole valley, so that at evening the meadow is dark
// while the summits still stand in the sun.

import * as THREE from "three/webgpu";
import { Fn, Loop, cameraPosition, clamp, dot, float, floor, fract, length, max, mix, normalize, positionWorld, pow, select, sin, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import { pipelinesOf } from "webgpu-stage";
import type { MountainRange } from "../../src/index.ts";
import { type Where, sunAtHour } from "../grove/hours.ts";
import { evenMesh } from "../grove/land.ts";
import { createBeyond, farther } from "./beyond.ts";
import { type Stone, createCrag } from "./crag.ts";
import type { Skyline, SkylineOptions } from "./make.ts";
import { gradNoise2 } from "./noise.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;

export interface RangeLook {
  /** How thick the wood stands at a place (0..1), by its height, its steepness (0 flat, 1 upright), how hollow it lies (-1..1) and how much land drains through it (m²). */
  wood(x: number, z: number, y: number, steep: number, hollow: number, flow: number): number;
  /** Above this grass gives way to fallen rock, and above that snow lies the year round (m over the water). */
  bare: number; snow: number;
  /** The wood's colour, seen from so far that it is one: made from the needles' own at a height (m over the water, ragged) and a place. Left out: spruces everywhere. */
  leaves?(needles: Vec3, up: Float, xz: Vec2): Vec3;
  /** Drawn from here outward (m from the middle of the place) to here. */
  from: number; to: number;
  /** Toward the sun at noon (x, z, one long): the other side keeps more snow. */
  noon: readonly [number, number];
  stone?: Stone;
  /** Which mountains stand far behind, and which way the place opens (radians from the north, clockwise): there they stand in the gaps. */
  seed?: number; faces?: number;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
/** Dots along a side of the picture of what the range shades. */
const SHADE = 768;

/** What a grid of heights says of each of its points: its slope, and how it lies to what is round it, near and far. */
export function survey(range: MountainRange) {
  const { n, cell, heights: h } = range, soft = blurred(blurred(h, n, 5), n, 5), broad = blurred(blurred(h, n, 20), n, 20);
  return {
    /** How it falls toward east and south (m a metre). */
    fall: (k: number) => { const i = k % n, j = (k / n) | 0; return [(h[j * n + Math.min(n - 1, i + 1)] - h[j * n + Math.max(0, i - 1)]) / (2 * cell), (h[Math.min(n - 1, j + 1) * n + i] - h[Math.max(0, j - 1) * n + i]) / (2 * cell)] as const; },
    /** Metres over the mean of what is round it: under 0 in a gully, over it on a ridge. */
    soft, near: (k: number) => h[k] - soft[k], far: (k: number) => h[k] - broad[k],
  };
}

/** Summits that stand: a crest one or two cells wide is a row of needles, so what is narrower than three cells goes into the mass beside it, in blocks, and only a tower here and there is left. The great summits keep their height, on a foot broad enough to carry it. */
export function crested(range: MountainRange): Float32Array {
  const { n, cell, x0, z0, heights: h, top } = range, out = h.slice();
  // The least (or the most) of a point and its eight neighbours.
  const most = (src: Float32Array, sign: 1 | -1) => {
    const pass = (from: Float32Array, step: number) => { const to = from.slice(); for (let k = step; k < n * n - step; k++) { const v = sign * from[k], a = sign * from[k - step], b = sign * from[k + step]; to[k] = sign * (a > v ? (b > a ? b : a) : b > v ? b : v); } return to; };
    return pass(pass(src, 1), n);
  };
  const open = most(most(h, -1), 1), shut = most(most(h, 1), -1), from = 0.38 * top;
  for (let j = 2; j < n - 2; j++) for (let i = 2; i < n - 2; i++) {
    const k = j * n + i, much = smooth(from, from + 40, h[k]);
    if (!much) continue;
    const x = x0 + i * cell, z = z0 + j * cell, needle = h[k] - open[k], tower = smooth(0.2, 0.34, gradNoise2(x / 74 + 5.5, z / 74, 91));
    const block = 9 * gradNoise2(Math.floor(x / 19 + 0.35 * z / 19) * 0.77 + 0.4, Math.floor(z / 19 - 0.35 * x / 19) * 0.83 + 0.3, 17) * smooth(2, 12, needle + shut[k] - h[k]);
    out[k] = h[k] + much * ((open[k] * 0.62 + shut[k] * 0.38 - h[k]) * (1 - 0.8 * tower) + block);
  }
  for (let j = 16; j < n - 16; j += 1) for (let i = 16; i < n - 16; i += 1) {
    const k = j * n + i, y = h[k];
    if (y < from || y < h[k - 1] || y < h[k + 1] || y < h[k - n] || y < h[k + n]) continue;
    let first = true;
    for (let b = -14; b <= 14 && first; b += 2) for (let a = -14; a <= 14; a += 2) if ((a || b) && h[k + b * n + a] > y) { first = false; break; }
    if (!first) continue;
    for (let b = -9; b <= 9; b++) for (let a = -9; a <= 9; a++) {
      const q = k + b * n + a, far = Math.hypot(a, b) * cell, round = Math.atan2(b, a), broken = 17 * gradNoise2((i + a) * 0.37, (j + b) * 0.37, 23), lean = 1.05 + 0.28 * Math.sin(3 * round + k) + 0.2 * Math.sin(2 * round + 1.7 * k);
      out[q] += Math.max(0, y - 4 - 1.75 * lean * Math.max(0, far - 6.5) + broken - out[q]) * smooth(from, from + 40, h[q]);
    }
  }
  // What still stands alone, a cell or two wide with air on both sides, is a slab on edge and not a tower: down to a little over what is beside it.
  const bare = most(most(out, -1), 1);
  for (let k = 0; k < n * n; k++) if (h[k] > from) out[k] = Math.min(out[k], bare[k] + 9);
  return out;
}

/** Toward the sun at the middle of the day (x, z, one long). */
export function noonOf(where: Where, date: number): [number, number] { const [x, , z] = sunAtHour(13, date, where), l = Math.hypot(x, z) || 1; return [x / l, z / l]; }

/** Which way one looks from a view of a place (radians from the north, clockwise). */
export const bearingOf = ([x, z, tx, tz]: readonly [number, number, number, number, number]): number => Math.atan2(tx - x, z - tz);

/** A range as it is drawn: its maps and its mesh, in plain numbers. `heights`: its crests made whole, `soft`: their mean round about, `skyline`: how high it stands (height over distance), the whole way round from the north. */
export interface LaidRange extends Pick<MountainRange, "n" | "cell" | "x0" | "z0" | "beds"> { heights: Float32Array; soft: Float32Array; grown: Uint8Array; high: Uint16Array; skyline: Float32Array; at: Float32Array; index: Uint32Array }
export function layRange(range: MountainRange, look: Pick<RangeLook, "wood" | "from" | "to">): LaidRange {
  const { n, cell, x0, z0, beds, flow } = range, h = crested(range), all = n * n;
  const lies = survey({ ...range, heights: h }), grown = new Uint8Array(all * 4), high = new Uint16Array(all), skyline = new Float32Array(720);
  for (let k = 0; k < all; k++) {
    const x = x0 + (k % n) * cell, z = z0 + ((k / n) | 0) * cell, away = Math.sqrt(x * x + z * z), y = h[k], q = k * 4;
    if (away < look.to + 20) { const [gx, gz] = lies.fall(k); grown[q] = 255 * clamp01(look.wood(x, z, y, 1 - 1 / Math.sqrt(gx * gx + 1 + gz * gz), -lies.near(k) / 12, flow[k])); }
    grown[q + 1] = 255 * smooth(6, 9.6, Math.log(flow[k]));
    grown[q + 2] = 255 * clamp01(0.55 + lies.far(k) / 150);
    grown[q + 3] = 255;
    high[k] = THREE.DataUtils.toHalfFloat(y);
    if (y > 0 && away > look.from && away < look.to) { const a = (Math.floor((Math.atan2(x, -z) / Math.PI + 2) * 360) + 720) % 720; if (y > skyline[a] * away) skyline[a] = y / away; }
  }
  const { corners, triangles } = evenMesh(h, n, (i, j) => 0.3 + 0.0011 * Math.hypot(x0 + i * cell, z0 + j * cell)), at: number[] = [], far = new Float32Array(corners.length), torn = new Uint8Array(corners.length);
  corners.forEach((k, q) => {
    const x = x0 + (k % n) * cell, z = z0 + Math.floor(k / n) * cell;
    far[q] = Math.hypot(x, z);
    torn[q] = h[k] > 0.4 * range.top && lies.far(k) > 12 ? 1 : 0;
    // (Along the crest off the grid's lines, which show against the sky.)
    const off = torn[q] ? 1.7 : 0;
    at.push(x + off * gradNoise2(k * 0.713, 3.3, 5) * 1.6, h[k] - 1.6 * smooth(look.from + 60, look.from, far[q]), z + off * gradNoise2(k * 0.713, 9.7, 6) * 1.6);
  });
  let index: number[] = [];
  for (let t = 0; t < triangles.length; t += 3) {
    const a = triangles[t], b = triangles[t + 1], c = triangles[t + 2], outer = Math.max(far[a], far[b], far[c]);
    // (Neither what the place itself draws, nor what lies behind the sky.)
    if (outer > look.from && outer < look.to && Math.max(at[a * 3 + 1], at[b * 3 + 1], at[c * 3 + 1]) > -0.4) index.push(a, b, c);
  }
  // Toward the summits each triangle in four, their new corners out of line: an edge of broken rock against the sky. (Where a whole one
  // lies beside them they stay in line, or there would be a crack. And no farther out for a long side: a slab would lean out of the wall.)
  const halves = new Map<number, number>(), fine: number[] = [], split = (t: number) => torn[index[t]] && torn[index[t + 1]] && torn[index[t + 2]], edge = (a: number, b: number) => (a < b ? a * 1e6 + b : b * 1e6 + a);
  for (let t = 0; t < index.length; t += 3) if (split(t)) for (let e = 0; e < 3; e++) { const key = edge(index[t + e], index[t + ((e + 1) % 3)]); halves.set(key, (halves.get(key) ?? 0) - 1); }
  const half = (a: number, b: number) => {
    const key = edge(a, b), was = halves.get(key)!;
    if (was >= 0) return was;
    const q = at.length / 3, free = was === -2 ? 0.34 * Math.min(7, Math.hypot(at[a * 3] - at[b * 3], at[a * 3 + 1] - at[b * 3 + 1], at[a * 3 + 2] - at[b * 3 + 2])) : 0;
    for (let c = 0; c < 3; c++) at.push((at[a * 3 + c] + at[b * 3 + c]) / 2 + free * gradNoise2(q * 0.713 + c * 31.7, c * 5.3 + 0.4, 9));
    halves.set(key, q);
    return q;
  };
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    if (!split(t)) { fine.push(a, b, c); continue; }
    const ab = half(a, b), bc = half(b, c), ca = half(c, a);
    fine.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  }
  index = fine;
  return { n, cell, x0, z0, beds, heights: h, soft: lies.soft, grown, high, skyline, at: Float32Array.from(at), index: Uint32Array.from(index) };
}

/** What of a range's look is drawn, and not laid. */
export type RangeDress = Pick<RangeLook, "bare" | "snow" | "leaves" | "noon" | "stone" | "seed" | "faces">;
/** `become`: another look, and with `next` another range in its stead, as large and in the same place. (The colour of its wood stays.) */
export function createRange(o: SkylineOptions, range: LaidRange, look: RangeDress): Skyline & { become(look: RangeDress, next?: LaidRange): void } {
  const { n, cell, x0, z0, heights, soft, grown, high } = range, side = n * cell, noon = uniform(new THREE.Vector2(...look.noon)), beds = uniform(0), warmth = uniform(0);
  const stoneOf = ({ stone = { ribs: 0.5, beds: 0.5, warm: 0.5 } }: RangeDress) => { beds.value = 0.35 + stone.beds; warmth.value = stone.warm; return stone; };
  const done: { dispose(): void }[] = [];
  const picture = (data: Uint8Array | Uint16Array, format: THREE.PixelFormat, type: THREE.TextureDataType, mips: boolean) => {
    const t = new THREE.DataTexture(data as Uint8Array<ArrayBuffer>, n, n, format, type);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    t.generateMipmaps = mips;
    t.anisotropy = mips ? 8 : 1;
    t.needsUpdate = true;
    done.push(t);
    return t;
  };
  const grownMap = picture(grown, THREE.RGBAFormat, THREE.UnsignedByteType, true), highMap = picture(high, THREE.RedFormat, THREE.HalfFloatType, false);
  const crag = createCrag({ renderer: o.renderer, heights, soft, flowed: grownMap, n, cell, x0, z0, beds: range.beds, stone: stoneOf(look) });
  const inMap = (xz: Vec2) => xz.sub(vec2(x0, z0)).div(cell).add(0.5).div(n) as unknown as Vec2, behind = createBeyond(o, { heights: highMap, rock: crag.map, inMap, noon: noon as unknown as Vec2 }, range.skyline, look.seed, look.faces);
  done.push(crag, behind);
  let rock = false;

  // ---- What it shades ----
  // Red: how much of the sun reaches the land. Green: how high its shade stands there (m), blue: how soft its edge is (m). A wall is
  // twenty times as high as this picture's dots are wide: told by its own height, the edge of the shade on it has no steps.
  const target = new THREE.RenderTarget(SHADE, SHADE, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, samples: 0 });
  target.texture.colorSpace = THREE.NoColorSpace;
  target.texture.minFilter = target.texture.magFilter = THREE.LinearFilter;
  target.texture.generateMipmaps = false;
  target.texture.name = "place-range-light";
  const toward = uniform(new THREE.Vector3(0, 1, 0)), laying = new THREE.MeshBasicNodeMaterial({ fog: false, depthTest: false, depthWrite: false });
  laying.fragmentNode = Fn(() => {
    const at = uv().toConst(), across = vec2(toward.x, toward.z), flat = max(length(across), 1e-3).toConst(), way = across.div(flat).toConst(), climb = toward.y.div(flat).toConst(), top = float(-900).toVar(), where = float(1).toVar();
    const ask = (t: Float) => { const v = texture(highMap, at.add(way.mul(t).div(side))).level(float(0)).r.sub(climb.mul(t)).toVar(); where.assign(select(v.greaterThan(top), t, where)); top.assign(max(top, v)); };
    // (From here toward the sun, in longer and longer steps, and then once more round what stood highest before it.)
    Loop(40, ({ i }) => { ask(pow(float(i).add(1), 1.62).mul(4).toVar() as unknown as Float); });
    const first = where.toConst();
    Loop(8, ({ i }) => { ask(first.mul(float(i).sub(3.5).mul(0.011).add(1)).toVar() as unknown as Float); });
    const soft = where.mul(0.013).add(2.5).toConst(), up = texture(highMap, at).level(float(0)).r.add(1.5);
    return vec4(clamp(up.sub(top).div(soft).add(0.5), 0, 1), top, soft, 1);
  })();
  const quad = new THREE.QuadMesh(laying), litMap = texture(target.texture), light = (xz: Vec2): Float => litMap.sample(clamp(inMap(xz), 0.001, 0.999)).level(float(0)).r as unknown as Float;
  let owed = 2;

  // ---- The land itself ----
  const shapeOf = ({ at, index }: LaidRange) => new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(at, 3)).setIndex(new THREE.BufferAttribute(index, 1));

  const mat = new THREE.MeshBasicNodeMaterial({ fog: false });
  mat.colorNode = Fn(() => {
    const at = positionWorld, flat = vec2(at.x, at.z), place = inMap(flat as unknown as Vec2), close = texture(crag.map, place).toVar(), grows = texture(grownMap, place).toVar(), slant = close.xy.mul(2).sub(1);
    const own = normalize(vec3(slant.x, max(float(1).sub(dot(slant, slant)), 0.02).sqrt(), slant.y)).toVar(), steep = float(1).sub(own.y).toVar(), rib = close.z, fallen = close.w, gully = rib.oneMinus();
    const vast = texture(o.noise, flat.div(1700)), mid = texture(o.noise, flat.div(210)), small = texture(o.noise, flat.div(47));
    // On a wall the picture has to run with the height, or it would be drawn out down it: seen from the side the wall faces.
    const east = smoothstep(0.42, 0.58, own.x.abs().div(own.x.abs().add(own.z.abs()).add(1e-4))).toVar();
    const onWall = (across: number, high: number, off: number) => mix(texture(o.noise, vec2(flat.x.div(across), at.y.div(high)).add(off)), texture(o.noise, vec2(flat.y.div(across), at.y.div(high)).add(off + 0.41)), east);
    const crack = onWall(78, 190, 0.37).toVar(), wall = onWall(430, 380, 0).toVar(), wallness = smoothstep(0.2, 0.42, steep).toVar();
    const rag = mid.g.sub(0.5).mul(0.9).add(mid.b.sub(0.5).mul(0.5)).add(small.g.sub(0.5).mul(0.6)).toVar(), up = at.y.add(rag.mul(60)).toVar();
    // How much of a wall a dot of the picture takes in (m): what is finer than that is left out.
    const dot1 = cameraPosition.distance(at).mul(0.0009);
    // Broken stone of a stride or two: without it a wall looks out of focus behind sharp trees.
    const grit = onWall(17, 29, 0.13).toVar(), chip = smoothstep(0.07, 0.012, grit.g.sub(0.5).abs()).mul(smoothstep(0.42, 0.6, crack.r.mul(0.6).add(grit.r.mul(0.4)))).mul(wallness).toVar();

    // ---- Its beds ---- as they were laid (`bedAt` in src/world/range.ts), and thinner ones in them: each a wall with a ledge on top, broken off here and there.
    const b = at.y.add(flat.x.mul(0.11)).sub(flat.y.mul(0.06)).div(range.beds).toVar(), bed = sin(b.mul(3.14).add(sin(b.mul(1.37)).mul(1.3)).add(sin(b.mul(0.61).add(2)).mul(0.8))).mul(0.5).add(0.5);
    // (No two beds are as thick or stand out as far as each other: even lines would look drawn on.)
    const ledge = (even: Float, whole: Float) => { const v = even.add(sin(even.mul(2.3)).mul(0.32)).toVar(), f = fract(v).toVar(), broken = whole.mul(smoothstep(0.1, 0.85, fract(floor(v).mul(0.7549)))).toVar(); return { top: smoothstep(0, 0.1, f).mul(smoothstep(0.34, 0.2, f)).mul(broken), under: smoothstep(0.24, 0.36, f).mul(smoothstep(0.72, 0.36, f)).mul(broken) }; };
    const thick = ledge(b.mul(2.6).add(wall.r.mul(3.2)).add(crack.r.mul(0.8)).add(rib.mul(0.5)) as unknown as Float, smoothstep(0.42, 0.66, wall.g.mul(0.5).add(crack.r.mul(0.5))).mul(wallness) as unknown as Float), thin = ledge(b.mul(8.3).add(wall.g.mul(3)).add(crack.r.mul(1.6)).add(rib.mul(0.9)) as unknown as Float, smoothstep(0.46, 0.66, crack.g.mul(0.5).add(wall.g.mul(0.5))).mul(wallness).mul(smoothstep(2.2, 0.9, dot1)) as unknown as Float);
    const ledges = thick.top.mul(0.6).add(thin.top.mul(0.22)).mul(beds).toVar(), under = thick.under.mul(0.8).add(thin.under.mul(0.3)).mul(beds).toVar();

    // Upright cracks, thin and dark, that end where a bed does.
    const joint = smoothstep(0.075, 0.015, crack.g.sub(0.5).abs()).mul(0.75).add(smoothstep(0.06, 0.012, crack.a.sub(0.5).abs()).mul(0.5)).mul(smoothstep(0.36, 0.6, wall.b.mul(0.6).add(crack.r.mul(0.4)))).mul(wallness).toVar();

    // ---- What it is of ----
    const warm = mix(vec3(0.93, 0.985, 1.06), vec3(1.14, 1, 0.83), clamp(vast.g.sub(0.5).mul(1.1).add(wall.r.sub(0.5).mul(1.5)).add(warmth), 0, 1));
    const rock = mix(vec3(0.085, 0.085, 0.09), vec3(0.246, 0.237, 0.226), wall.g.mul(0.5).add(wall.b.mul(0.3)).add(bed.mul(0.2)).add(crack.a.mul(0.3)).add(rib.mul(0.34)).sub(0.36).clamp(0, 1)).mul(warm)
      // (Dark where water runs down it, and its cracks.)
      .mul(float(1).sub(smoothstep(0.55, 0.95, gully).mul(wall.a).mul(0.5))).mul(float(1).sub(under.mul(0.42))).mul(float(1).sub(joint.mul(0.4))).mul(float(1).sub(chip.mul(0.38))).mul(grit.b.sub(0.5).mul(0.5).add(1)).mul(smoothstep(0.2, 0.46, crack.b.mul(0.55).add(crack.g.mul(0.45))).mul(0.3).add(0.72));
    const scree = mix(vec3(0.235, 0.228, 0.218), vec3(0.335, 0.323, 0.304), mid.b.mul(0.4).add(small.b.mul(0.3)).add(fallen.mul(0.4)).clamp(0, 1)).mul(warm).mul(mix(float(0.9), float(1.05), small.a));
    const turf = mix(vec3(0.062, 0.078, 0.028), vec3(0.142, 0.142, 0.058), mid.g.mul(0.5).add(mid.a.mul(0.5)));
    // (Under the trees that stand there, and all there is to see of those that do not.)
    const needles = mix(vec3(0.018, 0.029, 0.014), vec3(0.06, 0.08, 0.034), crack.b.mul(0.6).add(small.b.mul(0.4))), wood = look.leaves?.(needles as unknown as Vec3, up as unknown as Float, flat as unknown as Vec2) ?? needles;

    const upright = smoothstep(0.24, 0.36, steep.add(crack.g.sub(0.5).mul(0.14)).sub(ledges.mul(0.1))).toVar(), barren = smoothstep(look.bare - 50, look.bare + 60, up.sub(grows.g.mul(26))).toVar();
    const stones = max(max(barren, smoothstep(0.3, 0.6, fallen.add(gully.sub(0.5).mul(0.7)).add(small.g.sub(0.5).mul(0.25)))), smoothstep(0.12, 0.2, steep.add(mid.g.sub(0.5).mul(0.07))).mul(smoothstep(0.45, 0.75, mid.r.mul(0.25).add(barren.mul(0.8)).add(gully.sub(0.5).mul(0.6))))).toVar();
    const trees = grows.r.mul(smoothstep(0.1, 0.5, grows.r.add(mid.b.sub(0.5).mul(0.3)))).mul(smoothstep(0.6, 0.25, fallen)).toVar();
    // Snow: from a height that is lower on the side turned from the sun, in the gullies and on the ledges. It holds on no wall.
    const shady = dot(own.xz, noon).negate().toVar(), cold = up.sub(look.snow).add(shady.mul(mix(float(20), float(60), smoothstep(-0.1, 0.1, shady)))).add(gully.sub(0.5).mul(165).mul(wallness.mul(0.7).add(0.3))).add(float(0.55).sub(grows.b).mul(60)).add(grows.g.mul(40)).add(ledges.mul(30)).add(crack.a.sub(0.5).mul(34)).add(grit.a.sub(0.5).mul(44)).toVar();
    const holds = smoothstep(0.49, 0.385, steep.sub(grows.g.mul(0.12)).sub(ledges.mul(0.2)).sub(smoothstep(0.5, 0.8, gully).mul(0.24)).add(rib.mul(0.08)).add(crack.b.sub(0.5).mul(0.17)).add(crack.g.sub(0.5).mul(0.12)).add(grit.g.sub(0.5).mul(0.2)));
    const snow = smoothstep(-5, 16, cold).mul(holds).toVar();
    const ground = mix(mix(turf, scree, stones), rock, upright).toVar(), colour = mix(mix(ground, wood, trees.mul(0.92)), vec3(0.8, 0.83, 0.88), snow).toVar();

    // ---- Its light ----
    const rough = mix(mix(float(0.22), float(0.6), upright), float(0.1), snow);
    const lean = vec3(crack.b.sub(0.5).add(wall.b.sub(0.5).mul(0.8)), crack.b.sub(0.5).mul(trees).mul(1.6), crack.a.sub(0.5).add(wall.a.sub(0.5).mul(0.8))).add(vec3(grit.b.sub(0.5), grit.r.sub(0.5).mul(0.7), grit.a.sub(0.5)).mul(wallness).mul(1.1)).mul(rough);
    const n1 = normalize(own.add(lean).add(vec3(0, ledges.mul(0.75).sub(under.mul(0.12)), 0))).toVar(), open = mix(mix(float(0.78), float(0.5), upright), float(1.04), smoothstep(0.02, 0.62, rib)).mul(grows.b.mul(0.5).add(0.68)).mul(float(1).sub(under.mul(0.3))).clamp(0, 1.12).mul(mix(float(1), crack.b.mul(0.8).add(0.45), trees)).toVar();
    // (A rib stands out into the sun before the gully beside it does.)
    const shade = litMap.sample(clamp(place, 0.001, 0.999) as unknown as Vec2).level(float(0)), lit1 = smoothstep(-0.5, 0.5, at.y.add(1.5).add(rib.sub(0.5).mul(7)).sub(shade.g).div(shade.b));
    const facing = max(dot(n1, o.sun), 0).mul(smoothstep(-0.06, 0.14, dot(own, o.sun))).mul(mix(smoothstep(0, 0.5, rib.add(dot(own, o.sun).mul(0.6))), float(1), 0.35));
    // (The sky is brighter on the sun's side: so a face in the shade has its forms too.)
    const lit = colour.mul(o.sunTint.mul(facing).mul(o.cloud(flat as unknown as Vec2)).mul(lit1).add(o.shadeTint.mul(n1.y.mul(0.32).add(0.62).add(dot(n1.xz, o.sun.xz).mul(0.44)).max(0.15)).mul(open)));
    return vec4(o.air(lit as unknown as Vec3, farther(at, o.sun)), 1);
  })();
  const land = new THREE.Mesh(shapeOf(range), mat), object = new THREE.Group();
  land.name = "place-mountains";
  land.renderOrder = 3;
  land.frustumCulled = false;
  object.add(land, behind.object);
  return {
    object, light,
    become(look, next) {
      if (next && (next.n !== n || next.cell !== cell || next.x0 !== x0 || next.z0 !== z0 || next.beds !== range.beds)) throw new Error("another range has to be as large as the one it takes the place of, and of beds as thick");
      noon.value.set(...look.noon);
      const stone = stoneOf(look);
      if (!next) return;
      for (const [map, data] of [[grownMap, next.grown], [highMap, next.high]] as const) { (map.image as { data: Uint8Array | Uint16Array }).data = data; map.needsUpdate = true; }
      crag.become(next.heights, next.soft, stone);
      behind.become(next.skyline, look.seed, look.faces);
      rock = false;
      land.geometry.dispose();
      land.geometry = shapeOf(next);
      owed = 2;
    },
    update(sun) {
      behind.draw(rock);
      rock ||= crag.draw();
      const { value } = toward;
      if (value.dot(sun) < 0.99999) { value.copy(sun); owed = Math.max(owed, 1); }
      // (What it is drawn with may still be in the making.)
      else if ((pipelinesOf(o.renderer)?.pending() ?? 0) > 0) owed = 2;
      if (!owed) return false;
      owed--;
      const before = o.renderer.getRenderTarget();
      o.renderer.setRenderTarget(target);
      quad.render(o.renderer);
      o.renderer.setRenderTarget(before);
      return true;
    },
    dispose() { land.geometry.dispose(); mat.dispose(); laying.dispose(); target.dispose(); for (const d of done) d.dispose(); },
  };
}

/** A grid's mean over a square of `r` cells each way. */
function blurred(h: Float32Array, n: number, r: number): Float32Array {
  const pass = (src: Float32Array) => {
    const out = new Float32Array(n * n);
    for (let j = 0; j < n; j++) {
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += src[j * n + Math.min(n - 1, Math.max(0, i))];
      // (Written turned on its side, so that two passes blur both ways and stand it up again.)
      for (let i = 0; i < n; i++) { out[i * n + j] = sum / (2 * r + 1); sum += src[j * n + Math.min(n - 1, i + r + 1)] - src[j * n + Math.max(0, i - r)]; }
    }
    return out;
  };
  return pass(pass(h));
}
