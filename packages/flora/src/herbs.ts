// The tall herbs, water plants and brambles as meshes: real stems that branch, leaves that fold and hang, flowers set
// where the kind sets them, in pictures cut out by tools/scans/herbs.mjs. Every shape is worked out once from its seed
// and drawn three ways: whole within arm's reach, plain across a clearing, a few cards beyond (`HerbTier`). All in metres,
// for a plant of the kind's own size; the ground is y = 0. Pure arithmetic: herbLayer.ts gives it to the graphics card.
// More kinds, by where they grow, are in `herbs/`: dry lands, the tropics, wild flowers, woods and heaths.

import type { HerbCellName } from "./herbCells.ts";
import { type Grower, HERB_SETUP, HERB_SHADE, HERB_SHADES, type HerbMesh, type HerbTier, Pen, TAU, UP, type V3, add, along, chord, course, cross, fork, mixed, random, squared, thinned, toward, turned, unit } from "./herbPen.ts";
import { DRY_GROWERS } from "./herbs/dry.ts";
import { daisy, meadowsweet, rose } from "./herbs/field.ts";
import { FOREST_GROWERS } from "./herbs/forest.ts";
import { TROPIC_GROWERS } from "./herbs/tropic.ts";
import { WILD_GROWERS, about, body, outline, strap } from "./herbs/wild.ts";
import { LEGACY_GROWERS, WORLD_GROWERS } from "./herbs/world.ts";
import type { FloraHabit } from "./species.ts";

export { HERB_SETUP, HERB_SHADE, HERB_SHADES, type HerbMesh, type HerbTier } from "./herbPen.ts";

/** Cow parsley: hollow stems that fork at every joint, each fork ending in a flat head of small white clusters; feathery leaves low down. */
const umbel: Grower = (pen, rnd, tier) => {
  interface Head { at: V3; n: V3; r: number; tone: number; spin: number; rays: number }
  const stems: { path: V3[]; r0: number; r1: number }[] = [], heads: Head[] = [], leaves: { at: V3; dir: V3; long: number; tone: number; stalk: V3[]; up: V3 }[] = [], tilted = () => add(UP, toward(rnd() * TAU, 0), 0.25 + 0.45 * rnd());
  const count = 3 + (rnd() < 0.5 ? 1 : 0), turn = rnd() * TAU;
  const head = (path: V3[], r: number) => { const e = along(path, 1); heads.push({ at: path[path.length - 1], n: unit(add(e.way, UP, 1.6)), r, tone: rnd(), spin: rnd() * TAU, rays: 9 + Math.floor(rnd() * 4) }); };
  for (let s = 0; s < count; s++) {
    const yaw = turn + (s / count) * TAU + rnd() * 0.8, tall = (s === 0 ? 1 : 0.7 + 0.22 * rnd()) * 1.0;
    const main = course([Math.cos(yaw) * 0.03, 0, Math.sin(yaw) * 0.03], toward(yaw, 1.32 + 0.12 * rnd()), tall, 8, 0.25, rnd, 0.05);
    stems.push({ path: main, r0: 0.0055, r1: 0.0022 });
    head(main, 0.049 + 0.012 * rnd());
    let side = rnd() * TAU;
    for (const t of [0.4, 0.58, 0.72, 0.85]) {
      side += 2.4 + rnd() * 0.6;
      const from = along(main, t + 0.04 * rnd()), long = tall * (1.02 - t) * (0.78 + 0.3 * rnd());
      const arm = course(from.at, unit(add(from.way, toward(side, 0.2), 0.85)), long, 4, 0.75, rnd, 0.06);
      stems.push({ path: arm, r0: 0.0034, r1: 0.0015 });
      head(arm, 0.038 + 0.014 * rnd());
      if (t < 0.7 || rnd() < 0.7) {
        const fork = along(arm, 0.45), twig = course(fork.at, unit(add(fork.way, toward(side + (rnd() < 0.5 ? 1.5 : -1.5), 0.3), 0.8)), long * 0.5, 3, 0.7, rnd, 0.06);
        stems.push({ path: twig, r0: 0.0022, r1: 0.0012 });
        head(twig, 0.028 + 0.012 * rnd());
      }
      // (The leaf that sheathes the joint.)
      leaves.push({ at: from.at, dir: toward(side + 0.3, 0.45), long: 0.3 * (1.2 - t) + 0.05, tone: rnd(), stalk: [], up: tilted() });
    }
  }
  const low = 10 + Math.floor(rnd() * 3);
  for (let i = 0; i < low; i++) {
    const yaw = turn + i * 2.4 + rnd() * 0.5, long = 0.26 + 0.14 * rnd();
    const stalk = course([Math.cos(yaw) * 0.02, 0, Math.sin(yaw) * 0.02], toward(yaw, 0.7 + 0.65 * rnd()), 0.12 + 0.3 * rnd(), 3, -0.5, rnd, 0.05), e = along(stalk, 1);
    leaves.push({ at: stalk[3], dir: unit(add(e.way, toward(yaw, 0), 0.5)), long, tone: rnd(), stalk, up: tilted() });
  }
  pen.shade = HERB_SHADE.stem;
  stems.forEach((s, i) => {
    if (tier === 2 && i > 8) return;
    pen.tone = 0.4;
    const r = (t: number) => s.r0 + (s.r1 - s.r0) * t;
    if (tier === 0 && s.r0 > 0.003) pen.tube(thinned(s.path, s.path.length > 6 ? 2 : 1), r, "stemUmbel", 5);
    else pen.band(tier === 2 ? [s.path[0], s.path[s.path.length - 1]] : thinned(s.path, 2), r, "stemUmbel");
  });
  leaves.forEach((l, i) => {
    if (tier === 2 && i % 2) return;
    pen.tone = l.tone; pen.phase = l.tone * 40; pen.sway = 0.012;
    if (l.stalk.length && tier < 2) { pen.shade = HERB_SHADE.stem; pen.band(tier ? [l.stalk[0], l.stalk[3]] : l.stalk, () => 0.0018, "stemUmbel"); }
    pen.shade = HERB_SHADE.leaf;
    if (tier === 2) pen.leaf(l.at, l.dir, l.up, { long: l.long * 1.15, wide: l.long * 1.05, cell: "leafUmbel", seg: 1, cols: 1 });
    else pen.leaf(l.at, l.dir, l.up, { long: l.long, wide: l.long * 0.86, cell: "leafUmbel", seg: tier ? 2 : 4, cols: tier ? 1 : 2, sag: 0.9, fold: 0.16, wave: tier ? 0 : 0.05 });
  });
  for (const h of heads) {
    pen.tone = h.tone; pen.phase = h.tone * 50; pen.sway = 0.004;
    if (tier === 0) {
      const a = squared(h.n, [1, 0, 0]), b = cross(h.n, a);
      for (let k = 0; k < h.rays; k++) {
        const q = h.spin + k * 2.4, out = Math.sqrt((k + 0.35) / h.rays) * (0.94 + 0.12 * Math.sin(k * 5.1 + h.spin)), high = h.r * (0.86 - 0.3 * out * out);
        const end = add(add(add(h.at, a, Math.cos(q) * out * h.r), b, Math.sin(q) * out * h.r), h.n, high), n = unit(add(h.n, add([0, 0, 0], unit(add(end, h.at, -1))), 0.8));
        pen.shade = HERB_SHADE.stem;
        pen.band([h.at, end], () => 0.0006, "stemUmbel");
        pen.shade = HERB_SHADE.flower; pen.tone = 0.5 + 0.5 * Math.sin(k * 7.3 + h.spin);
        pen.dome(end, n, h.r * (0.3 + 0.05 * Math.sin(k * 3.7)), 0, "umbellet", q, 1, 0.85);
        pen.tone = h.tone;
      }
    } else {
      pen.shade = HERB_SHADE.flower;
      if (tier === 1) pen.dome(add(h.at, h.n, h.r * 0.75), h.n, h.r * 0.96, h.r * 0.36, "umbelTop", h.spin);
      pen.card(h.at, h.r * (tier === 1 ? 1.58 : 1.88), h.r * (tier === 1 ? 0.9 : 0.98), "umbelSide", -h.r * 0.06);
    }
  }
};

/** Yellow flag: flat fans of sword leaves out of one creeping root, and a stem or two with yellow flowers above them. */
const iris: Grower = (pen, dice, tier) => {
  const blades = ["bladeIrisA", "bladeIrisB", "bladeIrisC", "bladeIrisD"] as const, fans = 11 + (dice() < 0.5 ? 1 : 0), heading = dice() * TAU, luck = dice(), second = dice();
  pen.shade = HERB_SHADE.leaf;
  // One rootstock, many fans: each five to six blades 1.5 to 3.5 cm wide in one plane, clasping one another at the foot, the middle ones longest.
  for (let f = 0; f < fans; f++) {
    const yaw = heading + f * 2.4 + 0.7 * dice(), r = 0.15 * Math.sqrt(f / fans), foot: V3 = [Math.cos(heading + f * 2.4) * r, 0, Math.sin(heading + f * 2.4) * r], n = 5 + Math.floor(dice() * 1.6), flat = toward(yaw + Math.PI / 2, 0), small = 1 - 0.22 * (f / fans) * dice();
    for (let i = 0; i < n; i++) {
      const rnd = fork(dice), c = (i / (n - 1)) * 2 - 1, long = (0.98 - 0.36 * Math.abs(c) ** 1.4) * (0.84 + 0.18 * rnd()) * small, wide = 0.027 + 0.009 * rnd(), limp = rnd();
      pen.tone = rnd(); pen.phase = pen.tone * 40; pen.sway = 0.02;
      const at = add(foot, toward(yaw, 0), c * 0.02), dir = add(add(UP, toward(yaw, 0), c * 0.34), flat, (rnd() - 0.5) * 0.14);
      if (tier === 2 && (i + f) % 5) continue;
      const cell = limp > 0.93 ? "bladeIrisD" : blades[Math.floor(rnd() * 3)];
      pen.leaf(at, dir, flat, { long, wide: tier === 2 ? wide * 2.6 : wide, cell, seg: tier === 0 ? 7 : tier === 1 ? 3 : 1, cols: tier === 0 ? 2 : 1, sag: tier === 2 ? 0 : limp > 0.76 ? 1.5 : 0.16 + 0.3 * limp, curl: tier === 2 ? 0 : (rnd() - 0.4) * 0.35, fold: 0.18, twist: tier === 2 ? 0 : (rnd() - 0.5) * 0.9 });
    }
  }
  // (Of the four plants of a kind the first has leaves alone, two bear one stem and one bears two.)
  const stems = luck > 0.5 ? 0 : second < 0.5 ? 2 : 1;
  for (let s = 0; s < stems; s++) {
    const rnd = fork(dice), yaw = heading + s * 2.6 + 1, path = course([Math.cos(yaw) * 0.04, 0, Math.sin(yaw) * 0.04], toward(yaw, 1.44), 0.9 + 0.1 * rnd(), 6, 0.1, rnd, 0.05);
    pen.shade = HERB_SHADE.stem; pen.tone = 0.5; pen.sway = 0;
    if (tier === 0) pen.tube(path, (t) => 0.0052 - 0.002 * t, "bladeIrisB", 7); else pen.band(tier === 2 ? [path[0], path[6]] : thinned(path, 3), () => 0.0042, "bladeIrisB");
    // At its top a flower and a bud; lower down, each out of a long green bract, one or two branches of 7 to 12 cm that end the same way.
    const heads: { at: V3; way: V3; long: number; out: number; bud: boolean }[] = [], many = 1 + Math.floor(rnd() * 2.2);
    for (let k = 0; k <= many; k++) {
      const e = along(path, k ? 0.9 - 0.15 * k : 1), out = yaw + 1.2 + k * 2.7 + 0.5 * rnd(), way = k ? unit(add(e.way, toward(out, 0.1), 0.62)) : e.way, long = k ? 0.075 + 0.045 * rnd() : 0.024;
      const leafy = rnd();
      if (k && tier < 2) {
        const branch = [e.at, add(add(e.at, way, long * 0.5), UP, 0.004), add(add(e.at, way, long), UP, 0.014)];
        pen.shade = HERB_SHADE.stem; pen.tone = 0.5; pen.sway = 0;
        if (tier) pen.band([branch[0], branch[2]], () => 0.0032, "bladeIrisB"); else pen.tube(branch, () => 0.003, "bladeIrisB", 5);
        pen.shade = HERB_SHADE.leaf; pen.tone = leafy; pen.sway = 0.004;
        pen.leaf(add(e.at, toward(out, 0), 0.002), unit(add(e.way, toward(out, 0), 0.3)), toward(out + Math.PI, 0), { long: 0.17 - 0.035 * k, wide: 0.017, cell: "bladeIrisC", seg: tier ? 2 : 5, cols: tier ? 1 : 2, sag: 0.35, curl: -0.1, fold: 0.7, v0: 0.3 });
      }
      const tip = k ? add(add(e.at, way, long), UP, 0.014) : e.at, bud = k === 2 || rnd() < 0.25 * k;
      heads.push({ at: tip, way: k ? unit(add(way, UP, 0.6)) : way, long: 0.03, out, bud });
      if (k < 2) heads.push({ at: tip, way: unit(add(add(way, UP, 0.7), toward(out + 2.6, 0), 0.35)), long: 0.036, out: out + 2.6, bud: true });
    }
    for (const h of heads) {
      const open = rnd(), stalk = add(h.at, h.way, h.long), up = unit(add(add(h.way, UP, 0.7), toward(h.out, 0), 0.16));
      pen.tone = open * 0.6; pen.phase = open * 30; pen.sway = 0.004;
      const own = fork(rnd), tone = pen.tone;
      if (tier === 2 && h.bud) continue;
      if (tier < 2) {
        // (Two rolled green sheaths, 5 to 7 cm long, stand round each flower's foot: one swollen over the seed vessel, one beside it, both to a point.)
        const long = h.long + 0.026;
        pen.shade = HERB_SHADE.leaf;
        body(pen, add(h.at, h.way, -0.004), h.way, long, tier ? [[0, 0.0036], [0.4, 0.0074], [1, 0.0008]] : [[0, 0.0032], [0.14, 0.0056], [0.42, 0.0076], [0.72, 0.0062], [1, 0.0008]], "bladeIrisC", tier ? 4 : 8, (t, c) => [0.5 + 0.34 * c, 0.3 + 0.5 * t]);
        if (!tier) strap(pen, add(h.at, toward(h.out, 0), -0.0035), add(h.way, toward(h.out, 0), -0.14), toward(h.out, 0), { long: long + 0.012, wide: 0.0125, cell: "bladeIrisC", seg: 5, fold: 0.75, tip: 0.35, sag: 0.1 });
      }
      pen.shade = HERB_SHADE.flower; pen.tone = tone;
      if (h.bud) {
        // (A bud: the falls still rolled round one another to a point, 4 cm of them out of the sheath.)
        const l = 0.03 + 0.018 * own();
        body(pen, add(stalk, h.way, 0.004), h.way, l, [[0, 0.0032], [0.3, 0.0062], [0.65, 0.0046], [1, 0.0006]], "irisFall", tier ? 4 : 7, (t, c) => [0.5 + 0.3 * c, 0.66 + 0.26 * t]);
        continue;
      }
      if (tier > 0) { pen.card(stalk, 0.115, 0.11, "irisFlower", -0.03); continue; }
      const at = add(stalk, up, 0.012), out = own() * TAU;
      // Three falls, 6 to 7.5 cm, that arch out and hang with their round blade, its throat deep yellow under brown-violet veins; over the foot of each an arm of the style,
      // 4 cm, arched like it, with two fringed lobes that stand up at its end; between them three small petals upright.
      for (let q = 0; q < 3; q++) {
        const y = out + (q / 3) * TAU, y2 = y + Math.PI / 3, own1 = own(), own2 = own();
        pen.leaf(at, unit(add(toward(y, 0.5), up, 0.25)), up, { long: 0.078 + 0.006 * own1, wide: 0.056, cell: "irisFall", seg: 10, cols: 4, curl: 2.9 + 0.5 * own2, fold: -0.34, wave: 0.045, twist: 0.24 * (own1 - 0.5) });
        pen.leaf(add(at, up, 0.0035), unit(add(toward(y + 0.1 * (own1 - 0.5), 0.8), up, 0.55)), up, { long: 0.047, wide: 0.0225, cell: "irisArm", seg: 6, cols: 2, curl: 1.15, sag: -0.2, fold: -0.45 });
        pen.leaf(at, unit(add(toward(y2, 1.0 + 0.2 * own2), up, 0.8)), toward(y2, 0), { long: 0.031, wide: 0.0115, cell: "irisUpright", seg: 3, cols: 2, curl: -0.45, fold: 0.35 });
      }
    }
  }
};

/** Bulrush: tall strap leaves, twisted a little, some broken over, round a stem or two with the brown head. */
const reed: Grower = (pen, dice, tier) => {
  const heading = dice() * TAU, n = 15 + Math.floor(dice() * 5), cells = ["bladeReedA", "bladeReedB", "bladeReedD"] as const;
  pen.shade = HERB_SHADE.leaf;
  for (let i = 0; i < n; i++) {
    const rnd = fork(dice), yaw = heading + i * 2.4 + rnd() * 0.6, r = 0.02 + 0.13 * Math.sqrt(rnd()), long = 1.15 + 0.7 * rnd(), wide = 0.017 + 0.007 * rnd(), limp = rnd(), old = rnd();
    pen.tone = rnd(); pen.phase = pen.tone * 40; pen.sway = 0.05;
    const at: V3 = [Math.cos(yaw) * r, 0, Math.sin(yaw) * r], dir = toward(yaw, 1.5 - 0.1 * rnd()), up = toward(yaw + Math.PI + (rnd() - 0.5) * 1.6, 0.2);
    if (tier === 2 && i % 2) continue;
    pen.leaf(at, dir, up, { long, wide: tier === 2 ? wide * 1.8 : wide * (tier ? 1.25 : 1), cell: old > 0.93 ? "bladeReedC" : cells[Math.floor(rnd() * 3)], seg: tier === 0 ? 10 : tier === 1 ? 4 : 2, cols: tier === 0 ? 2 : 1, sag: limp > 0.82 ? 1.4 : 0.1 + 0.35 * limp, curl: 0.1, fold: 0.2, twist: tier === 2 ? 0 : 1.2 + rnd() });
  }
  const stems = dice() < 0.7 ? 1 + (dice() < 0.45 ? 1 : 0) : 0;
  for (let s = 0; s < stems; s++) {
    const rnd = fork(dice), yaw = heading + 1.7 + s * 2.8, path = course([Math.cos(yaw) * 0.05, 0, Math.sin(yaw) * 0.05], toward(yaw, 1.5), 1.45 + 0.25 * rnd(), 6, 0.05, rnd, 0.03), e = along(path, 1), long = 0.15 + 0.05 * rnd(), top = path[6];
    pen.shade = HERB_SHADE.stem; pen.tone = 0.55; pen.sway = 0;
    if (tier === 0) pen.tube(path, (t) => 0.0055 - 0.002 * t, "bladeReedB", 6); else pen.band(tier === 2 ? [path[0], top] : thinned(path, 3), () => 0.0045, "bladeReedB");
    pen.shade = HERB_SHADE.fruit; pen.tone = rnd();
    const tip = add(top, e.way, long), high = add(tip, e.way, 0.1 + 0.04 * rnd()), brown = (t: number) => REED_HEAD[0] + (REED_HEAD[1] - REED_HEAD[0]) * t;
    if (tier === 0) pen.turnedBody(top, e.way, long, [[0, 0.004], [0.02, 0.0098], [0.1, 0.0122], [0.5, 0.0128], [0.9, 0.0122], [0.98, 0.0098], [1, 0.003]], "reedHead", 9, brown);
    else pen.band([top, tip], () => 0.0125, "reedHead", 0, brown(0), brown(1));
    pen.band([tip, high], (t) => 0.0032 - 0.002 * t, "reedHead", 0, REED_HEAD[2], 0.97);
  }
};
/** Where on the bulrush's picture the brown head starts and ends, and the spike above it starts. */
const REED_HEAD = [0.235, 0.69, 0.72] as const;

/** Stinging nettle: a stand of straight stems, crosswise pairs of toothed hanging leaves, green tassels where the upper ones join. */
const nettle: Grower = (pen, dice, tier) => {
  const n = 4 + Math.floor(dice() * 2), turn = dice() * TAU;
  for (let s = 0; s < n; s++) {
    const rnd = fork(dice), yaw = turn + s * 2.4, r = s ? 0.05 + 0.13 * Math.sqrt(rnd()) : 0.02, tall = (s ? 0.62 + 0.3 * rnd() : 0.92) * 1.0, foot: V3 = [Math.cos(yaw) * r, 0, Math.sin(yaw) * r];
    const path = course(foot, toward(yaw, 1.4 + 0.1 * rnd()), tall, 8, 0.12, rnd, 0.045), nodes = 11, tone = rnd();
    if (tier === 2) {
      pen.shade = HERB_SHADE.leaf; pen.tone = 0.78 + 0.22 * tone; pen.phase = tone * 30; pen.sway = 0.015;
      pen.card(foot, tall * 0.185, tall * 1.0, "nettleSide");
      continue;
    }
    pen.shade = HERB_SHADE.stem; pen.tone = tone; pen.sway = 0;
    if (tier === 0) pen.tube(path, (t) => 0.0034 - 0.0018 * t, "stemNettle", 5); else pen.band(thinned(path, 4), (t) => 0.0034 - 0.0018 * t, "stemNettle");
    let q = rnd() * TAU;
    for (let k = 0; k < nodes; k++) {
      const t = 0.16 + 0.82 * (k / (nodes - 1)) ** 0.92, e = along(path, t), size = Math.sin(Math.min(1, 0.32 + t * 0.86) * Math.PI * 0.93) ** 0.8;
      q += Math.PI / 2 + (rnd() - 0.5) * 0.3;
      for (let j = 0; j < 2; j++) {
        const y = q + j * Math.PI + (rnd() - 0.5) * 0.25, long = (0.034 + 0.106 * size) * (0.85 + 0.3 * rnd()), young = t > 0.9;
        const out = unit(add(toward(y, 0.15), e.way, young ? 1.1 : 0.45)), joint = add(e.at, out, 0.012 + 0.018 * size);
        pen.tone = rnd(); pen.phase = pen.tone * 40; pen.sway = 0.008;
        if (tier === 0) { pen.shade = HERB_SHADE.stem; pen.band([e.at, joint], () => 0.0011, "stemNettle"); }
        pen.shade = HERB_SHADE.leaf;
        pen.leaf(joint, out, UP, { long, wide: long * 0.66, cell: rnd() < 0.5 ? "leafNettleA" : "leafNettleB", seg: tier ? 2 : 4, cols: 2, sag: young ? 0.3 : 1.0 + 0.6 * rnd(), fold: 0.3, wave: tier ? 0 : 0.03, v0: 0.06 });
        if (k === nodes - 1) for (const a of [0.8, 2.4]) { pen.tone = rnd(); pen.leaf(e.at, unit(add(toward(y + a, 0.5), e.way, 0.9)), UP, { long: long * 0.8, wide: long * 0.42, cell: "leafNettleA", seg: tier ? 1 : 2, cols: 2, sag: 0.4, fold: 0.3 }); }
        if (t > 0.42 && t < 0.92 && (j === 0 || rnd() < 0.6)) {
          pen.shade = HERB_SHADE.fruit;
          const drop = 0.038 + 0.034 * rnd() * size;
          pen.leaf(add(e.at, UP, 0.004), add(toward(y + 0.5, -0.5), [0, -1, 0], 0.8), toward(y + 0.5, 0.5), { long: drop, wide: drop * 0.3, cell: "nettleTassel", seg: 1, cols: 1, v0: 1, v1: 0 });
        }
      }
    }
  }
};

/** Where a foxglove's bell lies on its picture: [share of its length, height on the picture, its middle there, half its width]. */
const BELL = [[0, 0.99, 0.385, 0.05], [0.08, 0.93, 0.39, 0.1], [0.26, 0.78, 0.4, 0.19], [0.55, 0.52, 0.37, 0.27], [0.84, 0.25, 0.375, 0.31], [1, 0.12, 0.42, 0.32]] as const;
/** One foxglove bell from its neck at `at` down along `way`: 4 to 5 cm long and 2 cm across, narrow where the green cup holds it, then full and round, a lip with a longer lower lobe, and a spotted throat. A shut one, still pale, comes to a round end. */
const foxgloveBell = (pen: Pen, at: V3, way: V3, long: number, r: number, open: boolean, plain: boolean, sides: number) => {
  const down = squared(way, [0, -1, 0]), side = cross(way, down);
  const ring: readonly (readonly [number, number])[] = open ? (plain ? [[0, 0.2], [0.42, 0.88], [1, 1.02]] : [[0, 0.18], [0.2, 0.6], [0.58, 0.96], [1, 1.04]]) : plain ? [[0, 0.2], [0.6, 0.88], [1, 0.08]] : [[0, 0.18], [0.38, 0.74], [0.78, 0.84], [1, 0.05]];
  const place = (t: number, f: number, c: number, d: number, on = 0): V3 => add(add(add(at, way, t * long + on), down, long * 0.1 * t * t + c * r * f * (1 + 0.2 * Math.max(0, c) * Math.sin(Math.PI * t))), side, d * r * f);
  const skin = (t: number, c: number): [number, number] => { let i = 1; while (i < BELL.length - 1 && BELL[i][0] < t) i++; const p = BELL[i - 1], q = BELL[i], k = (t - p[0]) / (q[0] - p[0]), m = (n: 1 | 2 | 3) => p[n] + (q[n] - p[n]) * k; return [m(2) - m(3) * 0.92 * c, m(1)]; };
  let was: number[] = [];
  ring.forEach(([t, f], j) => {
    const before = ring[Math.max(0, j - 1)], after = ring[Math.min(ring.length - 1, j + 1)], slope = ((after[1] - before[1]) * r) / ((after[0] - before[0]) * long), row: number[] = [];
    for (let q = 0; q <= sides; q++) {
      const a = (q / sides) * TAU, c = Math.cos(a), d = Math.sin(a);
      row.push(pen.point(place(t, f, c, d), unit(add(add(add([0, 0, 0], down, c), side, d), way, -slope)), "foxgloveBell", ...skin(open ? t : t * 0.8, c)));
    }
    if (j) for (let q = 0; q < sides; q++) pen.face(was[q], was[q + 1], row[q], was[q + 1], row[q + 1], row[q]);
    was = row;
  });
  if (!open) return;
  const deep = pen.point(place(0.5, 0, 0, 0), way, "foxgloveMouth", 0.5, 0.6), throat: number[] = [], lip: number[] = [];
  for (let q = 0; q <= sides; q++) {
    const a = (q / sides) * TAU, c = Math.cos(a), d = Math.sin(a), low = Math.max(0, c) ** 2, out = add(add([0, 0, 0], down, c), side, d), wide = Math.min(1.12, 1 / Math.max(Math.abs(c), Math.abs(d)));
    if (!plain) throat.push(pen.point(place(1, 1, c, d), unit(add(way, out, -0.5)), "foxgloveMouth", 0.5 + 0.3 * d, 0.5 - 0.3 * c));
    lip.push(pen.point(place(1, (1.52 + 0.3 * low) * wide, c, d, long * (0.17 * low - 0.015)), unit(add(way, out, 0.5)), "foxgloveMouth", 0.5 + 0.49 * d * wide, 0.5 - 0.49 * c * wide));
  }
  for (let q = 0; q < sides; q++) {
    if (plain) { pen.face(deep, lip[q], lip[q + 1]); continue; }
    pen.face(deep, throat[q], throat[q + 1]);
    pen.face(throat[q], lip[q], throat[q + 1], throat[q + 1], lip[q], lip[q + 1]);
  }
};

/** Foxglove: a rosette of soft leaves and a leaning spire. Its bells hang on short stalks to the light side, one over the next like tiles: big and open below, smaller and still shut higher up, then green buds to a tip that nods. */
const spire: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU, low = 8 + Math.floor(dice() * 3), n = dice() < 0.42 ? 2 : 1;
  for (let i = 0; i < low; i++) {
    const rnd = fork(dice), yaw = turn + i * 2.4 + rnd() * 0.3, long = 0.17 + 0.1 * rnd();
    if (tier === 2 && i % 3) continue;
    pen.shade = HERB_SHADE.leaf; pen.tone = rnd(); pen.phase = pen.tone * 40; pen.sway = 0.006;
    pen.leaf([Math.cos(yaw) * 0.015, 0.01, Math.sin(yaw) * 0.015], toward(yaw, 0.5 + 0.5 * rnd()), UP, { long, wide: long * 0.42, cell: "leafFoxglove", seg: tier === 0 ? 5 : tier === 1 ? 2 : 1, cols: tier === 0 ? 4 : tier === 1 ? 2 : 1, sag: 1.2, fold: 0.24, wave: tier ? 0 : 0.05 });
  }
  for (let s = 0; s < n; s++) {
    const rnd = fork(dice), face = turn + 0.8 + (s ? 0.7 : 0), tall = s ? 0.66 + 0.14 * rnd() : 0.96, from: V3 = s ? [Math.cos(face + 2) * 0.05, 0, Math.sin(face + 2) * 0.05] : [0, 0, 0];
    const path = course(from, toward(face + Math.PI * 0.9 + rnd(), 1.36 + 0.12 * rnd()), tall, 10, 0.16, rnd, 0.045), start = 0.36 + 0.06 * rnd();
    // (The tip nods the way the bells hang.)
    for (const [i, out, drop] of [[8, 0.006, 0], [9, 0.024, 0.002], [10, 0.064, 0.016]] as const) path[i] = add(add(path[i], toward(face, 0), out), UP, -drop);
    pen.shade = HERB_SHADE.stem; pen.tone = 0.45; pen.sway = 0;
    if (tier === 0) pen.tube(path, (t) => 0.0062 - 0.0046 * t, "stemFoxglove", 7); else pen.band(tier === 2 ? [path[0], path[5]] : thinned(path, 2), (t) => 0.006 - 0.004 * t, "stemFoxglove");
    // (Leaves all the way up to the flowers, each shorter than the one under it: the last are bracts.)
    for (let i = 0; i < 9; i++) {
      const t = 0.05 + ((start - 0.05) * i) / 9, e = along(path, t), y = face + i * 2.4 + rnd() * 0.4, long = 0.175 - 0.0155 * i;
      pen.shade = HERB_SHADE.leaf; pen.tone = rnd(); pen.phase = pen.tone * 40; pen.sway = 0.005;
      if (tier === 2) {
        if (i % 3 === 0) pen.leaf(e.at, toward(y, 0.75), UP, { long: long * 1.1, wide: long * 0.42, cell: "leafFoxglove", seg: 1, cols: 1, sag: 1.3, fold: 0.3 });
        continue;
      }
      pen.leaf(e.at, toward(y, 0.75), UP, { long, wide: long * 0.38, cell: "leafFoxglove", seg: tier ? 2 : 4, cols: 2, sag: 1.3, fold: 0.3 });
    }
    if (tier === 2) {
      const a = along(path, start - 0.03).at, b = path[10];
      pen.shade = HERB_SHADE.flower; pen.sway = 0.004;
      pen.card([(a[0] + b[0]) / 2, 0, (a[2] + b[2]) / 2], (b[1] - a[1]) * 0.095, b[1] - a[1] + 0.015, "foxgloveSpire", a[1]);
      continue;
    }
    // (A shorter stem has fewer, not smaller, ones.)
    const bells = Math.round((1 - start) * tall * 70);
    for (let k = 0; k < bells; k++) {
      const f = k / (bells - 1), t = start + (1 - start) * (1 - (1 - f) ** 1.6), e = along(path, t), open = f < 0.5, bud = f > 0.63;
      // Set all round the stem, turned to the light side; only the buds at the tip still stand out every way.
      const swing = (((k * 0.381966) % 1) * 2 - 1) * (1.05 + 6 * Math.max(0, f - 0.64)) + (rnd() - 0.5) * 0.3, y = face + swing, size = open ? 1 - 0.44 * f : 0.74 - 0.58 * ((f - 0.5) / 0.5) ** 0.9;
      const out = toward(y, open ? -0.98 + 0.55 * f + 0.26 * rnd() : -0.5 + 2.3 * (f - 0.5)), at = add(e.at, toward(y, open ? 0.12 : 0.3), 0.012 * size);
      pen.tone = rnd(); pen.phase = pen.tone * 40; pen.sway = 0.0022 * size;
      if (tier && bud && k % 2) continue;
      if (tier === 0) {
        pen.shade = HERB_SHADE.stem;
        pen.band([e.at, add(at, out, 0.001)], () => 0.0012, "stemFoxglove");
        // (Under each stalk stands a narrow bract, 3 cm by the first flower, 8 mm among the buds.)
        pen.shade = HERB_SHADE.leaf;
        pen.leaf(add(e.at, toward(y, 0), 0.002), toward(y, bud ? 0.8 : 0.15 - 0.5 * f), UP, { long: 0.032 - 0.024 * f, wide: 0.0095 - 0.006 * f, cell: "leafFoxglove", seg: bud ? 1 : 2, cols: 1, sag: 0.8 });
        // (The green cup: five broad pointed lobes from the stalk's end, one over the next, close round the bell's neck.)
        pen.shade = HERB_SHADE.leaf;
        if (!bud) for (let q = 0; q < 5; q++) { const off = turned(squared(out, UP), out, q * 1.257 + 0.3); pen.leaf(add(at, out, -0.0008), unit(add(out, off, 0.52 + 0.1 * Math.sin(k * 3 + q * 2))), off, { long: 0.0085 + 0.0075 * size, wide: 0.0055 + 0.0045 * size, cell: "foxgloveSepal", seg: 1, cols: 1 }); }
      } else if (!bud) { pen.shade = HERB_SHADE.leaf; pen.band([e.at, add(at, out, 0.009 * size)], () => 0.0036 * size, "stemFoxglove"); }
      if (bud) { pen.shade = HERB_SHADE.leaf; pen.turnedBody(at, out, 0.007 + 0.02 * size, [[0, 0.0022 + 0.004 * size], [0.5, 0.0024 + 0.0055 * size], [1, 0.0003]], "stemFoxglove", tier ? 3 : 6, (t2) => 0.3 + 0.1 * t2, UP); continue; }
      pen.shade = HERB_SHADE.flower;
      foxgloveBell(pen, at, out, (open ? 0.047 : 0.041) * size, 0.0102 * size, open, tier > 0, tier ? (open ? 5 : 4) : s || !open ? 6 : 8);
    }
  }
};

/** Bramble: long canes that rise, arch over and come down to root again, side shoots along them, leaves of three to five leaflets, flowers and berries where the shoots end. */
const bramble: Grower = (pen, dice, tier) => {
  pen.supple = false;
  const n = 7 + Math.floor(dice() * 2), turn = dice() * TAU, leaflets = ["leafletBrambleA", "leafletBrambleB", "leafletBrambleC"] as const;
  for (let c = 0; c < n; c++) {
    const stream = fork(dice), rnd = stream, yaw = turn + (c / n) * TAU + (rnd() - 0.5) * 0.7, r = 0.3 * Math.sqrt(rnd()), long = 1.0 + 0.75 * rnd(), green = rnd() < 0.45;
    const path = course([Math.cos(yaw + 2) * r, 0, Math.sin(yaw + 2) * r], toward(yaw, 0.7 + 0.5 * rnd()), long, 10, -2.0 - 0.6 * rnd(), rnd, 0.12), cane = green ? "stemNettle" as const : "stemCane" as const;
    for (const p of path) if (p[1] < 0.03) p[1] = 0.03 + 0.02 * rnd();
    pen.shade = HERB_SHADE.stem; pen.tone = rnd(); pen.sway = 0;
    const thick = (t: number) => 0.0042 - 0.0026 * t;
    if (tier === 0) pen.tube(path, thick, cane, 4); else pen.band(tier === 1 ? thinned(path, 2) : [path[0], path[5], path[10]], thick, cane);
    if (tier === 0) for (let k = 0; k < 22; k++) {
      const e = chord(path, 0.03 + 0.04 * k), side = turned(squared(e.way, UP), e.way, k * 2.4), root = add(e.at, side, 0.0032), w = squared(side, e.way);
      const a = pen.point(add(root, w, 0.0022), w, "stemCane", 0.5, 0.2), b = pen.point(add(root, w, -0.0022), w, "stemCane", 0.6, 0.2), t = pen.point(add(add(root, side, 0.0055), w, -0.003), w, "stemCane", 0.55, 0.3);
      pen.face(a, b, t);
    }
    /** One leaf of three to five leaflets from `at`, held toward `y`. One that is left out throws its dice all the same, or the shoot at its foot would stand another way. */
    const leaf = (at: V3, way: V3, y: number, size: number, rnd: () => number, far: boolean, plain = tier > 0, drawn = true) => {
      const five = rnd() < 0.3 && !plain, tone = rnd(), stalk = unit(add(toward(y, 0.5 + 0.5 * rnd()), way, 0.35)), joint = add(at, stalk, 0.05 * size);
      const flat = squared(stalk, add(UP, toward(rnd() * TAU, 0), 0.4)), cell = leaflets[tone > 0.86 ? 2 : Math.floor(rnd() * 2)];
      if (!drawn) return;
      pen.tone = tone; pen.phase = tone * 40; pen.sway = 0.01;
      if (far) { pen.shade = HERB_SHADE.leaf; pen.leaf(at, unit(add(stalk, UP, -0.25)), UP, { long: 0.34 * size, wide: 0.34 * size, cell: "brambleSpray", seg: tier ? 1 : 2, cols: 1, sag: tier ? 0 : 0.5 }); return; }
      if (tier === 0) { pen.shade = HERB_SHADE.stem; pen.band([at, joint], () => 0.0011, cane); }
      pen.shade = HERB_SHADE.leaf;
      for (const [a, s] of five ? [[0, 1], [1.05, 0.92], [-1.05, 0.92], [2.0, 0.66], [-2.0, 0.66]] : [[0, 1], [1.3, 0.88], [-1.3, 0.88]]) {
        const dir = turned(stalk, flat, a), l = 0.083 * size * s;
        pen.leaf(add(joint, dir, a ? 0.004 : 0.014 * size), dir, flat, { long: l, wide: l * 0.72, cell, seg: plain ? 1 : 2, cols: tier ? 1 : 2, sag: 0.55, fold: 0.24, wave: tier ? 0 : 0.04 });
      }
    };
    const count = Math.floor(long / 0.09);
    for (let k = 0; k < count; k++) {
      const rnd = fork(stream), t = 0.06 + 0.93 * (k / (count - 1)), e = chord(path, t), y = yaw + (k % 2 ? 1.15 : -1.15) + (rnd() - 0.5) * 0.9, size = (0.8 + 0.4 * rnd()) * (t > 0.9 ? 0.6 : 1);
      leaf(e.at, e.way, y, size, rnd, tier === 2, tier > 0, tier < 2 || k % 5 === 2);
      // (Every third joint puts out a side shoot: three more leaves, and at its end the flowers or the fruit.)
      if (k % 2) leaf(e.at, e.way, y + 2.6, 0.78 * size, fork(rnd), true, true, tier === 0);
      if (k % 3 !== 1 || t < 0.1) continue;
      const shoot = course(e.at, add(toward(y + 0.4, 0.75), e.way, 0.4), 0.14 + 0.16 * rnd(), 3, -0.2, rnd, 0.1), end = shoot[3], kind = rnd();
      if (tier < 2) { pen.shade = HERB_SHADE.stem; pen.tone = 0.5; pen.sway = 0; pen.band(tier ? [shoot[0], end] : shoot, () => 0.0016, cane); }
      for (let q = 0; q < 3; q++) { const f = chord(shoot, 0.4 + 0.3 * q), rnd2 = fork(rnd); if (tier === 0 || (tier === 1 && q !== 1)) leaf(f.at, f.way, y + (q % 2 ? 1.2 : -1.2), size * (0.92 - 0.12 * q), rnd2, false, true); }
      for (let q = 0; q < 3; q++) {
        const at = add(end, toward(y + q * 2.1, 0.8), 0.03 + 0.02 * rnd());
        pen.tone = rnd(); pen.sway = 0.006;
        if (tier === 2) continue;
        if (tier === 0) { pen.shade = HERB_SHADE.stem; pen.band([end, at], () => 0.0009, cane); }
        if (kind < 0.52) { pen.shade = HERB_SHADE.flower; pen.dome(at, unit(add(UP, toward(y + q * 2.1, 0), 0.5)), 0.0155, -0.004, "brambleFlower", q, tier ? 1 : 2); }
        else if (q === 0) { pen.shade = HERB_SHADE.fruit; pen.card(at, 0.05, 0.05, "brambleBerries", -0.04); }
      }
    }
  }
};

/** Water-lily: round slit pads lying on the water, a white flower or two among them. y = 0 is the water. */
const lily: Grower = (pen, rnd, tier) => {
  const pads: { x: number; z: number; r: number }[] = [], want = 9 + Math.floor(rnd() * 5);
  for (let tries = 0; tries < 160 && pads.length < want; tries++) {
    const a = rnd() * TAU, d = Math.sqrt(rnd()) * 0.62, r = 0.075 + 0.055 * rnd(), x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (pads.some((p) => Math.hypot(p.x - x, p.z - z) < (p.r + r) * 0.86)) continue;
    pads.push({ x, z, r });
  }
  pads.forEach((p, i) => {
    pen.shade = HERB_SHADE.water; pen.tone = rnd(); pen.phase = pen.tone * 30; pen.sway = 0;
    const lift = 0.004 + 0.0014 * i, spin = rnd() * TAU, grid = tier === 0 ? 5 : tier === 1 ? 2 : 1, curl = rnd() < 0.3 ? 0.014 : 0.004;
    const c = Math.cos(spin), s = Math.sin(spin), rows: number[][] = [];
    for (let j = 0; j <= grid; j++) {
      const row: number[] = [];
      for (let q = 0; q <= grid; q++) {
        const x = (q / grid) * 2 - 1, y = (j / grid) * 2 - 1, d = Math.hypot(x, y), rim = tier === 0 ? curl * Math.max(0, d - 0.72) * (1 + Math.sin(Math.atan2(y, x) * 3 + spin)) : 0;
        row.push(pen.point([p.x + (x * c - y * s) * p.r, lift + rim, p.z + (x * s + y * c) * p.r], unit([-(x * c - y * s) * 0.05, 1, -(x * s + y * c) * 0.05]), "lilyPad", q / grid, 1 - j / grid));
      }
      if (j) for (let q = 0; q < grid; q++) pen.face(rows[j - 1][q], row[q], rows[j - 1][q + 1], rows[j - 1][q + 1], row[q], row[q + 1]);
      rows.push(row);
    }
  });
  const flowers = rnd() < 0.7 ? 1 + (rnd() < 0.4 ? 1 : 0) : 0;
  for (let f = 0; f < flowers; f++) {
    const a = rnd() * TAU, d = 0.12 + 0.36 * rnd(), at: V3 = [Math.cos(a) * d, 0.012, Math.sin(a) * d], tilt = unit([Math.cos(a) * 0.15, 1, Math.sin(a) * 0.15]);
    pen.tone = rnd() * 0.7; pen.phase = 0; pen.sway = 0; pen.shade = HERB_SHADE.flower;
    const rings = [[[8, 0.12, 0.062, 0.024], [8, 0.5, 0.057, 0.022], [7, 0.88, 0.048, 0.019], [5, 1.2, 0.036, 0.014]], [[7, 0.25, 0.062, 0.032], [6, 0.8, 0.054, 0.03]], [[5, 0.62, 0.064, 0.048]]][tier];
    for (const [count, up, long, wide] of rings) for (let q = 0; q < count; q++) {
      const y = a + (q / count) * TAU + up * 1.7;
      pen.leaf(add(at, toward(y, 0), 0.006), toward(y, up), add(UP, toward(y, 0), -0.6), { long, wide, cell: "lilyPetal", seg: tier ? 1 : 3, cols: tier ? 1 : 2, curl: -0.55, fold: 0.42 });
    }
    if (tier === 2) continue;
    pen.shade = HERB_SHADE.heart;
    pen.dome(add(at, UP, 0.024), tilt, 0.019, 0.012, "lilyHeart", 0, tier ? 1 : 2);
  }
};

/** Low leaves that close the floor. Each kind: how its leaves stand, and what flowers it has. */
const carpet = (kind: "ivy" | "mercury" | "clover"): Grower => (pen, dice, tier) => {
  const turn = dice() * TAU;
  if (kind === "ivy") {
    // Ivy that creeps: runners that lie on the ground and root in it, forked, and on both sides of each leaves of 3 to 8 cm whose stalks, 1 to 5 cm long, lift them just over
    // one another and lay every blade flat to the light: low, and closed.
    for (let c = 0; c < 11; c++) {
      const stream = fork(dice), rnd = stream, yaw = turn + (c / 11) * TAU + rnd() * 0.5, from = c % 3 ? 0.16 * rnd() : 0.03, foot: V3 = [Math.cos(yaw + 0.8) * from, 0, Math.sin(yaw + 0.8) * from], path = course(foot, toward(yaw, 0), 0.34 + 0.18 * rnd(), 6, 0, rnd, 0.32);
      // (Its end dips into the litter, as its beginning comes out of it.)
      path.forEach((p, i) => { p[1] = i === 0 || i === 6 ? -0.006 : 0.004 + 0.004 * Math.sin(i * 2 + c); });
      if (tier < 2) { pen.shade = HERB_SHADE.stem; pen.tone = 0.5; pen.sway = 0; pen.band(tier ? thinned(path, 2) : path, (t) => 0.0019 - 0.0008 * t, "stemIvy"); }
      for (let k = 0; k < 14; k++) {
        const rnd = fork(stream), t = 0.03 + 0.071 * k, e = along(path, t), y = yaw + (k % 2 ? 1 : -1) * (0.7 + 0.6 * rnd()), tone = rnd(), size = (0.042 + 0.046 * rnd()) * (1 - 0.5 * t * t), high = (0.008 + 0.03 * rnd()) * (1 - 0.6 * t), off = 0.012 + 0.03 * rnd();
        const tip = add(add(e.at, toward(y, 0), off), UP, high), dir = toward(y + (rnd() - 0.5) * 0.8, 0.06 - 0.3 * rnd()), up = add(add(UP, toward(y, 0), 0.12), toward(rnd() * TAU, 0), 0.2);
        if (tier === 2 && k % 4) continue;
        pen.tone = tone; pen.phase = tone * 40; pen.sway = 0.0015;
        const big = tier === 2 ? size * 2 : size;
        if (tier === 0 || (tier === 1 && k % 2)) {
          // (It leaves the runner along the ground and rises only under the blade.)
          pen.shade = HERB_SHADE.stem;
          pen.band(tier ? [e.at, tip] : [e.at, add(add(e.at, toward(y, 0), off * 0.55), UP, high * 0.36), add(tip, unit(dir), 0.001)], (q) => 0.0009 - 0.0002 * q, "stemIvy", 0.0015);
        }
        pen.shade = HERB_SHADE.leaf; pen.gloss = tier === 2 ? 0 : 0.1;
        pen.leaf(tip, dir, up, { long: big, wide: big * 0.97, cell: tone < 0.5 ? "leafIvyA" : "leafIvyB", seg: [3, 1, 1][tier], cols: [4, 2, 1][tier], sag: 0.45, curl: tier ? 0 : 0.2, fold: 0.16, wave: tier ? 0 : 0.045, v0: 0.27, swayBase: 0.0015 });
        pen.gloss = 0;
      }
    }
  } else if (kind === "mercury") {
    const n = 10;
    for (let s = 0; s < n; s++) {
      const rnd = fork(dice), yaw = turn + s * 2.4, r = 0.24 * Math.sqrt((s + 0.4) / n), tall = 0.17 + 0.1 * rnd(), path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, 1.3), tall, 4, 0.1, rnd, 0.06);
      pen.shade = HERB_SHADE.stem; pen.tone = 0.5; pen.sway = 0;
      if (tier < 2) pen.band(tier ? [path[0], path[4]] : path, () => 0.0017, "stemNettle");
      let q = rnd() * TAU;
      for (let k = 0; k < 4; k++) {
        const e = along(path, 0.5 + 0.165 * k);
        q += Math.PI / 2;
        if (tier === 2 && k !== 2) continue;
        for (let j = 0; j < 2; j++) {
          const y = q + j * Math.PI + (rnd() - 0.5) * 0.3, long = (0.1 - 0.015 * Math.abs(k - 1.4)) * (0.85 + 0.3 * rnd()) * (tier === 2 ? 1.7 : 1);
          pen.shade = HERB_SHADE.leaf; pen.tone = rnd(); pen.phase = pen.tone * 40; pen.sway = 0.004;
          pen.leaf(e.at, add(toward(y, 0.35), UP, k === 3 ? 0.5 : 0), UP, { long, wide: long * 0.46, cell: rnd() < 0.5 ? "leafMercuryA" : "leafMercuryB", seg: tier === 0 ? 3 : 1, cols: tier === 2 ? 1 : 2, sag: 0.8, fold: 0.22 });
        }
      }
    }
  } else {
    // White clover: stems that creep and root, and from every joint of them leaves of three leaflets, 10 to 20 mm each, on stalks of 3 to 9 cm, laid out to the light in a closed
    // carpet, the youngest still folded up; over them on stalks of 8 to 14 cm round heads of some sixty florets, 2 cm across.
    const n = 232, runners = 8;
    for (let c = 0; c < runners; c++) {
      const rnd = fork(dice), yaw = turn + (c / runners) * TAU + rnd() * 0.4, line = course([Math.cos(yaw) * 0.02, 0, Math.sin(yaw) * 0.02], toward(yaw, 0), 0.25, 4, 0, rnd, 0.3).map((p, i): V3 => [p[0], i === 0 || i === 4 ? -0.004 : 0.0006 + 0.002 * (i % 2), p[2]]);
      if (tier === 0) { pen.shade = HERB_SHADE.stem; pen.tone = 0.4; pen.sway = 0; pen.band(line, () => 0.0012, "stemNettle"); }
    }
    for (let s = 0; s < n; s++) {
      const rnd = fork(dice), yaw = turn + s * 2.4, r = 0.27 * Math.sqrt((s + 0.4) / n), high = (0.018 + 0.044 * rnd()) * (1 - 0.35 * (r / 0.27) ** 3), foot: V3 = [Math.cos(yaw) * r, 0, Math.sin(yaw) * r], lean = toward(rnd() * TAU, 0), top = add(add(foot, UP, high), lean, 0.013), tone = rnd(), young = rnd() < 0.1;
      if (tier === 2 && s % 5) continue;
      if (tier === 0 || (tier === 1 && s % 3 === 0)) { pen.shade = HERB_SHADE.stem; pen.tone = 0.5; pen.sway = 0; pen.band(tier ? [foot, top] : s % 3 ? [foot, top] : [foot, add(add(foot, UP, high * 0.5), lean, 0.003), top], () => 0.0006, "stemNettle", 0.002); }
      if (tier === 1 && s % 3) continue;
      pen.shade = HERB_SHADE.leaf; pen.tone = tone; pen.phase = tone * 40; pen.sway = 0.0015;
      const face = unit(add(UP, toward(rnd() * TAU, 0), 0.42 * rnd())), spin = rnd() * TAU, size = 0.72 + 0.56 * rnd();
      if (tier === 2) { pen.dome(top, face, 0.038 * size, 0, "leafClover", spin, 1); continue; }
      for (let q = 0; q < 3; q++) {
        const rise = young ? 1.05 : 0.02 + 0.28 * rnd(), long = 0.0168 * size * (young ? 0.72 : 1);
        pen.leaf(top, about(face, spin + q * 2.0944 + (rnd() - 0.5) * 0.24, rise), face, { long, wide: long * 0.96, cell: "cloverLeaflet", seg: 1, cols: tier ? 1 : 2, sag: 0.25, curl: young ? -0.2 : 0.25, fold: young ? 0.9 : 0.2, swayBase: 0.002 });
      }
    }
    for (let f = 0; f < 5; f++) {
      const rnd = fork(dice), yaw = turn + f * 1.9 + rnd(), r = 0.05 + 0.18 * rnd(), foot: V3 = [Math.cos(yaw) * r, 0, Math.sin(yaw) * r], lean = toward(rnd() * TAU, 0), top = add(add(foot, UP, 0.09 + 0.05 * rnd()), lean, 0.012), size = 0.88 + 0.24 * rnd(), past = rnd(), way = unit(add(UP, lean, 0.18));
      pen.tone = rnd() * 0.75; pen.sway = 0.004; pen.phase = pen.tone * 20;
      const tone = pen.tone;
      pen.shade = HERB_SHADE.stem;
      if (tier < 2) pen.band([foot, add(mixed(foot, top, 0.36), lean, -0.0026), add(mixed(foot, top, 0.7), lean, -0.0022), top], () => 0.0009, "stemNettle", 0.004);
      pen.shade = HERB_SHADE.flower; pen.tone = tone;
      if (tier) { pen.card(top, 0.021 * size, 0.0245 * size, "cloverFlower", -0.0105 * size); continue; }
      const own = fork(rnd), ends = pen.sway, k0 = 0.001 * size;
      pen.sway = 0;
      // A round ball that wears the picture of one, dense with florets: over its top half those still short and shut, round it the open ones, and under it the first,
      // over by then, brown and hanging. Out of its skin, all over, single florets stand up and out: no smooth edge anywhere.
      body(pen, add(top, way, -3.4 * k0), way, 17.5 * k0, [[0, 1.2 * k0], [0.16, 6 * k0], [0.45, 9.2 * k0], [0.74, 7.6 * k0], [0.92, 4 * k0], [1, 0.6 * k0]], "cloverFlower", 8, outline([[0, 0.42, 0.1], [0.16, 0.5, 0.3], [0.45, 0.66, 0.4], [0.74, 0.82, 0.34], [0.92, 0.93, 0.2], [1, 0.965, 0.04]]));
      const many = 40, mid = add(top, way, 4.6 * k0);
      for (let k = 0; k < many; k++) {
        const t = (k + 0.5) / many, over = t > 0.95 - 0.2 * past, late = Math.max(0, 1 - 4 * t), out = about(way, k * 2.39996, over ? -0.75 - 0.4 * own() : Math.asin(1 - 1.5 * t) + 0.2 * (own() - 0.5)), from = add(mid, out, (over ? 3.4 : 5.2) * k0), long = (6.2 - 2 * late) * k0 * (0.88 + 0.24 * own());
        pen.leaf(from, unit(add(out, way, over ? 0 : 0.3)), add(way, out, over ? 0.6 : -0.5), { long, wide: long * (over ? 0.46 : 0.42 - 0.06 * late), cell: over ? "cloverFloretOld" : "cloverFloret", seg: 1, cols: 2, fold: 0.6, swayBase: ends });
      }
    }
  }
};

/** A hazel sapling: a few thin upright stems from the ground, side twigs, broad leaves. */
const hazel: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU, r0 = 0.0085;
  for (let s = 0; s < 7; s++) {
    const stream = fork(dice), rnd = stream, yaw = turn + s * 2.4, inner = (s % 3) / 2;
    const path = course([Math.cos(yaw) * 0.07, 0, Math.sin(yaw) * 0.07], toward(yaw, 1.08 + 0.34 * inner), 1.6 * (0.72 + 0.4 * rnd()), 10, -0.12, rnd, 0.1);
    pen.shade = HERB_SHADE.stem; pen.tone = rnd(); pen.sway = 0;
    if (tier === 0) pen.tube(path, (t) => r0 * (1 - 0.75 * t), "stemWood", 5); else if (tier === 1 || s % 2 === 0) pen.band(tier === 2 ? [path[0], path[5], path[10]] : thinned(path, 2), (t) => r0 * (1 - 0.75 * t), "stemWood");
    const twigs: V3[][] = [path.slice(6)];
    for (let k = 0; k < 9; k++) {
      const e = along(path, 0.16 + (0.78 * k) / 9), y = yaw + k * 2.4 + rnd() * 0.5;
      twigs.push(course(e.at, add(toward(y, 0.35), e.way, 0.4), 0.28 + 0.2 * rnd(), 4, 0.1, rnd, 0.12));
    }
    twigs.forEach((twig, w) => {
      const rnd = fork(stream), tip = twig[twig.length - 1], way = unit(add(tip, twig[0], -1));
      pen.shade = HERB_SHADE.stem; pen.tone = 0.5; pen.sway = 0;
      if (w && tier === 0) pen.band(twig, (t) => 0.0024 - 0.0014 * t, "stemWood");
      pen.shade = HERB_SHADE.leaf; pen.sway = 0.009;
      // (A twig in the middle distance is one picture of a leafy twig, laid flat as the twig holds its leaves; so are the lower ones close by.)
      const laid = w % 3 === 2;
      // (All its dice first, the same at every distance: those of its leaves, then those of its pictures.)
      const leaves = Array.from({ length: laid ? 0 : 7 }, () => [rnd(), rnd(), rnd(), rnd(), rnd()]), sprays = [0, 1].map(() => [rnd(), rnd()]);
      // (And no fuller than its own leaves, which two whole pictures would be.)
      const full = tier ? 0.7 : 1;
      if (tier === 2) { pen.tone = sprays[0][0]; pen.phase = pen.tone * 40; if ((w + s) % 2 === 0) pen.leaf(twig[0], add(way, UP, 0.1), add(UP, toward(pen.tone * TAU, 0), 0.5), { long: 0.41, wide: 0.39, cell: "hazelSpray", seg: 1, cols: 1 }); }
      else if (tier === 1 || laid) sprays.forEach(([t, r], k) => {
        pen.tone = t; pen.phase = t * 40;
        pen.leaf(along(twig, 0.1 + 0.4 * k).at, unit(add(way, toward(r * TAU, 0.1), 0.35 * k)), add(UP, toward(t * TAU, 0), 0.35), { long: full * 0.31, wide: full * 0.29, cell: "hazelSpray", seg: tier ? 1 : 2, cols: tier ? 1 : 2, sag: 0.4, fold: 0.15 });
      }); else leaves.forEach((r, k) => {
        const e = along(twig, 0.16 + (0.84 * k) / (leaves.length - 1)), y = Math.atan2(e.way[2], e.way[0]) + (k === leaves.length - 1 ? 0 : k % 2 ? 0.95 : -0.95) + (r[0] - 0.5) * 0.4, size = 0.8 + 0.4 * r[1], tone = r[2], roll = r[3] * TAU, rise = 0.15 + 0.3 * r[4];
        pen.tone = tone; pen.phase = tone * 40;
        const l = 0.108 * size, out = toward(y, rise);
        pen.leaf(add(e.at, out, 0.008), out, add(UP, toward(roll, 0), 0.25), { long: l, wide: l * 0.84, cell: tone < 0.5 ? "leafHazelA" : "leafHazelB", seg: 2, cols: 2, sag: 0.75, fold: 0.22 });
      });
    });
  }
};

/** Meadow herbs: a tuft of leaves at the foot, thin stems, and each kind's own flower or seed head on top. */
const tall = (kind: "campion" | "thistle" | "dock"): Grower => (pen, dice, tier) => {
  const turn = dice() * TAU;
  const K = {
    campion: { stems: 5, high: 0.66, spread: 0.09, leaf: "leafMercuryA", leaves: 7, long: 0.09, broad: 0.46, up: 8, stem: "stemNettle", r: 0.0018 },
    thistle: { stems: 3, high: 1.05, spread: 0.07, leaf: "leafThistle", leaves: 9, long: 0.3, broad: 0.5, up: 13, stem: "stemUmbel", r: 0.0052 },
    dock: { stems: 3, high: 0.98, spread: 0.06, leaf: "leafDock", leaves: 9, long: 0.33, broad: 0.4, up: 4, stem: "stemCane", r: 0.0048 },
  }[kind] as { stems: number; high: number; spread: number; leaf: HerbCellName; leaves: number; long: number; broad: number; up: number; stem: HerbCellName; r: number };
  for (let i = 0; i < K.leaves; i++) {
    const rnd = fork(dice), yaw = turn + i * 2.4 + rnd() * 0.4, long = K.long * (0.75 + 0.4 * rnd());
    if (tier === 2 && i % 2) continue;
    pen.shade = HERB_SHADE.leaf; pen.tone = rnd(); pen.phase = pen.tone * 40; pen.sway = 0.006;
    pen.leaf([Math.cos(yaw) * K.spread * 0.4, 0.005, Math.sin(yaw) * K.spread * 0.4], toward(yaw, 0.5 + 0.6 * rnd()), UP, { long, wide: long * K.broad, cell: K.leaf, seg: tier === 0 ? 4 : tier === 1 ? 2 : 1, cols: tier === 0 ? 2 : 1, sag: 1.1, fold: 0.2, wave: tier ? 0 : 0.06 });
  }
  for (let s = 0; s < K.stems; s++) {
    const rnd = fork(dice), yaw = turn + s * 2.4, r = K.spread * Math.sqrt((s + 0.2) / K.stems), high = K.high * (s ? 0.68 + 0.3 * rnd() : 1), path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, 1.3 + 0.15 * rnd()), high, 6, 0.1, rnd, 0.07);
    pen.shade = HERB_SHADE.stem; pen.tone = rnd(); pen.sway = 0;
    const half = (t: number) => K.r * (1 - 0.55 * t);
    if (tier === 0 && K.r > 0.003) pen.tube(path, half, K.stem, 5); else pen.band(tier === 2 ? [path[0], path[6]] : tier === 1 ? thinned(path, 2) : path, half, K.stem);
    for (let k = 0; k < K.up; k++) {
      const t = 0.12 + (0.72 * k) / K.up, e = along(path, t), pair = kind === "campion" ? Math.floor(k / 2) * 1.57 + (k % 2) * Math.PI : k * 2.4, e2 = kind === "campion" ? along(path, 0.2 + 0.18 * Math.floor(k / 2)) : e;
      const long = K.long * 0.72 * (1 - 0.62 * t);
      pen.shade = HERB_SHADE.leaf; pen.tone = rnd(); pen.phase = pen.tone * 40; pen.sway = 0.005;
      if (tier === 2) {
        if (kind === "campion" && k % 2 === 0) {
          pen.leaf(e2.at, toward(yaw + pair, 0.6), UP, { long: long * 1.15, wide: long * K.broad * 1.25, cell: K.leaf, seg: 1, cols: 1, sag: 0.9, fold: 0.25 });
        }
        continue;
      }
      pen.leaf(e2.at, toward(yaw + pair, 0.6), UP, { long, wide: long * K.broad, cell: K.leaf, seg: tier ? 1 : 3, cols: tier ? 1 : 2, sag: 0.9, fold: 0.25 });
    }
    const top = path[6], way = along(path, 1).way;
    pen.tone = rnd(); pen.phase = pen.tone * 40; pen.sway = 0.003;
    if (kind === "campion") for (let k = 0; k < 4; k++) {
      const y = yaw + k * 1.7, at = add(top, toward(y, k ? 0.5 : 1.4), 0.028 + 0.03 * rnd());
      pen.shade = HERB_SHADE.stem;
      if (tier === 0) { pen.band([top, at], () => 0.0011, K.stem); const d = unit(add(at, top, -1)); pen.turnedBody(at, d, 0.013, [[0, 0.0015], [0.4, 0.0036], [1, 0.0026]], "stemCane", 5, () => 0.5); }
      pen.shade = HERB_SHADE.flower; pen.tone = rnd();
      pen.dome(add(at, unit(add(at, top, -1)), 0.014), unit(add(toward(y, 0.6), way, 0.4)), tier === 2 ? 0.0145 : 0.0125, 0.0015, "campionFlower", k, tier === 0 ? 2 : 1);
    } else if (kind === "thistle") for (let k = 0; k < 3; k++) {
      const y = yaw + k * 2.2, at = k ? add(along(path, 1 - 0.12 * k).at, toward(y, 0.7), 0.1) : top;
      pen.shade = HERB_SHADE.stem; pen.tone = 0.5;
      if (k) pen.band([along(path, 1 - 0.12 * k).at, at], () => 0.0022, K.stem);
      pen.shade = HERB_SHADE.heart; pen.tone = rnd();
      const d = unit(add(way, toward(y, 0), k ? 0.35 : 0.1)), size = 0.05;
      if (tier === 0) for (let q = 0; q < 3; q++) pen.leaf(add(at, d, -0.008), d, toward(q * 1.05, 0), { long: size, wide: size * 0.95, cell: "thistleHead", seg: 1, cols: 1 });
      else pen.card(at, size, size, "thistleHead", -0.008);
    } else {
      // (The dock's seeds: thick on the upper half of the stem and on short side shoots.)
      pen.shade = HERB_SHADE.fruit;
      const put = (at: V3, d: V3, long: number) => { if (tier === 0) for (let q = 0; q < 2; q++) pen.leaf(at, d, turned(squared(d, UP), d, q * 1.57), { long, wide: long * 0.25, cell: "dockSpike", seg: 2, cols: 1 }); else pen.card(at, long * 0.3, long, "dockSpike"); };
      put(along(path, 0.62).at, way, high * 0.42);
      if (tier < 2) for (let k = 0; k < 7; k++) { const e = along(path, 0.4 + 0.07 * k); put(e.at, unit(add(e.way, toward(yaw + k * 2.4, 0.3), 0.6)), high * (0.22 - 0.018 * k)); }
    }
  }
};

export const HERB_GROWERS: Record<FloraHabit, Grower> = {
  umbel, iris, reed, nettle, spire, bramble, lily,
  ivyCarpet: carpet("ivy"), mercury: carpet("mercury"), clover: carpet("clover"),
  hazel, rose,
  daisy, campion: tall("campion"), meadowsweet, thistle: tall("thistle"), dock: tall("dock"),
  ...DRY_GROWERS, ...TROPIC_GROWERS, ...WILD_GROWERS, ...FOREST_GROWERS, ...LEGACY_GROWERS, ...WORLD_GROWERS,
};

/** How full of leaf each small block of the plant is, to tell what sees the sky. */
function fullness(m: HerbMesh) {
  let lo: V3 = [1e9, 0, 1e9], hi: V3 = [-1e9, 0.02, -1e9];
  for (let i = 0; i < m.position.length; i += 3) { const p = m.position; lo = [Math.min(lo[0], p[i]), 0, Math.min(lo[2], p[i + 2])]; hi = [Math.max(hi[0], p[i]), Math.max(hi[1], p[i + 1]), Math.max(hi[2], p[i + 2])]; }
  const side = Math.max((hi[0] - lo[0]) / 14, (hi[1] - lo[1]) / 14, (hi[2] - lo[2]) / 14, 0.012), nx = Math.ceil((hi[0] - lo[0]) / side) + 1, ny = Math.ceil((hi[1] - lo[1]) / side) + 1, nz = Math.ceil((hi[2] - lo[2]) / side) + 1;
  const full = new Float32Array(nx * ny * nz);
  for (let t = 0; t < m.index.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => { const i = m.index[t + k] * 3; return [m.position[i], m.position[i + 1], m.position[i + 2]] as V3; });
    const area = Math.hypot(...cross(add(b, a, -1), add(c, a, -1))) / 2, x = Math.floor(((a[0] + b[0] + c[0]) / 3 - lo[0]) / side), y = Math.floor(((a[1] + b[1] + c[1]) / 3) / side), z = Math.floor(((a[2] + b[2] + c[2]) / 3 - lo[2]) / side);
    const at = (Math.min(ny - 1, Math.max(0, y)) * nz + z) * nx + x;
    full[at] = Math.min(1.1, full[at] + area / (side * side));
  }
  const at = (x: number, y: number, z: number) => { const i = Math.floor((x - lo[0]) / side), j = Math.floor(y / side), k = Math.floor((z - lo[2]) / side); return i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? 0 : full[(j * nz + k) * nx + i]; };
  const ways: V3[] = [UP, ...[0, 1, 2, 3, 4].map((k) => toward(k * 1.257 + 0.3, 0.72))];
  /** The share of the sky seen from a place, 0 to 1. */
  return (x: number, y: number, z: number): number => {
    let sum = 0;
    for (const w of ways) { let thick = 0; for (let s = 1.2; s < 7; s++) thick += at(x + w[0] * side * s, y + w[1] * side * s, z + w[2] * side * s); sum += Math.exp(-thick * 0.55); }
    return sum / ways.length;
  };
}

export interface HerbTierMesh extends HerbMesh { tier: HerbTier }

/** One shape of a kind at all three distances. The same `seed` gives the same plant every time. */
export function growHerb(habit: FloraHabit, seed: number): HerbTierMesh[] {
  let sky: ReturnType<typeof fullness> | null = null, deep = 0.035;
  return ([0, 1, 2] as const).map((tier) => {
    const pen = new Pen(tier === 0);
    HERB_GROWERS[habit](pen, random(seed * 131 + habit.length * 977 + habit.charCodeAt(0)), tier);
    const m = pen.mesh;
    sky ??= fullness(m);
    if (tier === 0) { let high = 0; for (let i = 1; i < m.position.length; i += 3) high = Math.max(high, m.position[i]); deep = Math.min(deep, high * 0.16); }
    // (Where a plant comes out of the ground it stands in the shade of its own foot and of what lies round it. What floats has none, and a far shape's long steps would carry it up half the plant.)
    const dim = habit === "lily" || habit === "lotus" ? 1 : [0.42, 0.75, 1][tier];
    for (let i = 0; i < m.position.length / 3; i++) {
      const card = m.part[i * 4] >= HERB_SETUP.card * HERB_SHADES, y = m.position[i * 3 + 1] + (card ? m.normal[i * 3 + 1] : 0), foot = card ? 1 : dim + (1 - dim) * Math.min(1, Math.max(0, y / deep));
      m.part[i * 4 + 2] = (card ? 0.8 : 1) * foot * Math.min(1, 0.2 + 0.9 * sky(m.position[i * 3], y, m.position[i * 3 + 2]));
    }
    return { ...m, tier };
  });
}

/** The sheets a kind's pictures lie on. */
export function herbSheets(habit: FloraHabit): string[] {
  const out = new Set<string>();
  for (const m of growHerb(habit, 1)) for (const s of m.sheet) out.add(s);
  return [...out];
}
