// A needled conifer keeps its needles five to ten years: its thin wood is green all along. With a hand of needles at the
// end of a bare twig, and that at the end of a bare branch, Douglas fir and White spruce bore an oak's leaves on stalks.
//
//   node --test test/clothed-twigs.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import { clothedTwigs } from "../src/cambium/clothe.ts";
import { TWIG_CUT, drawNeedleSprays, halfWidth, twigSize } from "../src/cambium/needleSprays.ts";
import { planShoot } from "../src/cambium/shoot.ts";
import { scansSigOf } from "../src/cooked.ts";
import { type ShootBank, sparseShoots } from "../src/cambium/sparse.ts";
import { type TwigPrototype, buildTwigPrototypesLod, combSpan } from "../src/cambium/twigs.ts";
import { ALL_SPECIES, cookTrees, speciesToCambiumDna } from "../src/index.ts";
import { type LeafSet, SCAN_LOOKS, leafSet } from "../src/scans.ts";

const S = 256;
type V3 = [number, number, number];
const NEEDLED = ALL_SPECIES.filter((sp) => SCAN_LOOKS[sp.name]?.needleSpray);
/** How many triangles a twig had when its sprays stood at its buds alone, near to, further off and far away. */
const AT_BUDS = [196, 68, 8];

/** A stand-in for a sheet's photographs: a green shoot up the middle of each rectangle, half as wide as that. */
function sheetOf(set: LeafSet, name: string): Uint8Array[] {
  const albedo = new Uint8Array(S * S * 4), normal = new Uint8Array(S * S * 4).fill(255);
  for (const s of set.sprites) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const px = ((x + 0.5) * set.size[0]) / S - s.x - s.base[0], py = ((y + 0.5) * set.size[1]) / S - s.y;
    if (Math.abs(px) < s.w / 4 && py > s.tip[1] && py < s.base[1]) albedo.set([70, 110, 45, 255], (y * S + x) * 4);
  }
  return drawNeedleSprays(set, SCAN_LOOKS[name].needleSpray!, (s) => 100 * combSpan(set, s), S, albedo, normal).albedo;
}

/** Where a twig has needles: places all over its cards where the sheet, at this mip, is not cut away. */
function needlesOf(twig: TwigPrototype, mip: Uint8Array): V3[] {
  const n = Math.sqrt(mip.length / 4), out: V3[] = [], K = 40;
  const a = (x: number, y: number) => mip[(Math.min(n - 1, Math.max(0, y)) * n + Math.min(n - 1, Math.max(0, x))) * 4 + 3] / 255;
  for (let t = 0; t < twig.index.length; t += 3) {
    const id = [twig.index[t], twig.index[t + 1], twig.index[t + 2]];
    if (twig.aLeafMeta[id[0] * 4] !== 1) continue;
    for (let i = 0; i <= K; i++) for (let j = 0; j <= K - i; j++) {
      const w = [i / K, j / K, 1 - (i + j) / K], mean = (from: Float32Array, wide: number, k: number) => id.reduce((sum, q, c) => sum + from[q * wide + k] * w[c], 0);
      const u = mean(twig.uv, 2, 0) * n - 0.5, v = mean(twig.uv, 2, 1) * n - 0.5, x = Math.floor(u), y = Math.floor(v), fx = u - x, fy = v - y;
      if ((a(x, y) * (1 - fx) + a(x + 1, y) * fx) * (1 - fy) + (a(x, y + 1) * (1 - fx) + a(x + 1, y + 1) * fx) * fy >= TWIG_CUT) out.push([0, 1, 2].map((k) => mean(twig.position, 3, k)) as V3);
    }
  }
  return out;
}

function twigsOf(name: string) {
  const at = ALL_SPECIES.findIndex((s) => s.name === name), sp = ALL_SPECIES[at], dna = speciesToCambiumDna(sp), look = SCAN_LOOKS[name], set = leafSet(look.leaves)!;
  const options = { seed: 713 + 31 * at, leafSet: set, leafDroop: dna.leafDroop, tipRadiusM: dna.tipRadiusMm / 1000, leafScaleCm: look.leafCm, needleSpray: look.needleSpray };
  const near = buildTwigPrototypesLod(dna.twigForm, 0, 3, options);
  // (A twig's wood as its near shape has it.)
  const wood = near.map((twig, v) => {
    const plan = planShoot("conifer-comb", options.seed + 394 * v, dna.leafDroop ?? 0.2, 0).stems, tip = Math.max(...plan.map((s) => s.b[2]));
    let far = 0;
    for (let i = 0; i < twig.vertexCount; i++) if (twig.aLeafMeta[i * 4] === 0) far = Math.max(far, twig.position[i * 3 + 2]);
    // (It may be laid out longer than its plan.)
    const by = Math.abs(far / tip - 1) < 0.03 ? 1 : far / tip;
    return plan.map(({ a, b }) => [a.map((x) => x * by) as V3, b.map((x) => x * by) as V3]);
  });
  return { set, look, wood, tiers: [near, buildTwigPrototypesLod(dna.twigForm, 1, 3, options, near), buildTwigPrototypesLod(dna.twigForm, 2, 3, options, near)] };
}

test("a needled conifer's twig has needles all along its wood, at every distance", () => {
  assert.equal(NEEDLED.length, 7);
  for (const { name } of NEEDLED) {
    const { set, look, wood, tiers } = twigsOf(name), sheet = sheetOf(set, name), spray = look.needleSpray!;
    // (Far away it has no wood to be bare: four large sprays stand for it all, as they did.)
    for (const twig of tiers[2]) assert.ok(twig.triangleCount === 8 && twig.aLeafMeta.every((x, i) => i % 4 > 0 || x === 1), `${name} draws a twig's wood far away`);
    for (const [lod, tier] of tiers.slice(0, 2).entries()) for (const [v, twig] of tier.entries()) {
      // (In reach of a needle's tip, on a twig of the size most are, and a dot of the picture more from as near as this tier is seen: 3 and 4 m.)
      const reach = (halfWidth(spray) + [0.3, 0.4][lod]) / 100 / twigSize(spray), needles = needlesOf(twig, sheet[[1, 3][lod]]);
      let long = 0, clothed = 0;
      for (const [a, b] of wood[v]) {
        const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), steps = Math.ceil(l / 0.01);
        for (let i = 0; i < steps; i++) {
          const t = (i + 0.5) / steps, p = a.map((x, k) => x + (b[k] - x) * t);
          long += l / steps;
          if (needles.some((q) => (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2 < reach * reach)) clothed += l / steps;
        }
      }
      const told = `${name}, tier ${lod}, twig ${v}: ${((100 * clothed) / long).toFixed(0)} % of its wood`;
      if (process.env.TELL) console.log(told);
      assert.ok(clothed / long > 0.97, told);
    }
  }
});

test("and is drawn with no more triangles near to, a sixth more further off", () => {
  for (const { name } of NEEDLED) for (const [lod, tier] of twigsOf(name).tiers.entries()) for (const twig of tier) {
    assert.ok(twig.triangleCount <= [1, 1.15, 1][lod] * AT_BUDS[lod], `${name}, tier ${lod}: ${twig.triangleCount} triangles`);
    assert.ok(twig.position.every(Number.isFinite) && twig.uv.every((x) => x >= 0 && x <= 1) && twig.index.every((i) => i < twig.vertexCount), name);
  }
});

test("a drawn spray is a feather with needles from its foot on, its leader ahead, not a hand on a stalk", () => {
  for (const { name } of NEEDLED) {
    const spray = SCAN_LOOKS[name].needleSpray!, set = leafSet(SCAN_LOOKS[name].leaves)!, mip = sheetOf(set, name)[1], n = S / 2;
    if (spray.rosetteCm) continue;
    for (const s of set.sprites) {
      const x0 = Math.ceil((s.x * n) / set.size[0]), x1 = Math.floor(((s.x + s.w) * n) / set.size[0]);
      // (How wide it is at a height, from its first texel to its last, beside its rectangle.)
      const wide = (t: number) => {
        const y = Math.round(((s.y + s.base[1] + (s.tip[1] - s.base[1]) * t) * n) / set.size[1]), on: number[] = [];
        for (let x = x0; x < x1; x++) if (mip[(y * n + x) * 4 + 3] >= 255 * TWIG_CUT) on.push(x);
        return on.length ? (on[on.length - 1] - on[0] + 1) / (x1 - x0) : 0;
      };
      const mean = (from: number, to: number) => Array.from({ length: 9 }, (_, i) => wide(from + ((to - from) * i) / 8)).reduce((a, b) => a + b, 0) / 9;
      const foot = mean(0.05, 0.2), low = mean(0.25, 0.6), top = mean(0.82, 0.96), told = `${name}: ${foot.toFixed(2)} at its foot, ${low.toFixed(2)}, ${top.toFixed(2)} at its top`;
      if (process.env.TELL) console.log(told);
      assert.ok(foot > 0.55 * low && top < 0.5 * low, told);
    }
  }
});

/** How much of a tree's thin living wood, 2 to 4 mm in radius, no twig lies along. */
function bareWood(name: string): { bare: number; grown: number; laid: number } {
  const tree = { species: 0, seed: 7, height: 12, crownBase: 0.98 };
  const pack = cookTrees({ species: [ALL_SPECIES.find((s) => s.name === name)!], trees: [{ ...tree, x: 0, y: 0, z: 0, yaw: 0 }], shapes: [tree], look: "real", growthModel: "cambium" }, { includeGeometry: true });
  const { skeleton: sk, nodeState, cambium } = pack.variants[0].grown, { twigs: T, varTwigs, totalTwigs } = pack.geometry!.cambiumReal!;
  // (What bears a twig further out is alive.)
  const alive = new Uint8Array(sk.count);
  for (let i = 0; i < cambium!.twigs.count; i++) alive[cambium!.twigs.nodeIndex[i]] = 1;
  for (let i = sk.count - 1; i > 0; i--) if (alive[i] && sk.parent[i] >= 0) alive[sk.parent[i]] = 1;
  let long = 0, bare = 0;
  for (let i = 1; i < sk.count; i++) {
    const p = sk.parent[i], r = sk.radius[i];
    if (p < 0 || !alive[i] || r < 0.002 || r > 0.004 || sk.order[i] < 1 || nodeState?.[i] === 2) continue;
    const at = [(sk.x[i] + sk.x[p]) / 2, (sk.y[i] + sk.y[p]) / 2, (sk.z[i] + sk.z[p]) / 2], l = Math.hypot(sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p]);
    let on = false;
    for (let o = 0; o < totalTwigs * 20 && !on; o += 20) {
      const q = [at[0] - T[o], at[1] - T[o + 1], at[2] - T[o + 2]], t = q[0] * T[o + 4] + q[1] * T[o + 5] + q[2] * T[o + 6], size = T[o + 3];
      on = t > -0.05 && t < size && Math.hypot(...q.map((x, k) => x - t * T[o + 4 + k])) < 0.03 + 0.2 * Math.min(size, 1.4 * Math.max(0, t));
    }
    long += l;
    if (!on) bare += l;
  }
  assert.equal(varTwigs[1], totalTwigs);
  return { bare: bare / long, grown: cambium!.twigs.count, laid: totalTwigs };
}

test("no evergreen's twigs stand at the ends of bare threads: its own thin branches are clothed as well", () => {
  for (const name of ["Douglas fir", "White spruce"]) {
    const { bare, grown, laid } = bareWood(name), told = `${name}: ${(100 * bare).toFixed(0)} % of its thin wood is bare, ${grown} twigs grown, ${laid} laid`;
    if (process.env.TELL) console.log(told);
    assert.ok(bare < 0.12, told);
    // (Few, and small: a branch is no fuller for it.)
    assert.ok(laid > grown && laid < 1.3 * grown, told);
  }
  // (A larch's is bare between its rosettes, and a cedar's sprays are no needles.)
  for (const name of ["European larch", "Western red cedar"]) {
    const { grown, laid } = bareWood(name);
    assert.equal(laid, grown, name);
  }
});

test("a twig laid along a branch has the light of its own place, not of the branch's end", () => {
  const tree = { species: 0, seed: 7, height: 12, crownBase: 0.98 };
  const pack = cookTrees({ species: [ALL_SPECIES.find((s) => s.name === "Douglas fir")!], trees: [{ ...tree, x: 0, y: 0, z: 0, yaw: 0 }], shapes: [tree], look: "real", growthModel: "cambium" });
  const grown = pack.variants[0].grown, own = grown.cambium!.twigs, all = clothedTwigs(grown, own);
  assert.ok(all.count > own.count);
  for (let i = own.count; i < all.count; i++) {
    let by = 0, least = Infinity;
    for (let k = 0; k < own.count; k++) {
      const d = Math.hypot(own.x[k] - all.x[i], own.y[k] - all.y[i], own.z[k] - all.z[i]);
      if (d < least) [by, least] = [k, d];
    }
    assert.equal(all.sky[i], own.sky[by], `twig ${i} of ${all.count}`);
    assert.equal(all.crownShell[i], own.crownShell[by], `twig ${i} of ${all.count}`);
  }
});

/** How much of what is behind them a shape's leaves hide, their rectangles whole, from the side, from above and from its tip (m2). */
function shadow(P: Float32Array, from: number, corners: number): number {
  const CELL = 0.01, R = 160;
  let sum = 0;
  for (const [x, y] of [[0, 2], [1, 2], [0, 1]]) {
    const on = new Uint8Array(4 * R * R);
    for (let k = from; k + 2 < from + corners; k += 3) {
      if (P[k * 12 + 8] < 0.5) continue;
      const [a, b, c] = [0, 1, 2].map((j) => [P[(k + j) * 12 + x] / CELL + R, P[(k + j) * 12 + y] / CELL + R]);
      const over = (p: number[], q: number[], u: number, v: number) => (q[0] - p[0]) * (v - p[1]) - (q[1] - p[1]) * (u - p[0]), all = over(a, b, c[0], c[1]);
      if (Math.abs(all) < 1e-6) continue;
      for (let v = Math.floor(Math.min(a[1], b[1], c[1])); v <= Math.max(a[1], b[1], c[1]); v++) for (let u = Math.floor(Math.min(a[0], b[0], c[0])); u <= Math.max(a[0], b[0], c[0]); u++) {
        if ([[a, b], [b, c], [c, a]].every(([p, q]) => over(p, q, u + 0.5, v + 0.5) * all >= 0)) on[v * 2 * R + u] = 1;
      }
    }
    sum += on.reduce((n, o) => n + o, 0) * CELL * CELL;
  }
  return sum;
}

test("a clothed twig's sparse form, half of its sprays, hides about what all of them do, not a fifth more", () => {
  for (const { name } of NEEDLED) {
    if (SCAN_LOOKS[name].needleSpray!.rosetteCm) continue;
    const tier = twigsOf(name).tiers[1], slot = Math.max(...tier.map((t) => t.index.length)), verts = new Float32Array(3 * slot * 12);
    tier.forEach((t, v) => {
      for (let k = 0; k < slot; k++) {
        const c = t.index[Math.min(k, t.index.length - 1)];
        verts.set([...t.position.subarray(c * 3, c * 3 + 3), t.uv[c * 2], ...t.normal.subarray(c * 3, c * 3 + 3), t.uv[c * 2 + 1], ...t.aLeafMeta.subarray(c * 4, c * 4 + 4)], (v * slot + k) * 12);
      }
    });
    const bank: ShootBank = { verts, from: () => 0, formOf: [0], slots: [slot], shapes: 3, needled: () => "clothed" }, sparse = sparseShoots(bank);
    const by = [0, 1, 2].reduce((sum, v) => sum + shadow(sparse.verts, v * sparse.slots[0], sparse.slots[0]), 0) / [0, 1, 2].reduce((sum, v) => sum + shadow(verts, v * slot, slot), 0);
    // (A wood is drawn with twice a hundred thousand of them: half the plain one's sprays, and no wood.)
    assert.ok(sparse.slots[0] <= 32 * 3, `${name}: ${sparse.slots[0] / 3} triangles`);
    const told = `${name}: ${by.toFixed(2)} of it`;
    if (process.env.TELL) console.log(told);
    assert.ok(by > 0.85 && by < 1.05, told);
  }
});

test("a pack cooked before twigs were clothed is not mixed with sheets drawn for narrow sprays", () => {
  assert.ok(JSON.parse(scansSigOf({}, "real", "cambium")).twigRecipe >= 6);
  assert.ok(JSON.parse(scansSigOf({}, "real", "cambium", "instanced")).instanced >= 5);
});
