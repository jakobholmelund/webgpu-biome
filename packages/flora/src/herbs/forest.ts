// The plants of woods, heaths and bogs: how each of them grows (see ../herbs.ts for the way it is done, ../herbPen.ts for what they are
// drawn with). Their pictures are laid out in packages/biome/tools/scans/herbs/forest.mjs.

import type { HerbCellName } from "../herbCells.ts";
import { type Grower, HERB_SHADE, type HerbTier, type Pen, TAU, UP, type V3, add, along, chord, course, cross, fork, squared, toward, turned, unit } from "../herbPen.ts";
import type { FOREST_HABITS } from "./forestSpecies.ts";
import { about, body, clearOf, part, rings, stalk, strap } from "./wild.ts";

const { stem: STEM, leaf: LEAF, flower: FLOWER, heart: HEART, fruit: FRUIT } = HERB_SHADE;

/** The turn from one to the next that never comes round again. */
const TURN = 2.39996;

/** A round berry hung by a thin stalk from `at`: `r` its half width (m). The two farther shapes have it as a dot. */
const berry = (pen: Pen, tier: HerbTier, at: V3, out: V3, r: number, tone: number, cell: HerbCellName, stalk: HerbCellName, gloss: number) => {
  const way = unit(add(out, UP, -0.9)), low = add(at, way, r * 1.1);
  part(pen, FRUIT, tone, 0.002);
  if (tier) return pen.band([low, add(low, way, r * 2)], () => r * 0.95, cell, 0, 0.4, 0.6);
  pen.band([at, add(low, way, r * 0.2)], () => 0.0005, stalk);
  pen.gloss = gloss;
  // (Flat at its far end, where the flower sat.)
  body(pen, low, way, r * 1.9, r < 0.0032 ? [[0, r * 0.3], [0.36, r], [1, r * 0.4]] : [[0, r * 0.3], [0.28, r * 0.88], [0.72, r * 0.9], [1, r * 0.34]], cell, 8, (t, c) => [0.5 + 0.42 * c, 0.06 + 0.88 * t]);
  pen.gloss = 0;
};

/**
 * Bilberry (Vaccinium myrtillus). Not a bush on one foot: a creeping rootstock sends up stem beside stem, 15 to 40 cm high, so a plant
 * here is a patch of them a metre across, thinner toward its rim, where the next one's begin. The stems are green, sharply angled
 * and forked again and again, and stay green through the winter. Leaves in two rows along the twigs, 1 to 3 cm long and little more than
 * half as wide, oval, finely toothed. One bell of 4 to 6 mm in a leaf's axil in May, greenish flushed with rose, and there, from
 * July, one berry of 6 to 9 mm, blue-black under a pale bloom.
 */
const bilberry: Grower = (pen, dice, tier) => {
  // (Some three hundred twigs a millimetre thick: none is looked at by itself.)
  pen.supple = false;
  const STEMS = 44, turn = dice() * TAU;
  for (let s = 0; s < STEMS; s++) {
    const rnd = fork(dice), f = Math.sqrt((s + 0.5) / STEMS), yaw = turn + s * TURN + (rnd() - 0.5) * 0.7, r = 0.44 * f * (0.88 + 0.24 * rnd()), high = 0.325 * (1 - 0.34 * f * f) * (0.72 + 0.34 * rnd());
    const path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw + (rnd() - 0.5) * 2.2, 1.42 - 0.42 * f * rnd()), high, 6, 0.35, rnd, 0.2);
    part(pen, STEM, 0.5, 0);
    if (tier < 2) pen.band(tier ? [path[0], path[3], path[6]] : [path[0], path[2], path[4], path[5], path[6]], (t) => 0.0019 - 0.001 * t, "stemBilberry");
    // The side twigs from below upward, and last the stem's own end. The lower ones are pictures of a whole twig, the upper have leaves of their own.
    let side = rnd() * TAU;
    for (let k = 0; k < 6; k++) {
      const own = fork(rnd), end = k === 5, whole = k < 3; side += TURN;
      const from = chord(path, end ? 0.68 : 0.14 + 0.15 * k + 0.07 * own()), long = end ? 0.36 * high : whole ? 0.13 + 0.035 * own() : 0.056 + 0.05 * own(), dir = end ? from.way : unit(add(toward(side, 0.3 + 0.45 * own()), from.way, 0.35));
      const twig = end ? [from.at, path[5], path[6]] : course(from.at, dir, long, 3, 0.3, own, 0.22), up = unit(add(UP, toward(own() * TAU, 0), 0.3)), tone = own(), turnedBy = own();
      if (tier === 2) {
        // (Far off: a sheet of leaves for the end of every stem and one of its sides.)
        part(pen, LEAF, tone, 0.004);
        if (k === 3 || (end && s % 3 === 0)) pen.leaf(add(from.at, UP, -0.02), unit(add(toward(side, 0.5), UP, 0.2)), UP, { long: 0.18, wide: 0.15, cell: "bilberryTwig", seg: 1, cols: 1, v0: 0.3 });
        continue;
      }
      part(pen, LEAF, tone, 0.003);
      if (whole) {
        pen.leaf(from.at, dir, up, { long, wide: long * 0.6, cell: "bilberryTwig", seg: tier || k === 0 ? 1 : 2, cols: tier || k === 0 ? 1 : 2, fold: 0.42, twist: (turnedBy - 0.5) * 0.9, sag: 0.1 });
        // (Its own stem for the winter, when the picture is gone with its leaves.)
        if (tier === 0) { part(pen, STEM, 0.5, 0); pen.band([twig[0], twig[1], twig[3]], (t) => 0.0009 - 0.0003 * t, "stemBilberry"); }
        continue;
      }
      if (tier === 1) { pen.leaf(from.at, dir, up, { long: long * 1.18, wide: 0.066, cell: "bilberryTwig", seg: 2, cols: 1, sag: -0.2, twist: 0.4, v0: 0.44 }); continue; }
      part(pen, STEM, 0.5, 0);
      if (!end) pen.band(twig, (t) => 0.001 - 0.0004 * t, "stemBilberry");
      const leaves = end ? 7 : 6;
      for (let i = 0; i < leaves; i++) {
        const last = i === leaves - 1, e = chord(twig, 0.14 + (0.86 * i) / (leaves - 1)), n = turned(squared(e.way, up), e.way, (own() - 0.5) * 0.7), b = cross(e.way, n), hand = i % 2 ? 1 : -1;
        const size = (0.0185 + 0.0085 * own()) * (i === 0 ? 0.75 : last ? 0.8 : 1), out = unit(add(add(e.way, b, last ? 0.1 : hand * (0.95 + 0.35 * own())), n, 0.35 * (own() - 0.3)));
        part(pen, LEAF, own(), 0.003);
        pen.gloss = 0.12;
        pen.leaf(add(e.at, out, 0.0012), out, unit(add(n, b, hand * 0.25 * (own() - 0.4))), { long: size, wide: size * (0.56 + 0.1 * own()), cell: (i + k) % 2 ? "bilberryLeafA" : "bilberryLeafB", seg: 1, cols: 2, fold: 0.16 + 0.3 * own() });
        pen.gloss = 0;
      }
    }
    // The bell of May and the berry of July hang in the same axils.
    const own = fork(rnd), way = toward(yaw + (own() - 0.5) * 2.4, -0.25), at = add(chord(path, 0.7 + 0.28 * own()).at, way, 0.019), tone = own() * 0.9, size = 0.0034 + 0.0012 * own();
    if (tier === 2 || s % 3 === 0) continue;
    berry(pen, tier, at, way, size, tone, "bilberryFruit", "stemBilberry", 0.1);
    if (tier) continue;
    part(pen, FLOWER, tone, 0.002);
    body(pen, add(at, way, 0.004), unit(add(way, UP, -1.2)), 0.0055, [[0, 0.0012], [0.4, 0.0026], [1, 0.0019]], "bilberryBell", 4, (t, c) => [0.5 + 0.4 * c, 0.1 + 0.8 * t]);
  }
};

/**
 * Crowberry (Empetrum nigrum). A mat 10 to 20 cm deep: brown stems that lie on the ground and root there, out of them twigs that fork again and again, one against the
 * next, set all round with blunt needles 4 to 6 mm long, dark and shining. Black berries of 6 to 8 mm, as wide as a needle is long, sit in small bunches near the
 * ends from July on. (A twig in the picture is 8 cm long, and a tip 2.5: larger, its needles would be those of a spruce.)
 */
const crowberry: Grower = (pen, dice, tier) => {
  // (Its only stalks are those of its berries, half hidden and thin as thread.)
  pen.supple = false;
  const TWIGS = 385, TIPS = 410, turn = dice() * TAU, deep = (f: number) => 0.115 * (1 - 0.8 * f ** 2.6), hump = (yaw: number, r: number) => 0.72 + 0.34 * Math.sin(yaw * 3 + turn * 5 + r * 14);
  for (let s = 0; s < 9; s++) {
    const rnd = fork(dice), yaw = turn + s * TURN, line = course([Math.cos(yaw) * 0.1 * rnd(), 0.012, Math.sin(yaw) * 0.1 * rnd()], toward(yaw, 0), 0.45, 4, 0, rnd, 0.25).map((p, i): V3 => [p[0], 0.008 + 0.012 * (i % 2), p[2]]);
    if (tier === 0) { part(pen, STEM, 0.5, 0); pen.band(line, (t) => 0.002 - 0.0012 * t, "stemCrowberry"); }
  }
  // The twigs, in layers: the lower a twig lies the darker and flatter it is, the upper ones rise.
  for (let s = 0; s < TWIGS; s++) {
    const rnd = fork(dice), f = Math.sqrt((s + 0.5) / TWIGS), yaw = turn + s * TURN + rnd() * 0.4, r = 0.43 * f, layer = rnd() * (s % 3 ? 1 : 0.2), long = (0.07 + 0.026 * rnd()) * (layer < 0.2 ? 1.55 : 1), at: V3 = [Math.cos(yaw) * r, 0.004 + deep(f) * hump(yaw, r) * (0.1 + 0.68 * layer), Math.sin(yaw) * r];
    const dir = toward(yaw + (rnd() - 0.5) * 3.4, 0.08 + 0.75 * layer * rnd()), roll = rnd() * TAU, bent = rnd();
    part(pen, LEAF, 0.05 + 0.6 * layer * rnd(), 0.0015);
    if (tier === 2) { if (s % 13 === 0) pen.leaf(at, toward(yaw + roll / TAU, 0.3), UP, { long: 0.23, wide: 0.2, cell: "crowberryTwig", seg: 1, cols: 1, v0: 0.05 }); continue; }
    if (tier && s % 3) continue;
    const big = tier ? 1.75 : 1;
    pen.leaf(at, dir, unit(add(UP, toward(roll, 0), 0.5)), { long: long * big, wide: long * big * 0.74, cell: "crowberryTwig", seg: 1, cols: tier || s % 2 ? 1 : 2, fold: 0.3 + 0.5 * bent, v0: 0.06 });
  }
  if (tier === 2) return;
  for (let s = 0; s < TIPS; s++) {
    const rnd = fork(dice), f = Math.sqrt((s + 0.5) / TIPS), yaw = turn + 1 + s * TURN + rnd() * 0.5, r = 0.45 * f * (0.96 + 0.08 * rnd()), tone = rnd(), spin = rnd() * TAU, size = 0.022 + 0.01 * rnd();
    const at: V3 = [Math.cos(yaw) * r, 0.006 + deep(f) * hump(yaw, r) * (s % 17 === 7 ? 1.02 : 0.62 + 0.4 * rnd()), Math.sin(yaw) * r], way = toward(yaw + (rnd() - 0.5) * 3, 0.65 + 0.8 * rnd() - 0.3 * f);
    // (Not the glossy shade, dark and shining as they are: a flat picture of needles would flash as one mirror.)
    part(pen, LEAF, tone, 0.002);
    if (tier && s % 3) continue;
    // (Two pictures of it crossed: needles all round.)
    for (let k = 0; k < (tier ? 1 : 2); k++) pen.leaf(at, way, turned(squared(way, UP), way, spin + k * 1.57), { long: size * (tier ? 1.9 : 1), wide: size * (tier ? 1.4 : 0.52), cell: "crowberryTip", seg: 1, cols: 1 });
    if (s % 17 === 7) for (let q = 0; q < (tier ? 1 : 1 + (s % 3)); q++) { const one = fork(rnd), side = toward(spin + q * 2.1, 0.9); berry(pen, tier, add(add(at, way, size * (0.62 + 0.14 * q)), side, 0.0052), side, 0.0034 + 0.0007 * one(), tone * 0.9, "crowberryFruit", "stemCrowberry", 0.9); }
  }
};

/**
 * A flower of `n` petals grown together, or close enough to be drawn so: one strip each, side by side round the axis from `at` along
 * `way`. `list` runs from its foot: [along the axis, out from it, half a petal's width there, how far up the petal's picture].
 */
const bell = (pen: Pen, at: V3, way: V3, n: number, spin: number, list: readonly (readonly [number, number, number, number])[], cell: HerbCellName) => {
  const w = unit(way), a = squared(w, [1, 0, 0.3]), b = cross(w, a);
  for (let k = 0; k < n; k++) {
    const c = spin + (k / n) * TAU, out = add([a[0] * Math.cos(c), a[1] * Math.cos(c), a[2] * Math.cos(c)], b, Math.sin(c)), side = cross(w, out);
    let was: number[] = [];
    list.forEach(([t, r, half, v], i) => {
      const p = list[Math.max(0, i - 1)], q = list[Math.min(list.length - 1, i + 1)], n = unit([0, 1, 2].map((j) => out[j] * (q[0] - p[0]) - w[j] * (q[1] - p[1])) as V3), mid = add(add(at, w, t), out, r);
      // (Lit as the round thing they make together.)
      const row = [-1, 1].map((e) => pen.point(add(mid, side, half * e), unit(add(n, side, 0.45 * e)), cell, 0.5 + 0.48 * e, v));
      if (i) pen.face(was[0], was[1], row[0], was[1], row[1], row[0]);
      was = row;
    });
  }
};

/**
 * Bluebell (Hyacinthoides non-scripta). From each bulb four or five straps 20 to 40 cm long and 7 to 15 mm wide, keeled and shining,
 * that arch over and lie; one stem of 20 to 40 cm whose end bends over with the weight of 5 to 12 flowers, all hanging to the side it
 * leans to. A flower is a straight narrow tube of 14 to 20 mm, its six tips rolled right back; two narrow bluish bracts stand at its
 * foot. The last ones at the tip are still buds.
 */
const bluebell: Grower = (pen, dice, tier) => {
  // (The crook has its own places close together, below, and sixty flower stalks need no more than their one elbow.)
  pen.supple = false;
  const BULBS = 7, turn = dice() * TAU, all = dice() * TAU;
  for (let s = 0; s < BULBS; s++) {
    const rnd = fork(dice), yaw = turn + s * TURN + rnd() * 0.6, r = 0.12 * Math.sqrt((s + 0.3) / BULBS), foot: V3 = [Math.cos(yaw) * r, 0, Math.sin(yaw) * r];
    for (let i = 0; i < 5; i++) {
      // (They come out of the bulb nearly upright, one round the next, and bow over from there.)
      const own = fork(rnd), dir = toward(yaw + i * TURN + own() * 0.5, (i % 2 ? 1.02 : 1.24) + 0.2 * own()), long = 0.22 + 0.12 * own(), wide = 0.0095 + 0.0045 * own(), tone = own() * 0.9, spin = own() - 0.5;
      if (tier === 2 && i % 2) continue;
      part(pen, LEAF, tone, 0.006);
      pen.gloss = 0.22;
      pen.leaf(add(foot, toward(yaw + i * TURN, 0), 0.0025), dir, UP, { long, wide: wide * (tier === 2 ? 2 : tier ? 1.2 : 1), cell: i % 2 ? "bluebellLeafA" : "bluebellLeafB", seg: tier === 2 ? 1 : tier ? 3 : 6, cols: tier ? 1 : 2, sag: 2.1 + 0.9 * tone, fold: 0.5, twist: spin * 0.8, lies: true });
      pen.gloss = 0;
    }
    // (Nearly all in a wood lean the same way, to the light.)
    const lean = all + (rnd() - 0.5) * 1.5, high = 0.24 + 0.075 * rnd(), path = course(foot, toward(lean, 1.36 + 0.12 * rnd()), high, 6, 0.1, rnd, 0.05), top = path[6], out = toward(lean, 0), flowers = 7 + Math.floor(rnd() * 3), tone = rnd() * 0.85;
    const end = chord(path, 1).way;
    for (const [far, up] of [[0.008, 0.017], [0.021, 0.028], [0.036, 0.029], [0.046, 0.021]]) path.push(add(add(top, out, far), end, up));
    part(pen, STEM, 0.5, 0);
    pen.gloss = 0;
    if (tier === 0) { pen.supple = true; pen.tube(path.filter((_, i) => i % 2 === 0 || i > 6), (t) => 0.0021 - 0.0012 * t, "stemBluebell", 5); pen.supple = false; }
    else pen.band(tier === 2 ? [path[0], path[6], path[9]] : [path[0], path[3], path[6], path[8], path[10]], (t) => 0.0021 - 0.0011 * t, "stemBluebell");
    if (tier === 2) {
      part(pen, FLOWER, tone, 0.004);
      for (let k = 0; k < 2; k++) { const e = chord(path, 0.55 + 0.27 * k), at = add(add(e.at, out, 0.012), UP, 0.012); pen.band([at, add(at, UP, -0.06)], () => 0.017, "bluebellPair", 0, 0.98, 0.02); }
      continue;
    }
    for (let k = 0; k < flowers; k++) {
      const own = fork(rnd), f = k / (flowers - 1), e = chord(path, 0.42 + 0.57 * f ** 0.9), side = lean + (own() - 0.5) * 1.7, bud = f > 0.8, size = (bud ? 0.6 : 1 - 0.18 * f) * (0.92 + 0.16 * own()), spin = own() * TAU;
      const elbow = add(add(e.at, toward(side, 0.25), 0.0075 * (1.2 - 0.6 * f)), UP, 0.001), way = unit(add(toward(side, 0), UP, -1.5 - 1.6 * f - own())), at = add(elbow, way, 0.003);
      part(pen, STEM, 0.5, 0);
      if (tier === 0) pen.band([e.at, add(add(e.at, toward(side, 0.7), 0.0042 * (1.2 - 0.6 * f)), UP, 0.0006), elbow, at], () => 0.00065, "stemBluebell");
      part(pen, FLOWER, Math.min(0.97, tone + 0.12 * own()), 0.003);
      if (tier) { pen.band([add(elbow, way, -0.003), add(at, way, 0.0185 * size)], () => 0.0062 * size, bud ? "bluebellBud" : k % 2 ? "bluebellA" : "bluebellB", 0, 0.02, 0.98); continue; }
      pen.leaf(e.at, unit(add(toward(side + 0.4, 0.5), e.way, 0.6)), UP, { long: 0.013 * (1.2 - 0.5 * f), wide: 0.0028, cell: "bluebellBract", seg: 1, cols: 1 });
      const m = size * 0.001;
      if (bud) { body(pen, at, way, 13 * m, [[0, 0.9 * m], [0.3, 2.3 * m], [0.75, 2.2 * m], [1, 0.7 * m]], "bluebellBud", 4, (t, c) => [0.5 + 0.4 * c, 0.04 + 0.92 * t]); continue; }
      bell(pen, at, way, 6, spin, [[0, 1.1 * m, 0.7 * m, 0.02], [1.6 * m, 2.9 * m, 1.7 * m, 0.1], [14.2 * m, 4.3 * m, 2.5 * m, 0.7], [16.6 * m, 6.6 * m, 2.1 * m, 0.83], [16 * m, 9 * m, 1.5 * m, 0.92], [13.6 * m, 9.6 * m, 0.7 * m, 0.99]], "bluebellTepal");
      part(pen, HEART, pen.tone, 0.003);
      pen.dome(add(at, way, 11.5 * m), way, 3.2 * m, 0, "bluebellHeart", spin, 1);
    }
  }
};

/**
 * Wood anemone (Anemonoides nemorosa). A thin rootstock sends up stem beside stem, 8 to 20 cm high; two thirds up each stands one whorl
 * of three leaves, cut into toothed lobes, 3 to 5 cm long; above it, on most, one flower 2 to 4 cm wide of six white petals (now and then
 * seven), often flushed with rose below, round a wreath of yellow stamens. It looks to the sun.
 */
const woodAnemone: Grower = (pen, dice, tier) => {
  const STEMS = 22, turn = dice() * TAU, sun = dice() * TAU;
  for (let s = 0; s < STEMS; s++) {
    const rnd = fork(dice), yaw = turn + s * TURN + rnd() * 0.7, r = 0.165 * Math.sqrt((s + 0.4) / STEMS), high = 0.085 + 0.045 * rnd(), flowers = rnd() < 0.62, tone = rnd(), spin = rnd() * TAU;
    const path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw + rnd() - 0.5, 1.25 + 0.2 * rnd()), high, 3, 0.2, rnd, 0.1), e = along(path, 1), top = path[3];
    if (tier < 2) stalk(pen, tier ? [path[0], path[3]] : path, 0.0011, 0.0009, "stemAnemone", 0);
    for (let k = 0; k < 3; k++) {
      const own = fork(rnd), dir = unit(add(toward(spin + k * 2.094 + (own() - 0.5) * 0.3, 0.22 + 0.3 * own()), e.way, 0.12)), long = 0.047 + 0.013 * own(), foot = add(top, dir, 0.008), own2 = own();
      if (tier === 2 && (k + s) % 3) continue;
      part(pen, STEM, 0.5, 0);
      if (tier === 0) pen.band([top, add(foot, dir, 0.002)], () => 0.0007, "stemAnemone");
      part(pen, LEAF, own2, 0.004);
      // (Its lowest lobes reach back past the place where its stalk ends.)
      const size = tier === 2 ? long * 1.7 : long;
      pen.leaf(add(foot, dir, -0.166 * size), dir, UP, { long: size, wide: size * 1.2, cell: "anemoneLeaf", seg: tier === 2 ? 1 : tier ? 2 : 3, cols: tier ? 1 : 2, sag: 0.7 + 0.8 * own2, fold: 0.1 + 0.5 * own(), twist: (own2 - 0.5) * 0.6 });
    }
    if (!flowers) continue;
    const own = fork(rnd), stem = course(top, unit(add(add(e.way, UP, 0.5), toward(sun + own() - 0.5, 0.2), 0.3)), 0.038 + 0.024 * own(), 3, 0.1, own, 0.08), at = stem[3], n = unit(add(add(UP, toward(sun + (own() - 0.5) * 3.4, 0), 0.6 + 0.85 * own()), along(stem, 1).way, 0.2)), petals = own() < 0.2 ? 7 : 6, size = 0.016 + 0.004 * own(), cup = 0.1 + 0.3 * own();
    if (tier < 2) stalk(pen, tier ? [stem[0], stem[3]] : stem, 0.0008, 0.0007, "stemAnemone", 0);
    part(pen, FLOWER, tone * 0.95, 0.003);
    if (tier) { pen.dome(add(at, n, size * 0.2), n, size * (tier === 2 ? 1.25 : 1.05), tier === 2 ? 0 : -size * 0.35, "anemoneFlower", spin, tier === 2 ? 1 : 2, 0); continue; }
    for (let k = 0; k < petals; k++) {
      const a = spin + (k / petals) * TAU + (own() - 0.5) * 0.12, dir = about(n, a, cup + 0.1 * own());
      pen.leaf(add(add(at, dir, 0.001), n, k % 2 ? 0 : 0.0005), dir, n, { long: size * (0.94 + 0.12 * own()), wide: size * 0.56, cell: "anemonePetal", seg: 2, cols: 2, curl: 0.55, fold: 0.2 });
    }
    part(pen, HEART, tone * 0.95, 0.003);
    // (A green button, and round it two crowns of stamens, the inner one steeper.)
    pen.dome(add(at, n, 0.0022), n, 0.0021, 0.0016, "anemoneHeart", spin, 1);
    rings(pen, at, n, spin, 7, [[0, 0.0004, 0, 0], [0.0066, 0.0034, -0.5, 1]], "anemoneStamens");
    rings(pen, at, n, spin + 0.6, 6, [[0, 0.001, 0, 0], [0.0045, 0.0048, -0.7, 1]], "anemoneStamens");
  }
};

/**
 * Ramsons, wild garlic (Allium ursinum). From each bulb two or three smooth bright leaves, a blade of 12 to 20 cm by 4 to 6 on a stalk it is
 * turned over on; between them one stem of 20 to 35 cm with a loose half ball, 3 to 5 cm wide, of 10 to 20 white stars, each on a
 * stalk of its own and with six narrow pointed petals of 8 to 12 mm.
 */
const ramsons: Grower = (pen, dice, tier) => {
  const BULBS = 9, turn = dice() * TAU;
  for (let s = 0; s < BULBS; s++) {
    const rnd = fork(dice), yaw = turn + s * TURN + rnd() * 0.6, r = 0.15 * Math.sqrt((s + 0.2) / BULBS), foot: V3 = [Math.cos(yaw) * r, 0, Math.sin(yaw) * r];
    for (let i = 0; i < 3; i++) {
      const own = fork(rnd), dir = toward(yaw + i * 2.2 + own() * 0.7, 1.2 + 0.24 * own()), stem = course(add(foot, toward(yaw + i * 2.2, 0), 0.003), dir, 0.05 + 0.045 * own(), 3, -0.5, own, 0.05), e = along(stem, 1), long = 0.13 + 0.05 * own(), tone = own(), spin = own() - 0.5;
      if (tier === 2 && i === 2) continue;
      if (tier < 2) { part(pen, STEM, 0.5, 0); pen.band(tier ? [stem[0], stem[3]] : stem, (t) => 0.0019 + 0.0005 * t, "ramsonsStalk"); }
      part(pen, LEAF, tone, 0.007);
      pen.gloss = 0.06;
      pen.leaf(add(stem[3], e.way, -0.004), e.way, unit(add(UP, toward(yaw + tone * TAU, 0), 0.3)), { long, wide: long * 0.37, cell: "ramsonsLeaf", seg: tier === 2 ? 2 : tier ? 3 : 6, cols: tier === 2 ? 1 : 2, sag: 1.5 + 0.9 * tone, fold: 0.34, twist: spin * 0.9, wave: tier ? 0 : 0.055, lies: true });
      pen.gloss = 0;
    }
    const own = fork(rnd), high = 0.2 + 0.085 * own(), path = course(foot, toward(yaw + own() * 3, 1.38 + 0.12 * own()), high, 5, 0.2, own, 0.06), top = path[5], axis = unit(add(along(path, 1).way, UP, 0.6)), tone = own() * 0.95, spin = own() * TAU, stars = 13 + Math.floor(own() * 4);
    if (s % 5 === 4) continue;
    if (tier < 2) stalk(pen, tier ? [path[0], path[2], path[5]] : path, 0.0019, 0.0015, "stemBluebell", 0);
    part(pen, FLOWER, tone, 0.004);
    if (tier === 2) { pen.card(add(top, UP, -0.022), 0.056, 0.05, "ramsonsUmbel"); continue; }
    // (The thin skin the whole head was wrapped in: two halves, 2 cm long, that hang from under it.)
    if (tier === 0) { part(pen, STEM, 0.5, 0.002); pen.gloss = -0.5; for (const q of [0, 2.7]) strap(pen, top, about(axis, spin + q, 0.35), about(axis, spin + q, -1.2), { long: 0.021, wide: 0.0068, cell: "ramsonsStalk", seg: 3, sag: 2.2, fold: 0.6, tip: 0.3 }); pen.gloss = 0; part(pen, FLOWER, tone, 0.004); }
    for (let k = 0; k < stars; k++) {
      const one = fork(own), up = Math.PI / 2 - 1.5 * Math.sqrt((k + 0.3) / stars), dir = about(axis, spin + k * TURN, up + (one() - 0.5) * 0.25), at = add(top, dir, 0.0165 + 0.004 * one()), n = unit(add(dir, UP, 0.25 * one())), a = one() * TAU, bud = one() < 0.14, size = 0.0088 + 0.0014 * one();
      part(pen, FLOWER, tone, 0.003);
      if (tier === 0) pen.band([top, at], () => 0.0004, "stemBluebell");
      if (tier) { pen.dome(at, n, size * (bud ? 0.5 : 1.08), 0, "ramsonsStar", a, 1, 0.3); continue; }
      if (bud) { bell(pen, at, n, 3, a, [[0, 0.0008, 0.0012, 0.05], [0.0035, 0.0018, 0.0026, 0.5], [0.008, 0.0002, 0.0003, 0.98]], "ramsonsPetal"); continue; }
      for (let q = 0; q < 6; q++) { const d = about(n, a + (q * TAU) / 6, 0.3 + 0.12 * (q % 2)); pen.leaf(add(at, d, 0.0006), d, n, { long: size, wide: size * 0.36, cell: "ramsonsPetal", seg: 2, cols: 1, curl: -0.35 }); }
      part(pen, HEART, tone, 0.003);
      pen.dome(add(at, n, 0.0014), n, 0.0026, 0.001, "ramsonsHeart", a, 1);
    }
  }
};

/**
 * Wood sorrel (Oxalis acetosella). A carpet 5 to 12 cm deep: each leaf on a thin reddish stalk of its own, three hearts 1 to 2 cm long, each
 * folded down along its middle like a little roof. Between them on stalks as thin a few nodding cups 2 to 3 cm wide, five white petals
 * with lilac veins and a yellow foot.
 */
const woodSorrel: Grower = (pen, dice, tier) => {
  const LEAVES = 96, turn = dice() * TAU;
  for (let i = 0; i < LEAVES; i++) {
    const rnd = fork(dice), yaw = turn + i * TURN + rnd() * 0.7, f = Math.sqrt((i + 0.4) / LEAVES), r = 0.155 * f * (0.92 + 0.16 * rnd()), high = (0.026 + 0.05 * rnd()) * (1 - 0.4 * f * f), lean = yaw + (rnd() - 0.5) * 2.4, spin = rnd() * TAU, tone = rnd(), size = 0.0105 + 0.0105 * rnd() ** 0.8, shut = rnd(), droop = shut > 0.86 ? 0.95 : 0.04 + 0.46 * rnd();
    const path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(lean, 1.15 + 0.25 * rnd()), high, 3, 0.4, rnd, 0.12), at = path[3], n = unit(add(add(UP, toward(lean + (rnd() - 0.5) * 3, 0), 0.1 + 0.42 * rnd()), along(path, 1).way, 0.25));
    if (tier === 2) {
      part(pen, LEAF, tone, 0.002);
      if (i % 2) pen.dome(at, n, size * 1.7, -0.004, "sorrelTrefoil", spin, 1);
      continue;
    }
    part(pen, STEM, 0.5, 0);
    pen.band(tier ? [path[0], at] : path, () => 0.00055, "stemAnemone");
    part(pen, LEAF, tone, 0.002);
    if (tier) { pen.dome(add(at, UP, -0.003), n, size * 1.18, 0.007, "sorrelTrefoil", spin, 2); continue; }
    for (let k = 0; k < 3; k++) { const dir = about(n, spin + k * 2.094, -droop); pen.leaf(at, dir, n, { long: size, wide: size * 1.2, cell: "sorrelLeaflet", seg: 2, cols: 2, sag: 0.25, fold: -0.24 - 0.5 * droop }); }
  }
  // The rootstock it all comes from: thin, reddish, creeping through the moss, with the swollen scales of old stalks on it.
  for (let i = 0; i < 6; i++) {
    const rnd = fork(dice), yaw = turn + i * 1.05, line = course([Math.cos(yaw) * 0.02, 0.004, Math.sin(yaw) * 0.02], toward(yaw, 0), 0.13, 4, 0, rnd, 0.35).map((p, k): V3 => [p[0], k % 2 ? 0.0012 : -0.004, p[2]]);
    if (tier === 0) { part(pen, STEM, 0.3, 0); pen.band(line, (t) => 0.0013 - 0.0004 * t, "stemAnemone"); }
  }
  for (let i = 0; i < 8; i++) {
    const rnd = fork(dice), yaw = turn + 1 + i * TURN, r = 0.12 * Math.sqrt((i + 0.4) / 8), high = 0.07 + 0.034 * rnd(), lean = rnd() * TAU, tone = rnd() * 0.95, spin = rnd() * TAU, size = 0.0125 + 0.002 * rnd();
    const path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(lean, 1.35), high, 4, 0.2, rnd, 0.08), n = unit(add(toward(lean, 0), UP, 0.35 + 0.8 * rnd())), top = add(add(path[4], UP, 0.004), toward(lean, 0), 0.004);
    part(pen, STEM, 0.5, 0);
    if (tier < 2) pen.band(tier ? [path[0], path[4]] : [...path, top], () => 0.0005, "stemAnemone");
    part(pen, FLOWER, tone, 0.003);
    if (tier) { pen.dome(add(top, n, 0.005), n, size * 1.02, tier === 2 ? 0 : -0.008, "sorrelFlower", spin, tier === 2 ? 1 : 2, 0); continue; }
    for (let k = 0; k < 5; k++) { const dir = about(n, spin + k * 1.2566, 0.78); pen.leaf(add(add(top, dir, 0.0006), n, 0.0003 * (k % 2)), dir, about(n, spin + k * 1.2566, -0.62), { long: size, wide: size * 0.8, cell: "sorrelPetal", seg: 3, cols: 2, curl: -0.62, fold: -0.2 }); }
    part(pen, HEART, tone, 0.003);
    pen.dome(add(top, n, 0.0045), n, 0.0034, 0.0015, "sorrelHeart", spin, 1);
  }
};

/**
 * Hare's-tail cotton grass (Eriophorum vaginatum). A tight tussock of wiry blades, 1 mm wide and 20 to 35 cm long, last year's still among
 * them as straw; out of it stand stems of 30 to 50 cm, each with one upright white brush 2 to 3 cm long, from late May into July.
 */
const cottonGrassTussock: Grower = (pen, dice, tier) => {
  const BLADES = 300, STEMS = 15, turn = dice() * TAU, heads: V3[] = [];
  // The foot it stands on: last years' sheaths, brown, packed upright one against the next.
  for (let i = 0; i < 46; i++) {
    const rnd = fork(dice), f = Math.sqrt((i + 0.4) / 46), yaw = turn + i * TURN, r = 0.062 * f;
    if (tier) continue;
    part(pen, LEAF, rnd(), 0); pen.gloss = -0.9;
    strap(pen, [Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, 1.5 - 0.42 * f), toward(yaw + Math.PI, 0.3), { long: 0.035 + 0.045 * rnd(), wide: 0.0055, cell: "cottonStraw", seg: 3, tip: 0.15 });
    pen.gloss = 0;
  }
  for (let i = 0; i < BLADES; i++) {
    const rnd = fork(dice), f = Math.sqrt((i + 0.3) / BLADES), yaw = turn + i * TURN + rnd() * 0.6, r = 0.056 * f, straw = i % 5 === 4, long = (0.17 + 0.17 * rnd()) * (straw ? 0.72 : 1), out = yaw + (rnd() - 0.5) * 1.1;
    const path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(out, 1.5 - (0.18 + 0.75 * rnd()) * (0.25 + 0.75 * f)), long, 4, straw ? -2.2 : -0.55 - 0.7 * rnd(), rnd, 0.05);
    part(pen, STEM, 0.5, 0);
    if (tier === 2 ? i % 9 : tier && i % 3) continue;
    pen.band(tier === 2 ? [path[0], path[4]] : tier ? [path[0], path[2], path[4]] : path, (t) => (0.0007 - 0.00045 * t * t) * (tier === 2 ? 5 : tier ? 2 : 1), straw ? "cottonStraw" : "cottonBlade", 0.012);
  }
  for (let i = 0; i < STEMS; i++) {
    const rnd = fork(dice), yaw = turn + 1 + i * TURN, r = 0.05 * Math.sqrt((i + 0.4) / STEMS), high = 0.29 + 0.12 * rnd(), path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw + rnd() - 0.5, 1.5 - 0.3 * rnd()), high, 4, 0.12, rnd, 0.05), top = clearOf(heads, path, () => path[4], 0.038), way = along(path, 1).way, tone = rnd() * 0.95, spin = rnd() * TAU, size = 0.025 + 0.007 * rnd();
    if (tier < 2) stalk(pen, path, 0.0009, 0.0006, "cottonBlade", tier);
    part(pen, FLOWER, tone, 0.004);
    if (tier === 2) { pen.card(add(top, UP, -0.004), size, size, "cottonPlume"); continue; }
    if (tier) { for (let k = 0; k < 3; k++) pen.leaf(add(top, way, -0.004), way, toward(spin + k * 1.05, 0), { long: size * 0.95, wide: size * 0.86, cell: "cottonPlume", seg: 1, cols: 1, v0: 0.12 }); continue; }
    // (Silk, not petals. The picture is of the whole brush, dark scales at its foot and its hairs running out one by one: nine of them round the stem's end, the inner
    // ones upright, the outer ones leaning out and drawn in again at their tips, make it round without an edge anywhere.)
    for (let k = 0; k < 9; k++) {
      const own = fork(rnd), outer = k > 2, y = spin + k * (outer ? 1.047 : 2.094) + 0.3 * own(), out = about(way, y, outer ? 0.78 + 0.22 * own() : 1.3);
      pen.leaf(add(add(top, way, -0.0035), about(way, y, 0), 0.0008), out, about(way, y + Math.PI, outer ? 0.4 : 0), { long: size * (outer ? 0.86 + 0.14 * own() : 1.02), wide: size * (outer ? 0.66 : 0.8), cell: "cottonPlume", seg: 2, cols: 2, curl: outer ? -0.55 : 0, fold: outer ? -0.35 : 0.2, v0: 0.03 });
    }
  }
};

/**
 * Grey-leaved cistus (Cistus albidus). A round bush half a metre high and more, forked from its foot, its old stems reddish and
 * peeling. Leaves in pairs, each pair crosswise to the last, 2 to 5 cm long, oval, flat, felted whitish grey and there all year. At the
 * shoots' ends from March to June flowers 4 to 6 cm wide of five crumpled rose petals round a boss of yellow stamens; each lasts a day.
 */
const cistusScrub: Grower = (pen, dice, tier) => {
  const STEMS = 14, turn = dice() * TAU;
  for (let s = 0; s < STEMS; s++) {
    const rnd = fork(dice), f = Math.sqrt((s + 0.4) / STEMS), yaw = turn + s * TURN + rnd() * 0.5, r = 0.045 * f, high = 0.33 + 0.08 * rnd() + 0.13 * f * f;
    const path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, 1.5 - 0.98 * f), high, 6, 0.5, rnd, 0.14);
    part(pen, STEM, 0.5, 0);
    if (tier === 0) pen.tube([path[0], path[2], path[4], path[6]], (t) => 0.0068 - 0.0058 * t, "stemCistus", 5);
    else if (tier === 1) pen.band([path[0], path[3], path[6]], (t) => 0.0055 - 0.0035 * t, "stemCistus");
    let side = rnd() * TAU;
    for (let k = 0; k < 7; k++) {
      const own = fork(rnd), end = k === 6, whole = k < 3; side += TURN;
      const from = along(path, end ? 0.96 : 0.16 + 0.125 * k + 0.05 * own()), long = (end ? 0.075 : whole ? 0.155 : 0.095) + 0.04 * own(), dir = end ? from.way : unit(add(add(toward(side, 0.5 + 0.4 * own()), from.way, 0.45), toward(yaw, 0), 0.25 - 0.4 * (k % 3 === 0 ? 1 : 0))), twig = course(from.at, dir, long, 3, 0.45, own, 0.12), tone = own(), spin = own() * TAU, blossom = own(), leafy = fork(own), flower = fork(own);
      // (Felted on both sides: the light that comes through is grey, not green.)
      pen.gloss = -0.6;
      if (tier === 2) {
        part(pen, LEAF, tone, 0.004);
        if (k === 1 || k === 4 || end) pen.card(add(from.at, UP, -0.03), 0.22, 0.22, "cistusShootB");
      } else if (whole || tier) {
        // (Down in the bush a picture of the whole shoot, three times across itself; farther off everywhere, one of a bushier one.)
        part(pen, LEAF, tone, 0.003);
        for (let q = 0; q < 3; q++) if (tier === 0 || q === 0 || (q === 1 && !whole)) pen.leaf(from.at, dir, turned(squared(dir, UP), dir, spin + q * (tier ? 1.5 : 1.047)), { long: long * 1.12, wide: long * (tier ? 0.95 : 0.56), cell: tier ? "cistusShootB" : "cistusShootA", seg: tier ? 1 : 2, cols: 1, sag: -0.35 });
      } else {
        // (Up in the light: the same picture for the foot of the shoot, and leaves of its own from there to its end.)
        part(pen, LEAF, tone, 0.003);
        pen.leaf(add(from.at, dir, -0.03), dir, turned(squared(dir, UP), dir, spin), { long: 0.15, wide: 0.074, cell: "cistusShootA", seg: 1, cols: 1 });
        part(pen, STEM, 0.5, 0);
        pen.band([along(twig, 0.2).at, along(twig, 0.6).at, twig[3]], (t) => 0.0014 - 0.0004 * t, "stemCistusYoung");
        for (let i = 0; i < 4; i++) {
          const e = along(twig, 0.25 + 0.245 * i), top = i === 3, size = (top ? 0.026 : 0.042 + 0.008 * leafy()) * (1 - 0.08 * i), n = turned(squared(e.way, UP), e.way, spin + i * 1.57 + (leafy() - 0.5) * 0.4), lift = top ? 1.2 : 0.45 + 0.35 * leafy();
          for (const hand of [1, -1]) {
            const out = unit(add([n[0] * hand, n[1] * hand, n[2] * hand], e.way, lift));
            part(pen, LEAF, (tone + 0.37 * i + (hand > 0 ? 0.19 : 0)) % 1, 0.003);
            pen.leaf(add(e.at, out, 0.001), out, e.way, { long: size, wide: size * 0.52, cell: "cistusLeaf", seg: 1, cols: i ? 2 : 1, fold: 0.2 });
          }
        }
      }
      pen.gloss = 0;
      if (!(end ? blossom < 0.76 : k > 3 && blossom < 0.2)) continue;
      const tip = along(twig, 1), neck = course(tip.at, unit(add(tip.way, UP, 0.5)), 0.018 + 0.012 * flower(), 2, 0.2, flower, 0.1), at = neck[2], n = unit(add(add(UP, toward(yaw, 0), 0.75 * f + 0.2), along(neck, 1).way, 0.5)), size = 0.027 + 0.0045 * flower(), a = flower() * TAU, open = 0.14 + 0.4 * flower(), when = flower() * 0.95;
      part(pen, FLOWER, when, 0.004);
      if (tier === 2) { if (end) pen.dome(add(at, n, 0.004), n, size * 1.15, 0, "cistusFlower", a, 1, 0.4); continue; }
      if (tier) { pen.dome(add(at, n, 0.004), n, size * 1.04, -0.012, "cistusFlower", a, 2, 0); continue; }
      part(pen, STEM, 0.5, 0);
      pen.band(neck, () => 0.0008, "stemCistusYoung");
      part(pen, FLOWER, when, 0.004);
      for (let q = 0; q < 5; q++) { const d = about(n, a + q * 1.2566, open + 0.12 * flower()); pen.phase = when * 40 + q; pen.leaf(add(add(at, d, 0.001), n, 0.0009 * (q % 3)), d, turned(n, d, 0.2), { long: size * (0.92 + 0.14 * flower()), wide: size * 1.18, cell: "cistusPetal", seg: 3, cols: 2, curl: 0.5 - 1.1 * flower(), fold: 0.05 + 0.25 * flower(), wave: 0.085, v0: 0.05 }); }
      // (Behind them the five sepals, broad, pointed, as grey as the leaves.)
      part(pen, HEART, when, 0.004); pen.gloss = -0.6;
      for (let q = 0; q < 5; q++) { const d = about(n, a + 0.63 + q * 1.2566, open - 0.12); pen.leaf(add(at, n, -0.0012), d, n, { long: 0.015, wide: 0.0095, cell: "cistusLeaf", seg: 1, cols: 1 }); }
      pen.gloss = 0;
      part(pen, HEART, when, 0.004);
      rings(pen, at, n, a, 6, [[0, 0.0055, 0, 0], [0.0045, 0.0085, 0.5, 0.45], [0.0088, 0.0068, 1.2, 1]], "cistusBoss");
      // A bud beside it, that opens on another day.
      const b = add(tip.at, unit(add(tip.way, toward(side + 2, 0.3), 0.7)), 0.014);
      part(pen, STEM, 0.5, 0);
      pen.band([tip.at, b], () => 0.0007, "stemCistusYoung");
      part(pen, FLOWER, when * 0.8, 0.004);
      body(pen, b, unit(add(UP, toward(side + 2, 0), 0.4)), 0.013, [[0, 0.0014], [0.35, 0.0036], [0.7, 0.0026], [1, 0.0006]], "cistusBud", 4, (t, c) => [0.5 + 0.36 * c, 0.1 + 0.8 * t]);
    }
  }
};

/**
 * Cloudberry (Rubus chamaemorus). No bush: single shoots 8 to 20 cm high from a rootstock under the moss, each with one to three round,
 * wrinkled leaves of five to seven shallow lobes, 4 to 8 cm wide, and at its end one white flower 2 to 3 cm wide in June. In late July
 * the flower has become one berry of 1.5 to 2 cm, made of some 5 to 20 large round parts, red when unripe and amber when ripe, on five
 * dry sepals turned back.
 */
const cloudberry: Grower = (pen, dice, tier) => {
  const SHOOTS = 15, turn = dice() * TAU;
  for (let s = 0; s < SHOOTS; s++) {
    const rnd = fork(dice), yaw = turn + s * TURN + rnd() * 0.7, r = 0.165 * Math.sqrt((s + 0.4) / SHOOTS), high = 0.08 + 0.06 * rnd(), leaves = 2 + (rnd() < 0.35 ? 1 : 0), spin = rnd() * TAU, bears = rnd() < 0.62;
    const path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw + rnd() - 0.5, 1.35 + 0.15 * rnd()), high, 4, 0.2, rnd, 0.1), top = path[4];
    // (One that bears nothing ends in its last leaf.)
    const last = 0.45 + 0.22 * (leaves - 1);
    if (tier < 2) stalk(pen, bears ? path : [path[0], along(path, last * 0.33).at, along(path, last * 0.66).at, along(path, last).at], 0.0012, 0.0008, "stemAnemone", tier);
    for (let k = 0; k < leaves; k++) {
      const own = fork(rnd), e = along(path, 0.45 + 0.22 * k), side = spin + k * 2.6 + own() * 0.6, neck = course(e.at, toward(side, 0.75 + 0.35 * own()), 0.026 + 0.02 * own(), 2, 0.1, own, 0.1), size = (0.056 + 0.018 * own()) * (1 - 0.1 * k), tone = own(), dir = toward(side, 0.12 + 0.22 * own());
      if (tier === 2 && k) continue;
      if (tier < 2) { part(pen, STEM, 0.5, 0); pen.band(tier ? [neck[0], neck[2]] : neck, () => 0.0007, "stemAnemone"); }
      part(pen, LEAF, tone, 0.004);
      const long = tier === 2 ? size * 1.35 : size;
      pen.leaf(add(neck[2], dir, -0.24 * long), dir, unit(add(UP, toward(own() * TAU, 0), 0.25)), { long, wide: long, cell: "cloudberryLeaf", seg: tier === 2 ? 1 : tier ? 2 : 4, cols: tier === 2 ? 1 : tier ? 2 : 4, sag: 0.35, fold: 0.24, wave: tier ? 0 : 0.035 });
    }
    if (!bears) continue;
    const own = fork(rnd), neck = course(top, unit(add(along(path, 1).way, UP, 0.5)), 0.022 + 0.022 * own(), 2, 0.2, own, 0.12), at = neck[2], n = unit(add(along(neck, 1).way, toward(own() * TAU, 0), 0.45)), tone = own() * 0.95, a = own() * TAU, size = 0.0085 + 0.0012 * own();
    if (tier < 2) stalk(pen, neck, 0.0008, 0.0007, "stemAnemone", tier);
    part(pen, FLOWER, tone, 0.004);
    if (tier) pen.dome(add(at, n, 0.003), n, size * 1.7, tier === 2 ? 0 : -0.006, "cloudberryFlower", a, tier === 2 ? 1 : 2, 0.3);
    else rings(pen, at, n, a, 10, [[0, 0, 0, 0], [0.0055, 0.001, 0.2, 0.4], [0.0142, 0.0062, -0.4, 1]], "cloudberryFlower", (c, q) => 0.0016 * q * Math.cos(5 * c));
    part(pen, FRUIT, tone, 0.004);
    if (tier) { pen.band([add(at, n, -0.006), add(at, n, size * 1.75)], () => size * (tier === 2 ? 1.5 : 1.3), "cloudberryFruit"); continue; }
    for (let k = 0; k < 5; k++) { const d = about(n, a + k * 1.2566, -0.35 - 0.4 * own()); pen.leaf(at, d, n, { long: 0.0105, wide: 0.0055, cell: "cloudberrySepal", seg: 2, cols: 1, curl: -0.5, v0: 0.97, v1: 0.05 }); }
    pen.gloss = 0.7;
    const mid = add(at, n, size * 0.5);
    // (And flesh behind the creases, or the ground would show through where three of them meet.)
    body(pen, add(at, n, -size * 0.1), n, size * 1.3, [[0, size * 0.5], [1, size * 0.62]], "cloudberryDrupelet", 5, (t, c) => [0.5 + 0.2 * c, 0.6 + 0.2 * t]);
    for (let k = 0; k < 9; k++) {
      // (A ring of six low on the cup, three on top: large, round, with deep creases between them.)
      const ring = k < 6 ? 0 : 1, d = about(n, a + (ring ? 0.4 + k * 2.094 : k * 1.047), [-0.02, 0.98][ring] + (own() - 0.5) * 0.16), big = size * (0.5 + 0.08 * own());
      body(pen, add(mid, d, size * 0.16), d, size * 0.88, [[0, big * 0.72], [0.42, big], [0.8, big * 0.76], [1, big * 0.2]], "cloudberryDrupelet", 7, (t, c) => [0.5 + 0.3 * c, 0.15 + 0.6 * t]);
    }
    pen.gloss = 0;
  }
};

/**
 * Two pictures of one spike or shoot, crossed along its own way (one, farther off): `long` metres of it from `at`, `wide` across.
 * `v0`: how far up the picture it begins.
 */
const crossed = (pen: Pen, at: V3, way: V3, spin: number, long: number, wide: number, cell: HerbCellName, sheets = 2, v0 = 0) => {
  const side = squared(unit(way), UP);
  for (let k = 0; k < sheets; k++) pen.leaf(at, way, turned(side, unit(way), spin + (k * Math.PI) / sheets), { long, wide, cell, seg: 1, cols: 1, v0 });
};

/**
 * Heather or ling (Calluna vulgaris). A low bush of 20 to 50 cm on a woody foot: wiry brown stems lie outward and turn up, branch again and
 * again, and bear short side shoots closed over by scale leaves of 2 mm. In August every shoot ends in a spike of 5 to 15 cm of small open
 * flowers, mauve-pink, a green tip above them. They keep their shape when they are over: a heath is russet with them until spring.
 */
const heather: Grower = (pen, dice, tier) => {
  pen.supple = false;
  const STEMS = 56, turn = dice() * TAU, lop = dice() * TAU, shoots = ["heatherShootD", "heatherShootA", "heatherShootB", "heatherShootC"] as const, wide = [0.5, 0.6, 0.53, 0.49];
  for (let s = 0; s < STEMS; s++) {
    const rnd = fork(dice), f = Math.sqrt((s + 0.5) / STEMS), yaw = turn + s * TURN + (rnd() - 0.5) * 0.8, out = f * (0.86 + 0.18 * Math.sin(yaw * 2 + lop) + 0.16 * rnd()), high = 0.27 * (1 - 0.5 * f * f) * (0.7 + 0.42 * rnd());
    const foot: V3 = [Math.cos(yaw) * 0.24 * out, 0, Math.sin(yaw) * 0.24 * out], top: V3 = [Math.cos(yaw) * 0.45 * out, high, Math.sin(yaw) * 0.45 * out], low: V3 = [foot[0] * 1.5, high * 0.22, foot[2] * 1.5], mid: V3 = [Math.cos(yaw + 0.12) * 0.41 * out, high * 0.58, Math.sin(yaw + 0.12) * 0.41 * out];
    const path = [foot, low, mid, top], upward = unit(add(UP, toward(yaw, 0), 0.5 * out)), spin = rnd() * TAU, bloom = rnd(), crown = 0.13 + 0.03 * rnd(), first = rnd();
    // (One picture of flowers, and in its place the same ones dried: the first to fade is the first to stand there brown.)
    const spike = (at: V3, way: V3, long: number, tone: number, a: number, k: number) => {
      part(pen, FLOWER, tone, 0.003);
      crossed(pen, at, way, a, long, long * (k % 2 ? 0.25 : 0.22), k % 2 ? "heatherSpikeA" : "heatherSpikeB");
      part(pen, FRUIT, 1 - tone, 0.003);
      crossed(pen, at, way, a, long, long * 0.25, "heatherDry");
    };
    if (tier === 2) {
      if (s % 5) continue;
      part(pen, LEAF, first, 0.002);
      crossed(pen, add(foot, UP, 0.01), unit(add(top, foot, -1)), spin, high * 1.05, 0.2, "heatherShootD");
      const at = add(top, UP, -0.07);
      part(pen, FLOWER, bloom, 0.003);
      crossed(pen, at, upward, spin, 0.17, 0.2, "heatherCrown");
      part(pen, FRUIT, 1 - bloom, 0.003);
      crossed(pen, at, upward, spin, 0.17, 0.2, "heatherCrownDry");
      continue;
    }
    if (tier === 0) { part(pen, STEM, 0.5, 0); pen.band(path, (t) => 0.0032 - 0.0022 * t, "stemHeather"); }
    // The leafy side shoots, from low down, where they are old and dark, to the stem's end.
    const SIDES = tier ? 3 : 6;
    for (let k = 0; k < SIDES; k++) {
      const own = fork(rnd), t = tier ? 0.3 + 0.26 * k : 0.2 + 0.15 * k, from = chord(path, t), way = unit(add(add(from.way, UP, 0.35), toward(spin + k * TURN, 0.2), 0.75 - 0.4 * t)), size = own(), age = own(), lie = own() * TAU, turnedBy = own(), long = (tier ? 0.15 : 0.1 + 0.045 * size) * (1.15 - 0.3 * f), c = (s + k) % 4;
      part(pen, LEAF, 0.04 + 0.62 * t * (0.6 + 0.6 * age), 0.002);
      pen.leaf(from.at, way, unit(add(UP, toward(lie, 0), 0.8)), { long, wide: long * wide[c] * (tier ? 1.35 : 1.15), cell: shoots[c], seg: tier || k > 3 ? 1 : 2, cols: tier ? 1 : 2, fold: 0.6, twist: (turnedBy - 0.5) * 0.8 });
    }
    if (tier) {
      const at = add(top, UP, -0.05);
      part(pen, FLOWER, bloom, 0.003);
      crossed(pen, at, upward, spin, crown, crown * 0.72, "heatherCrown");
      part(pen, FRUIT, 1 - bloom, 0.003);
      crossed(pen, at, upward, spin, crown, crown * 0.72, "heatherCrownDry");
      continue;
    }
    // The spikes: the stem's own, the longest, and those of its last side shoots round it, each rising from a green one.
    for (let k = 0; k < 7; k++) {
      const own = fork(rnd), from = chord(path, k ? 0.62 + 0.06 * k : 0.97), way = k ? unit(add(upward, toward(spin + k * 1.7, 0.1), 0.34 + 0.24 * own())) : upward, long = (k ? 0.045 : 0.062) + 0.032 * own();
      part(pen, LEAF, 0.5 + 0.4 * own(), 0.002);
      if (k) crossed(pen, from.at, way, own() * TAU, 0.045, 0.023, "heatherTip", 1);
      spike(add(from.at, way, k ? 0.027 : 0), way, long, own(), own() * TAU, k + s);
    }
  }
};

/**
 * Bell heather (Erica cinerea). Finer and more upright than ling, 15 to 40 cm: thin brown stems with needles of 5 mm in threes and a tuft
 * of small ones between, and from July on, round the upper part of every stem, ring over ring of hanging bells of 5 to 6 mm, reddish purple.
 */
const bellHeather: Grower = (pen, dice, tier) => {
  pen.supple = false;
  const STEMS = 72, turn = dice() * TAU, lop = dice() * TAU;
  for (let s = 0; s < STEMS; s++) {
    const rnd = fork(dice), f = Math.sqrt((s + 0.5) / STEMS), yaw = turn + s * TURN + (rnd() - 0.5) * 0.9, r = 0.4 * f * (0.86 + 0.18 * Math.sin(yaw * 2 + lop) + 0.14 * rnd()), high = 0.21 * (1 - 0.42 * f * f) * (0.66 + 0.5 * rnd()), spin = rnd() * TAU, tone = rnd();
    const foot: V3 = [Math.cos(yaw) * r * 0.62, 0, Math.sin(yaw) * r * 0.62], top: V3 = [Math.cos(yaw) * r, high, Math.sin(yaw) * r], mid: V3 = [Math.cos(yaw) * r * 0.9, high * 0.45, Math.sin(yaw) * r * 0.9], path = [foot, mid, top], upward = unit(add(UP, toward(yaw, 0), 0.35 * f)), long = 0.075 + 0.03 * rnd();
    const flowers = (size: number, sheets: number) => {
      part(pen, FLOWER, tone, 0.003);
      crossed(pen, add(top, upward, -0.25 * size), upward, spin, size, size * 0.56, "ericaSpray", sheets);
      part(pen, FRUIT, 1 - tone, 0.003);
      crossed(pen, add(top, upward, -0.25 * size), upward, spin, size, size * 0.56, "ericaDry", sheets);
    };
    if (tier === 2) {
      if (s % 7) continue;
      part(pen, LEAF, tone, 0.002);
      crossed(pen, foot, unit(add(top, foot, -1)), spin, high * 1.1, 0.16, "ericaSprig");
      flowers(0.15, 2);
      continue;
    }
    if (tier === 0) { part(pen, STEM, 0.5, 0); pen.band(path, (t) => 0.0016 - 0.0008 * t, "stemErica"); }
    for (let k = 0; k < (tier ? 2 : 5); k++) {
      const own = fork(rnd), t = tier ? 0.05 + 0.4 * k : 0.06 + 0.17 * k, from = chord(path, t), way = unit(add(add(from.way, UP, 0.5), toward(spin + k * TURN, 0.2), k ? 0.75 - 0.5 * t : 0.1)), big = own(), age = own(), lie = own() * TAU, size = (tier ? 0.13 : 0.085 + 0.04 * big) * (1.1 - 0.25 * f);
      part(pen, LEAF, 0.05 + 0.85 * t * age, 0.002);
      if (tier || k % 2) crossed(pen, from.at, way, lie, size * 0.8, size * 0.66, "ericaSprig", tier ? 1 : 2);
      else crossed(pen, from.at, way, lie, size, size * 0.27, "ericaShoot");
    }
    flowers(tier ? long * 1.25 : long, tier ? 1 : 2);
    if (tier) continue;
    // A few bells that hang free of the pictures, and round.
    for (let k = 0; k < 3; k++) {
      const own = fork(rnd), a = spin + k * TURN * 1.3, side = toward(a, -0.25 - 0.4 * own()), at = add(add(top, upward, long * (0.05 + 0.5 * own())), toward(a, 0), 0.006);
      part(pen, FLOWER, tone, 0.003);
      pen.gloss = 0.15;
      body(pen, at, side, 0.0072, [[0, 0.0011], [0.36, 0.0024], [1, 0.0014]], "ericaBell", 4, (t, c) => [0.5 + 0.4 * c, 0.94 - 0.86 * t]);
      pen.gloss = 0;
    }
  }
};

export const FOREST_GROWERS: Record<keyof typeof FOREST_HABITS, Grower> = { bilberry, crowberry, bluebell, woodAnemone, ramsons, woodSorrel, cottonGrassTussock, cistusScrub, cloudberry, heather, bellHeather };
