import assert from "node:assert/strict";
import { test } from "node:test";
import { fitSizesFor } from "../lab/courseSizes.ts";
import { TIER_SHAPES, dabPieces, gatherClumps, woodPieces } from "../src/geometry.ts";
import { growTree, formOf } from "../src/grow.ts";
import { ALL_SPECIES, type TreeSpecies } from "../src/species.ts";
import { type GrownTree } from "../src/tree.ts";

const named = (name: string): TreeSpecies => {
  const sp = ALL_SPECIES.find((s) => s.name === name);
  assert.ok(sp, `missing species ${name}`);
  return sp;
};

const specimen = (sp: TreeSpecies, seed = 1): GrownTree =>
  growTree(
    sp,
    { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius },
    seed,
  );

const PINES = [
  "Scots pine",
  "Corsican pine",
  "Monterey pine",
  "Torrey pine",
  "Aleppo pine",
  "Stone pine",
  "Eastern white pine",
] as const;

const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Exact TS mirror of `windAt` + `tuftSway` in `src/engine.ts` for quantitative motion checks. */
function evalWindDisp(
  opts: {
    h: number;
    stiff: number;
    palm?: boolean;
    speed: number;
    time: number;
    own?: number;
    dabRadius?: number;
  },
  p: [number, number, number],
  limb: [number, number, number],
  onLimb: number,
): [number, number, number] {
  const { h, stiff, palm = false, speed, time, own = 0.37, dabRadius = 0.6 } = opts;
  const lag = Math.sqrt(h) * 0.15;
  const wave = -speed * (time - lag);
  const gust =
    0.55 +
    Math.sin(wave * 0.11) * 0.24 +
    Math.sin(wave * 0.047) * 0.2 +
    Math.sin(wave * 0.34 - time * 0.45) * 0.14;
  const youngFlex = smoothstep(3.5, 11.0, h) * (1 - 0.68) + 0.68;
  const stiffTrunk = stiff * (palm ? 1 : youngFlex);
  const rawPush = Math.min(0.008 + speed * 0.032 + (speed * speed) / 115, 4);
  const push = rawPush * (1 - stiffTrunk * 0.82);
  const up = Math.min(1, Math.max(0, p[1] / h));
  const beat = (2.6 / Math.sqrt(Math.max(h, 1))) * time - (palm ? up * 0.9 : 0);
  const lean = (push * gust + Math.sin(beat) * (push * 0.25 + 0.02)) * h * 0.03 * (1 + (palm ? 1.6 : 0));
  const trunkX = lean * up * up;

  const arm = Math.hypot(p[0] - limb[0], p[1] - limb[1], p[2] - limb[2]);
  const armEff = arm + Math.min(arm, 0.6) * 0.35;
  const phase = Math.sin(limb[0] * 31.7 + limb[1] * 13.3 + limb[2] * 27.1) * 3.1416;
  const swing = Math.sin(time * (2.1 + speed * 0.06) + phase) + (gust - 0.5) * 1.2;
  const lScale = swing * armEff * (0.014 + push * 0.018) * (1 - stiffTrunk * 0.52) * onLimb;

  const tuftAmp =
    dabRadius *
    0.035 *
    Math.min(1.4, Math.max(0.08, speed / 5)) *
    (1 - stiff * 0.45) *
    Math.max(onLimb, smoothstep(0.15, 0.45, p[1] / Math.max(h, 1)));

  return [
    trunkX + 0.7 * lScale + Math.sin(time * 2.9 + own * 37.0) * tuftAmp,
    0.45 * lScale + Math.cos(time * 2.3 + own * 53.0) * 0.6 * tuftAmp,
    Math.cos(time * 2.6 + own * 41.0) * tuftAmp,
  ];
}

test("gatherClumps preserves limb wind (aLimb.y > -0.5) on Tier 1 & Tier 2 across all pine species", () => {
  for (const name of PINES) {
    const sp = named(name);
    const tree = specimen(sp, 1);
    for (const tier of [1, 2] as const) {
      const pieces = dabPieces([tree], TIER_SHAPES[tier]);
      const limb = pieces.attributes.aLimb.array;
      const verts = limb.length / 4;
      assert.ok(verts > 0, `${name} tier ${tier} has dab vertices`);
      let onLimb = 0;
      for (let i = 0; i < verts; i++) {
        if (limb[i * 4 + 1] > -0.5) onLimb++;
      }
      const share = onLimb / verts;
      assert.ok(share >= 0.9, `${name} tier ${tier}: only ${(share * 100).toFixed(1)}% vertices have aLimb.y > -0.5`);
    }
  }
});

test("collar foot anchors order-1 wood rings near the trunk collar and restores whorl bough reach", () => {
  for (const name of ["Corsican pine", "Eastern white pine", "Spruce"] as const) {
    const sp = named(name);
    const tree = specimen(sp, 1);
    const wp = woodPieces([tree], TIER_SHAPES[0]);
    const pos = wp.attributes.position.array;
    const limb = wp.attributes.aLimb.array;
    const wood = wp.attributes.aWood.array;
    const minByLimb = new Map<string, number>();
    for (let i = 0; i < pos.length / 3; i++) {
      if (Math.round(wood[i * 4 + 1]) !== 1) continue;
      const lx = limb[i * 4];
      const ly = limb[i * 4 + 1];
      const lz = limb[i * 4 + 2];
      assert.ok(ly > -0.5, `${name} order-1 wood has valid limb foot`);
      const key = `${lx.toFixed(4)},${ly.toFixed(4)},${lz.toFixed(4)}`;
      const d = Math.hypot(pos[i * 3] - lx, pos[i * 3 + 1] - ly, pos[i * 3 + 2] - lz);
      const prev = minByLimb.get(key);
      if (prev === undefined || d < prev) minByLimb.set(key, d);
    }
    assert.ok(minByLimb.size > 0, `${name} has order-1 limbs`);
    const maxStartDist = 2 * sp.trunkRadius + 0.05;
    for (const [k, d] of minByLimb) {
      assert.ok(d <= maxStartDist, `${name} limb ${k} start ring is ${d.toFixed(3)} m from aLimb (> ${maxStartDist.toFixed(3)} m)`);
    }
  }

  for (const name of ["Corsican pine", "Eastern white pine"] as const) {
    const sp = named(name);
    const tree = specimen(sp, 1);
    const { clumps: cl, skeleton: sk } = tree;
    const gathered = gatherClumps(tree, cl.count);
    assert.equal(gathered.length, cl.count);
    let sumNewArm = 0;
    let sumOldArm = 0;
    let counted = 0;
    for (let c = 0; c < cl.count; c++) {
      const node = cl.node[c];
      if (sk.order[node] === 0) continue;
      const l = sk.limb[node];
      const oldArm = Math.hypot(cl.x[c] - sk.x[l], cl.y[c] - sk.y[l], cl.z[c] - sk.z[l]);
      const g = gathered[c];
      // Verify via dabPieces Tier 0 on the clump's node directly using gatherClumps at full count or dabPieces
      sumOldArm += oldArm;
      counted++;
      void g;
    }
    // Check actual aLimb written into dabPieces Tier 0 for all clumps
    const dp = dabPieces([tree], TIER_SHAPES[0]);
    const dPos = dp.attributes.position.array;
    const dLimb = dp.attributes.aLimb.array;
    const dVerts = dPos.length / 3;
    let limbVerts = 0;
    let totalArm = 0;
    for (let i = 0; i < dVerts; i += 4) {
      if (dLimb[i * 4 + 1] <= -0.5) continue;
      totalArm += Math.hypot(
        dPos[i * 3] - dLimb[i * 4],
        dPos[i * 3 + 1] - dLimb[i * 4 + 1],
        dPos[i * 3 + 2] - dLimb[i * 4 + 2],
      );
      limbVerts++;
    }
    sumNewArm = totalArm / Math.max(1, limbVerts);
    const meanOldArm = sumOldArm / Math.max(1, counted);
    assert.ok(sumNewArm >= 1.6, `${name}: mean dab arm ${sumNewArm.toFixed(2)} m < 1.6 m`);
    assert.ok(sumNewArm >= 1.5 * meanOldArm, `${name}: new arm ${sumNewArm.toFixed(2)} m < 1.5x old ${meanOldArm.toFixed(2)} m`);
  }
});

test("V-forked Stone pine and Scots pine give k=0 fork sectors limb wind while leaving skeleton.order/limb untouched", () => {
  for (const name of ["Stone pine", "Scots pine"] as const) {
    const sp = named(name);
    const seed = [1, 2, 3, 4, 5, 6].find((s) => formOf(sp, s).stems > 1);
    assert.ok(seed !== undefined, `${name} has a forked seed`);
    const tree = specimen(sp, seed);
    const sk = tree.skeleton;
    const kids: number[][] = Array.from({ length: sk.count }, () => []);
    for (let i = 0; i < sk.count; i++) {
      if (sk.parent[i] >= 0) kids[sk.parent[i]].push(i);
    }
    // Find the first fork node with both an order-0 child and an order-1 child
    let forkNode = -1;
    for (let i = 0; i < sk.count; i++) {
      if (sk.order[i] !== 0) continue;
      const has0 = kids[i].some((c) => sk.order[c] === 0);
      const has1 = kids[i].some((c) => sk.order[c] === 1 && sk.radius[c] >= 0.4 * sk.radius[i]);
      if (has0 && has1) {
        // Skip vertical FORK_APART spacer nodes; pick the top fork node where k=0 diverges
        const c0 = kids[i].find((c) => sk.order[c] === 0)!;
        if (Math.hypot(sk.x[c0] - sk.x[i], sk.z[c0] - sk.z[i]) > 0.08 * Math.max(0.1, sk.y[c0] - sk.y[i])) {
          forkNode = i;
          break;
        }
      }
    }
    assert.ok(forkNode >= 0, `${name} seed ${seed} has a diverging V-fork`);
    // Verify sk.order & sk.limb were NOT mutated
    for (let i = 0; i < sk.count; i++) {
      if (sk.order[i] === 0) assert.equal(sk.parent[sk.limb[i]], -1);
    }
    // Map every skeleton node to its fork-child sector (0 for order-0 child, >=1 for order-1 siblings)
    const sectorOf = new Int32Array(sk.count).fill(-1);
    const forkChildren = kids[forkNode];
    forkChildren.forEach((root, idx) => {
      const stack = [root];
      while (stack.length > 0) {
        const u = stack.pop()!;
        sectorOf[u] = idx;
        for (const c of kids[u]) stack.push(c);
      }
    });
    // Check gathered Tier 1 dabs and near Tier 0 dabs cover k=0 sector with aLimb.y > -0.5
    const dp0 = dabPieces([tree], TIER_SHAPES[0]);
    const pos0 = dp0.attributes.position.array;
    const limb0 = dp0.attributes.aLimb.array;
    const k0Child = forkChildren.find((c) => sk.order[c] === 0)!;
    const k0Idx = forkChildren.indexOf(k0Child);
    let k0Clumps = 0;
    let k0WithLimb = 0;
    for (let c = 0; c < tree.clumps.count; c++) {
      if (sectorOf[tree.clumps.node[c]] !== k0Idx) continue;
      k0Clumps++;
      // Find nearest dab vertex to this clump centre
      let bestI = -1;
      let bestD = Infinity;
      for (let i = 0; i < pos0.length / 3; i += 4) {
        const d = Math.hypot(pos0[i * 3] - tree.clumps.x[c], pos0[i * 3 + 1] - tree.clumps.y[c], pos0[i * 3 + 2] - tree.clumps.z[c]);
        if (d < bestD) {
          bestD = d;
          bestI = i;
        }
      }
      if (bestI >= 0 && limb0[bestI * 4 + 1] > -0.5) k0WithLimb++;
    }
    assert.ok(k0Clumps > 0, `${name} has clumps in k=0 fork sector`);
    assert.equal(k0WithLimb, k0Clumps, `${name}: all ${k0Clumps} k=0 fork-sector clumps must have limb wind (got ${k0WithLimb})`);

    // Also verify k=0 fork arm wood vertices in woodPieces carry aLimb.y > -0.5
    const wp = woodPieces([tree], TIER_SHAPES[0]);
    const wPos = wp.attributes.position.array;
    const wLimb = wp.attributes.aLimb.array;
    let k0WoodMatched = 0;
    for (let i = 0; i < wPos.length / 3; i++) {
      const d = Math.hypot(wPos[i * 3] - sk.x[k0Child], wPos[i * 3 + 1] - sk.y[k0Child], wPos[i * 3 + 2] - sk.z[k0Child]);
      if (d < 0.05) {
        assert.ok(wLimb[i * 4 + 1] > -0.5, `${name} k=0 fork arm wood vertex must have limb wind`);
        k0WoodMatched++;
      }
    }
    assert.ok(k0WoodMatched > 0, `${name} k=0 fork arm wood vertices checked`);
  }
});

test("pine motion at 4 m/s is visible in pixels on specimens and course-fitted trees, and bounded at 14 m/s", () => {
  const pxPerM = 1080 / (2 * Math.tan((50 * Math.PI) / 360));
  const sampleMotionPx = (sp: TreeSpecies, size: { height: number; crownRadius: number; crownBase: number; trunkRadius: number }, dist: number, tier: 0 | 1 | 2, speed: number) => {
    const tree = growTree(sp, size, 1);
    const dp = dabPieces([tree], TIER_SHAPES[tier]);
    const pos = dp.attributes.position.array;
    const dab = dp.attributes.aDab.array;
    const limb = dp.attributes.aLimb.array;
    let maxP2P = 0;
    let maxLean = 0;
    const verts = pos.length / 3;
    const step = Math.max(4, Math.floor(verts / 160) * 4);
    for (let i = 0; i < verts; i += step) {
      const p: [number, number, number] = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
      const l: [number, number, number] = [limb[i * 4], limb[i * 4 + 1], limb[i * 4 + 2]];
      const onLimb = l[1] < -0.5 ? 0 : 1;
      const own = dab[i * 4 + 3];
      const rad = dab[i * 4 + 2];
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let t = 0; t <= 6; t += 0.25) {
        const d = evalWindDisp({ h: size.height, stiff: sp.stiffness, speed, time: t, own, dabRadius: rad }, p, l, onLimb);
        minX = Math.min(minX, d[0]);
        maxX = Math.max(maxX, d[0]);
        minY = Math.min(minY, d[1]);
        maxY = Math.max(maxY, d[1]);
        maxLean = Math.max(maxLean, Math.hypot(d[0], d[1], d[2]));
      }
      const p2pPx = (Math.hypot(maxX - minX, maxY - minY) * pxPerM) / dist;
      maxP2P = Math.max(maxP2P, p2pPx);
    }
    return { maxP2P, maxLean };
  };

  // Specimen pines at 30 m (Tier 0/1) and 70 m (Tier 1/2)
  for (const name of PINES) {
    const sp = named(name);
    const s = { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius };
    const m30 = sampleMotionPx(sp, s, 30, 1, 4);
    const m70 = sampleMotionPx(sp, s, 70, 2, 4);
    const gale = sampleMotionPx(sp, s, 30, 0, 14);
    assert.ok(m30.maxP2P >= 1.2, `${name} specimen at 30 m (4 m/s): ${m30.maxP2P.toFixed(2)} px < 1.2 px`);
    assert.ok(m70.maxP2P >= 0.45, `${name} specimen at 70 m (4 m/s): ${m70.maxP2P.toFixed(2)} px < 0.45 px`);
    assert.ok(gale.maxLean < 0.25 * sp.height, `${name} gale lean ${gale.maxLean.toFixed(2)} m exceeds 0.25 * height`);
  }

  // Course-fitted short/narrow pines at 4 m/s
  const courseCases: { name: string; height: number; crownRadius: number; crownBase: number; dist: number; tier: 0 | 1 }[] = [
    { name: "Torrey pine", height: 4.8, crownRadius: 2.9, crownBase: 2.0, dist: 28, tier: 1 },
    { name: "Stone pine", height: 5.7, crownRadius: 2.3, crownBase: 2.5, dist: 30, tier: 1 },
    { name: "Scots pine", height: 13.7, crownRadius: 2.4, crownBase: 4.2, dist: 40, tier: 1 },
    { name: "Corsican pine", height: 8.0, crownRadius: 2.5, crownBase: 2.0, dist: 25, tier: 1 },
  ];
  for (const c of courseCases) {
    const sp = named(c.name);
    const s = { height: c.height, crownRadius: c.crownRadius, crownBase: c.crownBase, trunkRadius: 0.03 * c.height };
    const m = sampleMotionPx(sp, s, c.dist, c.tier, 4);
    assert.ok(m.maxP2P >= 0.85, `course ${c.name} (${c.height} m) at ${c.dist} m (4 m/s): ${m.maxP2P.toFixed(2)} px < 0.85 px`);
  }

  // Verify fitSizesFor still runs cleanly on Stone pine
  assert.ok(fitSizesFor(named("Stone pine")).length > 0);
});
