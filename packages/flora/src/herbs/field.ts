// Field and hedge: the oxeye daisy, meadowsweet and the dog rose (see ../herbs.ts for the way it is done, ../herbPen.ts for what
// they are drawn with). Their pictures are laid out in packages/biome/tools/scans/herbs/base.mjs.

import type { HerbCellName } from "../herbCells.ts";
import { type Grower, HERB_SHADE, type HerbTier, type Pen, TAU, UP, type V3, add, along, course, cross, fork, squared, thinned, toward, turned, unit } from "../herbPen.ts";
import { about, body, clearOf, outline, part, rings, strap } from "./wild.ts";

const { stem: STEM, leaf: LEAF, flower: FLOWER, heart: HEART, fruit: FRUIT, seed: SEED } = HERB_SHADE;
const between = (r: number, a: number, b: number) => a + (b - a) * r;

/**
 * An oxeye daisy's open head, 4.5 to 5.5 cm across: 20 to 27 white rays, each a strap of its own 5 to 6 mm wide, about a yellow
 * disc of 1.5 to 1.8 cm that rises as it ages. `age`, 0 to 1: the rays of a young head are held up like a bowl, an old one's hang.
 */
const daisyHead = (pen: Pen, at: V3, n: V3, size: number, age: number, spin: number, tone: number, rnd: () => number, tier: HerbTier) => {
  const reach = 0.025 * size, disc = 0.0084 * size * (0.94 + 0.12 * age), high = (0.0026 + 0.0034 * age) * size, many = 20 + Math.floor(8 * rnd());
  if (tier === 2) {
    // (The whole head's picture over a low cone, its rim uneven: seen from the side it is thick in the middle, no sheet of paper.)
    part(pen, FLOWER, tone, 0.003);
    rings(pen, add(at, n, 0.004), n, spin, 6, [[0, high, 0, 0], [reach * 1.04, reach * between(age, 0.12, -0.3), 0.5, 1]], "daisyFlower", (a, q) => (q ? Math.sin(a * 2 + spin * 5) * reach * 0.16 : 0));
    return;
  }
  part(pen, FLOWER, tone, 0.003);
  for (let k = 0; k < many; k++) {
    const own = fork(rnd), yaw = spin + ((k + 0.32 * (own() - 0.5)) / many) * TAU, long = (reach - disc * 0.72) * (0.9 + 0.15 * own()), wild = own(), rise = between(age, 0.36, -0.16) + 0.16 * (own() - 0.5) - (wild < 0.05 ? 0.3 : 0), curl = between(own(), 0.05, 0.4), twist = (own() - 0.5) * (wild > 0.94 ? 1 : 0.4), low = k % 2 ? 0.0007 : 0;
    // (Farther off every other one is left out, and the rest are wider.)
    if (tier && k % 2) continue;
    pen.phase = tone * 40 + k;
    const root = add(add(at, about(n, yaw, 0), disc * 0.72), n, 0.0012 - low);
    if (tier) pen.leaf(root, about(n, yaw, rise - curl * 0.4), n, { long: long * 0.98, wide: long * 0.58, cell: "daisyRayA", seg: 1, cols: 1, v0: 0.05 });
    else pen.leaf(root, about(n, yaw, rise + 0.12), n, { long, wide: long * between(own(), 0.36, 0.44), cell: own() < 0.94 ? "daisyRayA" : "daisyRayB", seg: 3, cols: 2, curl, twist, fold: between(own(), -0.3, 0.3), v0: 0.05 });
  }
  // (The disc is there as long as the plant stands: once the rays have gone it goes brown with it.)
  part(pen, FRUIT, tone * 0.6, 0.003);
  if (tier) rings(pen, at, n, spin, 6, [[0, 0.0022 + high, 0, 0], [disc, 0.0014, 0.9, 0.98]], "daisyDisc");
  else rings(pen, at, n, spin, 10, [[0, 0.0018 + high * between(age, 0.72, 1), 0, 0], [disc * 0.42, 0.0018 + high, 0.12, 0.42], [disc * 0.82, 0.0018 + high * 0.55, 0.75, 0.8], [disc * 1.02, 0.0006, 2.2, 0.97]], "daisyDisc");
  // The cup of green scales with brown edges it all sits in, and which the stem runs into. (It is closed on top, under the disc: without its flower it is a green button.)
  part(pen, STEM, 0.5, 0.003);
  rings(pen, at, n, spin, tier ? 5 : 9, [[0, 0.0012 + high * 0.62, 0, 0], [disc * 0.98, 0, 1.6, 0.6]], "daisyCup");
  if (tier) rings(pen, at, [-n[0], -n[1], -n[2]], spin, 5, [[0, 0.005, 0, 0], [disc * 1.1, -0.0008, 1.4, 0.84]], "daisyCup");
  else rings(pen, at, [-n[0], -n[1], -n[2]], spin, 9, [[0, 0.0062, 0, 0], [disc * 0.62, 0.0048, 0.7, 0.45], [disc * 1.02, 0.0018, 2, 0.74], [disc * 1.1, -0.0012, 3, 0.86]], "daisyCup");
};

/**
 * Oxeye daisy: 40 to 60 cm. Spoon-shaped leaves on stalks lie in a rosette; thin grooved stems with a few narrow, toothed,
 * stalkless leaves on their lower two thirds, bare above, each with one head. Of seven heads five are open, each of its own
 * age, one is a bud and one is over.
 */
export const daisy: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU, stems = 7, first = Math.floor(dice() * 7), sunny = 1.6 + dice(), heads: V3[] = []; // (about the way the studio looks from: a daisy shown from behind is a brown one; out of doors each plant is turned its own way)
  for (let i = 0; i < 15; i++) {
    const rnd = fork(dice), yaw = turn + i * 2.4 + rnd() * 0.5, r = 0.012 * Math.sqrt(i / 15), long = 0.075 + 0.06 * rnd(), rise = 0.3 + 0.75 * rnd(), tone = rnd(), roll = rnd() * TAU;
    if (tier === 2 && i % 3) continue;
    part(pen, LEAF, tone, 0.004);
    pen.leaf([Math.cos(yaw) * r, 0.003, Math.sin(yaw) * r], toward(yaw, rise), unit(add(UP, toward(roll, 0), 0.25)), { long, wide: long * [0.34, 0.36, 0.55][tier], cell: i % 2 ? "leafDaisyA" : "leafDaisyB", seg: [4, 2, 1][tier], cols: tier ? 1 : 2, sag: 1.2, fold: 0.3 });
  }
  for (let s = 0; s < stems; s++) {
    const rnd = fork(dice), kind = [0, 0, 1, 0, 2, 0, 0][(s + first) % 7], yaw = turn + s * 2.4, r = 0.06 * Math.sqrt((s + 0.2) / stems), high = (s ? between(rnd(), 0.35, 0.51) : 0.52) * (kind === 1 ? 0.88 : 1);
    const path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, 1.05 + 0.3 * rnd()), high, 7, 0.55, rnd, 0.1), age = rnd(), tone = 0.04 + 0.8 * rnd(), spin = rnd() * TAU, size = between(rnd(), 0.88, 1.12);
    clearOf(heads, path, () => path[7], 0.062);
    // (All of a meadow's heads look much the same way, to the light; the last of the stem bends to it.)
    const n = unit(add(along(path, 1).way, toward(sunny + (rnd() - 0.5) * 1.6, 0), kind === 2 ? 0.15 : between(rnd(), 0.2, 0.85))), top = add(add(path[7], along(path, 1).way, 0.007), n, 0.007);
    path.push(top);
    part(pen, STEM, 0.5, 0);
    // (Farther off thicker than it is: it has to be seen as far as its white flower is, or that floats.)
    pen.band(tier === 2 ? [path[0], path[4], top] : tier ? thinned(path, 2) : path, (t) => 0.00145 * (1 - 0.25 * t) * [1, 1.4, 2.2][tier], "stemDaisy");
    const leafy = fork(rnd);
    if (tier < 2) for (let k = 0; k < 7; k++) {
      const own = fork(leafy), t = 0.1 + 0.55 * (k / 6), e = along(path, t), y = yaw + 0.8 + k * 2.4 + own() * 0.5, long = (0.06 - 0.036 * (k / 6)) * (0.85 + 0.35 * own());
      part(pen, LEAF, own(), 0.003);
      pen.leaf(e.at, unit(add(e.way, toward(y, 0), 1 + 0.7 * own())), unit(add(UP, toward(own() * TAU, 0), 0.3)), { long, wide: long * 0.31, cell: k % 2 ? "leafDaisyC" : "leafDaisyD", seg: tier ? 1 : 3, cols: tier ? 1 : 2, sag: 0.9, fold: 0.35 });
    }
    if (kind === 0) daisyHead(pen, top, n, size, age, spin, tone, rnd, tier);
    else if (kind === 1) {
      // A bud: a flattened green button 1.2 cm wide, and once it is about to open the tips of its rays.
      part(pen, STEM, 0.5, 0.003);
      const wide = 0.0062 * size, at = add(top, n, -0.0022);
      // (Its picture is of one that is opening: scales below, the white brush of its rays above, all one body.)
      if (tier) pen.band([at, add(at, n, 0.0148 * size)], () => wide, "daisyBud", 0, 0.04, 0.96);
      else body(pen, at, n, 0.0152 * size, [[0, 0.0016], [0.1, wide * 0.72], [0.28, wide], [0.52, wide * 0.94], [0.74, wide * 0.8], [1, wide * 0.5]], "daisyBud", 9, outline([[0, 0.02, 0.12], [0.1, 0.1, 0.33], [0.28, 0.27, 0.45], [0.52, 0.5, 0.42], [0.74, 0.72, 0.36], [1, 0.94, 0.2]]));
    } else {
      // One that is over: the disc a high brown dome, what is left of the rays hanging round it.
      part(pen, FRUIT, tone * 0.4, 0.003);
      const wide = 0.0088 * size, at = add(top, n, -0.001);
      if (tier) { pen.leaf(add(at, n, -0.008 * size), n, toward(spin, 0), { long: 0.0205 * size, wide: 0.021 * size, cell: "daisyOld", seg: 1, cols: 1 }); if (tier === 1) pen.leaf(add(at, n, -0.008 * size), n, toward(spin + 1.57, 0), { long: 0.0205 * size, wide: 0.021 * size, cell: "daisyOld", seg: 1, cols: 1 }); continue; }
      body(pen, at, n, 0.0094 * size, [[0, wide * 0.93], [0.35, wide], [0.68, wide * 0.8], [0.9, wide * 0.42], [1, 0.0004]], "daisyOld", 12, outline([[0, 0.5, 0.36], [0.35, 0.68, 0.42], [0.68, 0.84, 0.33], [0.9, 0.94, 0.19], [1, 0.975, 0.02]]));
      for (let k = 0; k < 13; k++) { const own = fork(rnd), y = spin + k * 0.483 + 0.2 * own(); if (own() < 0.16) continue; pen.leaf(add(at, about(n, y, 0), wide * 0.9), about(n, y, 0.25 - 0.5 * own()), n, { long: 0.0135 * size * (0.8 + 0.4 * own()), wide: 0.0042 * size, cell: "daisyRayOld", seg: 3, cols: 1, curl: 0.9 + 0.9 * own(), sag: 0.7, twist: 1.6 * (own() - 0.5) }); }
      part(pen, STEM, 0.5, 0.003);
      rings(pen, at, [-n[0], -n[1], -n[2]], spin, 8, [[0, 0.0052, 0, 0], [wide * 0.95, 0, 1.6, 0.8]], "daisyCup");
    }
  }
};

/**
 * A feathered leaf out of the one picture of it, each leaflet hanging its own way: `line` is its middle line, `cuts` where on
 * the picture (0 its foot, 1 its tip) one pair of leaflets ends and the next begins. No flat card: each half pair bends down by itself.
 */
const feathered = (pen: Pen, line: readonly V3[], up: V3, wide: number, cell: HerbCellName, cuts: readonly number[], hang: number, cols: number, rnd: () => number) => {
  for (let j = 0; j < cuts.length - 1; j++) for (const hand of [-1, 1]) {
    const own = fork(rnd), drop = hang * (0.55 + 0.9 * own()), rows: number[][] = [];
    for (const v of [cuts[j], cuts[j + 1]]) {
      const e = along(line, v), n = squared(e.way, up), b = cross(e.way, n), row: number[] = [];
      let p = e.at;
      for (let k = 0; k <= cols; k++) {
        // (Up a little beside the rib, then over and down.)
        const c = k / cols, lean = 0.35 - (0.35 + drop) * c;
        if (k) p = add(add(p, b, (hand * Math.cos(lean) * wide * 0.5) / cols), n, (Math.sin(lean) * wide * 0.5) / cols);
        row.push(pen.point(p, unit(add(n, b, -hand * Math.sin(lean))), cell, 0.5 + 0.5 * hand * c, v, 0, 0, pen.sway * (0.4 + 0.6 * c)));
      }
      rows.push(row);
    }
    for (let k = 0; k < cols; k++) { const [a, b] = rows; if (hand > 0) pen.face(a[k], a[k + 1], b[k], a[k + 1], b[k + 1], b[k]); else pen.face(a[k], b[k], a[k + 1], a[k + 1], b[k], b[k + 1]); }
  }
};

/**
 * Meadowsweet: 0.8 to 1.2 m. Reddish stems with feathered leaves, the lowest 25 to 35 cm long: two or three pairs of large
 * toothed leaflets, tiny ones between them and a three-lobed one at the end. On top a loose froth 10 to 15 cm across of very many cream
 * flowers 5 mm wide: sprays on thin stalks, of which the side ones rise above the middle one.
 */
export const meadowsweet: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU, stems = 4;
  const frond = (at: V3, dir: V3, long: number, tone: number, rnd: () => number) => {
    const line = course(at, dir, long, 5, -0.75, rnd, 0.06), up = unit(add(UP, toward(rnd() * TAU, 0), 0.25));
    part(pen, LEAF, tone, 0.008);
    if (tier) pen.leaf(at, unit(add(line[5], at, -1)), up, { long: long * 0.97, wide: long * 0.7, cell: "leafSweet", seg: tier === 1 ? 2 : 1, cols: tier === 1 ? 2 : 1, sag: 0.4, fold: 0.2 });
    else feathered(pen, line, up, long * 0.68, "leafSweet", [0, 0.165, 0.355, 0.55, 0.76, 1], 0.75, 2, rnd);
  };
  for (let i = 0; i < 8; i++) {
    const rnd = fork(dice), yaw = turn + i * 2.4 + rnd() * 0.5, r = 0.05 * Math.sqrt(i / 8);
    if (tier === 2 && i % 2) continue;
    frond([Math.cos(yaw) * r, 0.004, Math.sin(yaw) * r], toward(yaw, 0.75 + 0.5 * rnd()), 0.24 + 0.11 * rnd(), rnd(), rnd);
  }
  for (let s = 0; s < stems; s++) {
    const rnd = fork(dice), yaw = turn + 0.9 + s * 2.4, r = 0.07 * Math.sqrt((s + 0.2) / stems), high = s ? between(rnd(), 0.68, 0.92) : 0.98, path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, 1.32 + 0.14 * rnd()), high, 8, 0.14, rnd, 0.06), tone = 0.04 + 0.6 * rnd(), girth = (t: number) => (0.0029 - 0.0019 * t) * [1, 1.2, 2][tier];
    part(pen, STEM, 0.5, 0);
    if (tier) pen.band(tier === 2 ? [path[0], path[4], path[8]] : thinned(path, 2), girth, "stemNettle"); else pen.tube(path, girth, "stemNettle", 5);
    for (let k = 0; k < 6; k++) {
      const own = fork(rnd), t = 0.14 + 0.62 * (k / 5), e = along(path, t), y = yaw + 1 + k * 2.4 + own() * 0.4;
      if (tier === 2 && k % 2) continue;
      frond(e.at, unit(add(e.way, toward(y, 0), 1 + 0.5 * own())), between(k / 5, 0.24, 0.085) * (0.9 + 0.25 * own()), own(), own);
    }
    // The froth: seven or eight arms off the stem's last quarter, the lower ones longer, so that the outer ones stand above the middle one; along the outer
    // half of each and at its end sprays of every size, that run into one another.
    const arms = 8, size = between(rnd(), 0.88, 1.15), lean = rnd() * TAU;
    for (let k = 0; k < arms; k++) {
      const own = fork(rnd), f = k / (arms - 1), last = k === arms - 1, from = along(path, 0.76 + 0.235 * f), y = lean + k * 2.4 + own() * 0.8, reach = (last ? 0.05 : between(f, 0.125, 0.06) * (0.75 + 0.5 * own())) * size, arm = course(from.at, unit(add(from.way, toward(y, 0), last ? 0.15 : between(f, 0.85, 0.5) * (0.8 + 0.4 * own()))), reach, 4, last ? 0.1 : 0.55, own, 0.14), sprays = last ? 5 : 6;
      if (tier === 2 && k % 2) continue;
      if (tier < 2) { part(pen, STEM, 0.5, 0.002); pen.band(tier ? [arm[0], arm[4]] : arm, (t) => between(t, 0.0012, 0.0006), "stemNettle"); }
      for (let q = 0; q < sprays; q++) {
        const one = fork(own), g = q / (sprays - 1), e = along(arm, 0.42 + 0.58 * g), side = y + 1 + q * 2.4 + one(), out = unit(add(add(e.way, toward(side, 0.25), 0.95 * (1 - g)), UP, 0.35)), wide = between(one(), 0.011, 0.019) * (1 - 0.25 * Math.abs(g - 0.45)) * size, far = q === sprays - 1 ? 0.002 : between(one(), 0.01, 0.026) * size, at = add(e.at, out, far), n = unit(add(out, UP, 0.45)), spin = one() * TAU, late = one();
        if (tier === 2 && q !== 3) continue;
        if (tier === 1 && q % 3 !== 1) continue;
        if (tier === 0 && q < sprays - 1) { part(pen, STEM, 0.5, 0.002); pen.supple = false; pen.band([e.at, at], () => 0.0005, "stemNettle"); pen.supple = true; }
        part(pen, FLOWER, Math.min(0.95, tone + 0.3 * late), 0.004);
        if (tier === 2) { pen.card(add(at, UP, -0.034), 0.085, 0.075, "sweetSide"); continue; }
        if (tier) { pen.card(add(at, n, -wide * 1.2), wide * 4.4, wide * 3.8, "sweetSide"); pen.dome(add(at, n, wide * 1.1), n, wide * 1.7, wide * 0.5, "sweetTop", spin, 1, 0.8); continue; }
        // (Each the picture of one from the side, bent outward, under the picture of one from above.)
        pen.leaf(add(at, n, -wide * 0.6), n, toward(spin, 0), { long: wide * 1.9, wide: wide * 2.2, cell: "sweetSide", seg: 1, cols: 2, fold: 0.5, v0: 0.02 });
        pen.dome(add(at, n, wide * 0.72), n, wide * between(one(), 1, 1.35), wide * 0.6, "sweetTop", spin, 2, 0.9);
      }
    }
  }
};

/**
 * One leaf of a dog rose, 7 to 11 cm: on its stalk two or three pairs of toothed, egg-shaped leaflets 2 to 3.5 cm long and one
 * at the end, each folded along its rib. (Where the pairs sit and how long they are is measured from the picture of a whole leaf.)
 */
const roseLeaf = (pen: Pen, at: V3, dir: V3, up: V3, long: number, tone: number, rnd: () => number) => {
  const line = course(at, dir, long * 0.67, 2, -0.3, rnd, 0.1), pairs = rnd() < 0.62 ? 3 : 2;
  part(pen, STEM, 0.5, 0);
  pen.shade = LEAF; pen.tone = tone; // (the stalk falls with its leaf)
  pen.band(line, () => 0.00065, "roseStalk");
  part(pen, LEAF, tone, 0.005);
  const blade = (p: V3, d: V3, n: V3, l: number, k: number, seg: number) => pen.leaf(p, d, n, { long: l, wide: l * 0.62, cell: k % 3 === 0 ? "roseLeafletA" : k % 3 === 1 ? "roseLeafletB" : "roseLeafletC", seg, cols: 2, fold: between(rnd(), 0.2, 0.5), sag: 0.35 });
  const N = squared(unit(add(line[2], line[0], -1)), up);
  for (let j = 0; j < pairs; j++) {
    const t = pairs === 3 ? [0.36, 0.58, 0.82][j] : [0.45, 0.78][j], e = along(line, t), n = squared(e.way, N), b = cross(e.way, n), l = long * (pairs === 3 ? [0.24, 0.31, 0.33] : [0.28, 0.34])[j];
    for (const hand of [-1, 1]) blade(e.at, unit(add(add(e.way, b, hand * between(rnd(), 1.2, 1.9)), n, 0.35 * (rnd() - 0.35))), unit(add(n, b, 0.4 * (rnd() - 0.5))), l * (0.92 + 0.16 * rnd()), j * 2 + (hand > 0 ? 1 : 0), 1);
  }
  const e = along(line, 1);
  blade(line[2], e.way, squared(e.way, N), long * 0.36, 6, 2);
};

/**
 * Its flower, 4.5 to 5.5 cm: five broad notched petals in a shallow bowl, white at their foot, every one bent its own way (`open`: how far its rim stands up), and in the
 * middle a crown of some fifty yellow stamens round a green knob. Behind it are five narrow sepals and the green cup that will be the hip.
 */
const roseFlower = (pen: Pen, at: V3, n: V3, size: number, open: number, spin: number, tone: number, rnd: () => number, tier: HerbTier) => {
  part(pen, FLOWER, tone, 0.004);
  const wide = 0.0268 * size;
  // (From nine metres on one shallow bowl with the whole flower's picture.)
  if (tier) { pen.dome(add(at, n, 0.001), n, wide * 1.02, -wide * 0.3, "roseFlower", spin, 2); return; }
  // (Near by the same picture in one sheet of ten wedges, two to a petal: the first runs up its middle, the second up the gap beside it.)
  const a = squared(n, [Math.cos(spin), 0, Math.sin(spin)]), b = cross(n, a), own = Array.from({ length: 5 }, () => [rnd() - 0.5, rnd()] as const), rows: number[][] = [];
  for (const [q, high] of [[0.3, 0.02], [0.68, 0.32], [1, 0.62]] as const) rows.push(Array.from({ length: 11 }, (_, k) => {
    const gap = k % 2, [lift, back] = own[(k >> 1) % 5], c = (0.25 + k / 10) * TAU, x = Math.cos(c), y = Math.sin(c), r = q > 0.95 ? 1.06 : q, rise = high * (open + 0.34 * lift * q) + (gap ? -0.05 * q : 0.05 * q) - (q > 0.95 && !gap ? 0.26 * back : 0), out = add(add([0, 0, 0], a, x), b, y);
    return pen.point(add(add(at, out, wide * r * (1 - 0.18 * open * q)), n, wide * rise + 0.0008), unit(add(add(n, out, -0.7 * open + (q > 0.95 ? 0.5 * back : 0)), add(add([0, 0, 0], a, -y), b, x), gap ? 0.16 : 0)), "roseFlower", 0.5 + 0.49 * r * x * 0.94, 0.5 + 0.49 * r * y * 0.94);
  }));
  const foot = pen.point(add(at, n, 0.0006), n, "roseFlower", 0.5, 0.5);
  for (let k = 0; k < 10; k++) {
    pen.face(foot, rows[0][k], rows[0][k + 1]);
    for (let j = 1; j < 3; j++) pen.face(rows[j - 1][k], rows[j][k], rows[j - 1][k + 1], rows[j - 1][k + 1], rows[j][k], rows[j][k + 1]);
  }
  // (The stamens stand up out of it, the inner ones steeper: two crowns, one in the other.)
  part(pen, HEART, tone, 0.004);
  rings(pen, add(at, n, 0.0014), n, spin + 0.7, 6, [[0, 0.0008, 0, 0], [0.0115 * size, 0.0042, -0.5, 1]], "roseHeart");
  rings(pen, add(at, n, 0.0016), n, spin, 5, [[0, 0.0022, 0, 0], [0.0074 * size, 0.0068, -0.7, 1]], "roseHeart");
};

/**
 * Dog rose: a young bush of 1.1 m. Long canes that rise and arch over, green flushed with brown, with broad hooked thorns that
 * point back down; short side shoots with leaves of five or seven leaflets; at the ends of many of them, one to three together, pink
 * flowers in June and July, buds among them, and from September scarlet hips 1.6 to 2 cm long that stay on the bare canes.
 */
export const rose: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU, chance = dice(), canes = 9;
  interface Leaf { at: V3; dir: V3; up: V3; long: number; tone: number; out: number; seed: () => number }
  const leaves: Leaf[] = [], bark = "roseCane" as const;
  let flowers = 0;
  for (let s = 0; s < canes; s++) {
    const rnd = fork(dice), yaw = turn + s * 2.4, inner = (s % 3) / 2, long = 1.17 * (0.74 + 0.36 * rnd()), girth = (t: number) => (0.0056 - 0.0041 * t) * [1, 1, 1.4][tier];
    const path = course([Math.cos(yaw) * 0.07, 0, Math.sin(yaw) * 0.07], toward(yaw, 1.08 + 0.26 * inner), long, 10, -1.95 - 0.35 * inner, rnd, 0.16);
    part(pen, STEM, rnd(), 0);
    if (tier === 0) pen.tube(path, girth, bark, 4); else if (tier === 1 || s % 3) pen.band(tier === 2 ? [path[0], path[5], path[10]] : thinned(path, 2), girth, bark);
    const thorns = fork(rnd);
    if (tier === 0) for (let k = 0; k < 7; k++) {
      // (A thorn: broad where it sits along the cane, thin, 7 to 9 mm, its tip drawn back down.)
      const own = fork(thorns), t = 0.05 + 0.1 * k + 0.08 * own(), e = along(path, t), out = squared(e.way, toward(yaw + 1 + k * 2.4 + own(), 0)), side = cross(e.way, out), l = between(own(), 0.0065, 0.0095), foot = add(e.at, out, girth(t) * 0.8);
      const a = add(foot, e.way, l * 0.42), b = add(foot, e.way, -l * 0.5), w = l * 0.14, tip = add(add(foot, out, l), e.way, -l * 0.55), mid = add(foot, out, l * 0.12);
      const ring = [a, add(mid, side, w), b, add(mid, side, -w)].map((p) => pen.point(p, unit(add(p, foot, -1)), bark, 0.75, 0.3)), end = pen.point(tip, unit(add(out, e.way, -0.5)), bark, 0.9, 0.6);
      for (let q = 0; q < 4; q++) pen.face(ring[q], ring[(q + 1) % 4], end);
    }
    const shoots = 8;
    for (let k = 0; k <= shoots; k++) {
      const own = fork(rnd), last = k === shoots, e = along(path, last ? 1 : 0.14 + (0.8 * k) / shoots), y = yaw + 0.6 + k * 2.4 + own() * 0.6;
      // (They stand up off the arching cane, to the light.)
      const twig = course(e.at, last ? e.way : unit(add(add(e.way, toward(y, 0.15), 1.15), UP, 0.3)), last ? 0.09 : between(own(), 0.18, 0.42) * (1 - 0.3 * (k / shoots)), 3, 0.1, own, 0.16), tip = twig[3];
      part(pen, STEM, 0.5, 0.002);
      if (tier === 0) pen.band(twig, (t) => between(t, 0.0017, 0.0009), "roseStalk"); else if (tier === 1 && k % 2 === 0 && !last) pen.band([twig[0], tip], () => 0.0015, "roseStalk");
      // (And the small leafy shoots at its foot, which fill the bush: two crossed pictures.)
      if (tier === 0 && !last) { part(pen, LEAF, (k * 0.382 + s * 0.618) % 1, 0.005); const way = unit(add(add(twig[1], e.at, -1), toward(y + (k % 2 ? 1 : -1), 0.2), 0.05)); for (const roll of [0.4, 1.97]) pen.leaf(e.at, way, turned(squared(way, UP), way, roll), { long: 0.2, wide: 0.17, cell: "roseSpray", seg: 1, cols: 1 }); }
      // (Far off the picture of a leafy shoot stands for every second one, a little larger for those left out.)
      if (tier === 2 && !last && (k + s) % 2) { part(pen, LEAF, (k * 0.382 + s * 0.618) % 1, 0.007); const way = add(tip, e.at, -1), l = Math.max(0.32, Math.hypot(...way) * 1.35); pen.leaf(e.at, way, add(UP, toward(y, 0), 0.8), { long: l, wide: l * 0.86, cell: "roseSpray", seg: 1, cols: 1 }); }
      // (Of the shoots on the upper half of a cane, most flower. Such a shoot ends in its flowers: no leaf at its tip, small ones under it.)
      const luck = (chance + s * 0.382 + k * 0.618) % 1, blooms = k >= 2 && luck <= (k > 4 ? 0.72 : 0.42), many = last ? 5 : 10;
      for (let j = 0; j < many; j++) {
        const roll = fork(own), f = along(twig, 0.12 + 0.86 * (j / (many - 1))), yo = Math.atan2(f.way[2], f.way[0]) + (j % 2 ? 1 : -1) * (j === many - 1 ? 0.35 : 1.05) + (roll() - 0.5) * 0.7, dir = unit(add(toward(yo, 0.1 + 0.5 * roll() - (blooms && j > many - 4 ? 0.4 : 0)), f.way, 0.35)), l = between(roll(), 0.085, 0.122) * (blooms && j > many - 4 ? 0.74 : 1);
        if (blooms && j === many - 1) continue;
        leaves.push({ at: f.at, dir, up: unit(add(UP, toward(roll() * TAU, 0), 0.45)), long: l, tone: roll(), out: Math.hypot(f.at[0], f.at[2]) / 0.9 + f.at[1] / 0.9 + 0.25 * roll(), seed: roll });
      }
      const cluster = fork(own);
      if (!blooms) continue;
      const heads = luck < 0.07 ? 2 : 1, home = unit(add(UP, toward(y, 0), 0.6)), away = Math.atan2(tip[2], tip[0]);
      // (They look out of the bush and up, to the light, whichever side of its cane a shoot is on.)
      for (let h = 0; h <= heads; h++) {
        const r = fork(cluster), bud = h === heads, a = y + h * 2.5 + r(), stalk = course(tip, unit(add(home, toward(a, 0.15), 0.8)), between(r(), 0.022, 0.036), 2, 0.2, r, 0.1), n = unit(add(add(UP, along(stalk, 1).way, 0.3), toward(away + (r() - 0.5) * 1.7, 0), 0.7 + 1.5 * r())), tone = 0.04 + 0.75 * r(), size = between(r(), 0.86, 1.1), spin = r() * TAU, at = stalk[2], drop = 0.72 + 0.28 * r();
        if (bud && luck > 0.12) continue;
        flowers++;
        if (tier === 2) {
          // (Far off one of three, or it is a bush of flowers.)
          if (flowers % 3 || bud) continue;
          part(pen, FLOWER, tone, 0.004); pen.leaf(add(at, squared(n, UP), -0.034), squared(n, UP), n, { long: 0.068, wide: 0.068, cell: "roseFlower", seg: 1, cols: 1 });
          part(pen, SEED, tone, 0.004); pen.band([at, add(at, n, 0.02)], () => 0.009, "roseHip", 0, 0.02, 0.98);
          continue;
        }
        part(pen, STEM, 0.5, 0.004);
        pen.band(tier ? [stalk[0], stalk[2]] : stalk, () => 0.0009, "roseStalk");
        const hip = 0.0185 * size, hang = fork(r);
        if (tier) { part(pen, SEED, tone, 0.004); pen.band([at, add(at, n, hip)], () => hip * 0.31, "roseHip", 0, 0.02, 0.98); }
        else {
          part(pen, STEM, 0.5, 0.004);
          body(pen, at, n, 0.0105, [[0, 0.0009], [0.45, 0.0035], [1, 0.0022]], "roseStalk", 4, (t, c) => [0.5 + 0.4 * c, 0.2 + 0.5 * t]);
          for (let q = 0; q < 5; q++) { const w = about(n, spin + 0.6 + (q / 5) * TAU, bud ? 1.25 : -0.25 - 0.35 * hang()); strap(pen, add(at, n, 0.0098), w, n, { long: bud ? 0.021 : 0.018, wide: 0.0056, cell: "roseStalk", seg: bud ? 2 : 1, tip: 0 }); }
          part(pen, SEED, tone, 0.004);
          body(pen, at, n, hip, [[0, 0.0012], [0.22, hip * 0.25], [0.56, hip * 0.315], [1, hip * 0.12]], "roseHip", 6, outline([[0, 0.015, 0.07], [0.22, 0.2, 0.38], [0.56, 0.54, 0.48], [1, 0.97, 0.18]]));
        }
        const top = add(at, n, 0.0104);
        if (!bud) roseFlower(pen, top, n, size * drop ** 0.4, between(r(), 0.1, 0.75), spin, tone, r, tier);
        else if (tier) { part(pen, FLOWER, tone, 0.004); pen.leaf(at, n, toward(spin, 0), { long: 0.034, wide: 0.021, cell: "roseBud", seg: 1, cols: 1 }); }
        // (A bud: the petals still rolled into a point, 1.6 cm, out of the picture's pink.)
        else { part(pen, FLOWER, tone * 0.5, 0.004); body(pen, add(top, n, -0.001), n, 0.0175 * size, [[0, 0.0028], [0.22, 0.0049], [0.5, 0.0048], [0.8, 0.0026], [1, 0.0003]], "roseBud", 8, outline([[0, 0.5, 0.06], [0.22, 0.56, 0.08], [0.5, 0.66, 0.1], [0.8, 0.8, 0.08], [1, 0.865, 0.01]])); }
      }
    }
  }
  if (tier === 2) return;
  // Leaves: near by the outermost nine leaflet by leaflet, those inside the bush one folded picture each; farther off all are.
  const order = tier ? leaves : [...leaves].sort((a, b) => b.out - a.out);
  order.forEach((l, i) => {
    if (tier && i % 2) return;
    if (tier === 0 && i < 9) { roseLeaf(pen, l.at, l.dir, l.up, l.long, l.tone, l.seed); return; }
    part(pen, LEAF, l.tone, 0.007);
    const big = tier ? 1.5 : 1.17;
    pen.leaf(l.at, l.dir, l.up, { long: l.long * big, wide: l.long * big * (tier ? 0.7 : 0.66), cell: "leafRose", seg: 1, cols: tier || i > 110 ? 1 : 2, fold: 0.35 });
  });
};
