import assert from "node:assert/strict";
import { test } from "node:test";
import { fitSizesFor } from "../lab/courseSizes.ts";
import { TIER_SHAPES, dabPieces, gatherClumps, woodPieces } from "../src/geometry.ts";
import { growTree, formOf } from "../src/grow.ts";
import { RAILE_BH } from "../src/roots.ts";
import { ALL_SPECIES, type TreeSpecies } from "../src/species.ts";
import { type GrownTree } from "../src/tree.ts";
import {
  buildTreeBoneRig,
  computeVariantWindRig,
  createPromotedSlotAllocator,
  createSkeletonWindState,
  evalGustPhaseRateCpu,
  evalWindHeightProfileCpu,
  evalGustEnvelopeCpu,
  evalLocalForcesCpu,
  evalWorldGustPhaseCpu,
  packVariantBoneRig,
  rotateTreeArmDispCpu,
  stepTreeBoneCpu,
  stepTreeSkeletonCpu,
  type TreeBoneSpringState,
} from "../src/index.ts";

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

/** Exact TS mirror of `evalAmbientWindFn` + `tuftSway` in `src/engine.ts` for quantitative motion checks. */
function evalWindDisp(
  opts: {
    sp: TreeSpecies;
    tree: GrownTree;
    h: number;
    stiff: number;
    palm?: boolean;
    speed: number;
    time: number;
    own?: number;
    dabRadius?: number;
    stump?: boolean;
  },
  p: [number, number, number],
  limb: [number, number, number],
  onLimb: number,
  stateRef?: { state: TreeBoneSpringState },
): [number, number, number] {
  const { sp, tree, h, stiff, palm = false, speed, time, own = 0.37, dabRadius = 0.6, stump = false } = opts;
  const rig = computeVariantWindRig(tree, sp);
  const gPhase = evalWorldGustPhaseCpu(0, 0, 1, 0, time * evalGustPhaseRateCpu(speed));
  const gust = evalGustEnvelopeCpu(gPhase, own);
  const initState: TreeBoneSpringState = stateRef?.state ?? {
    trunkBX: 0,
    trunkBZ: 0,
    trunkVX: 0,
    trunkVZ: 0,
    limbBX: 0,
    limbBZ: 0,
    limbVX: 0,
    limbVZ: 0,
    flutterVal: 0,
    flutterPhase: 0,
    gustNow: 0.29,
  };
  const next = stepTreeBoneCpu(initState, rig, gust, 1, 0, speed, 0, 0, 1, time === 0 ? 0 : 1 / 4, own * 6.283);
  if (stateRef) stateRef.state = next;

  const hingeY = stump ? Math.min(RAILE_BH, h) : 0;
  const aboveStump = stump ? (p[1] >= RAILE_BH ? 1 : 0) : 1;
  const hFrac = Math.min(1, Math.max(0, p[1] / Math.max(h, 0.5)));
  const cantileverW = hFrac * (0.42 + hFrac * 0.58) * aboveStump;
  const tDisp = rotateTreeArmDispCpu(
    p[0],
    Math.max(p[1] - hingeY, 0),
    p[2],
    next.trunkBX * cantileverW,
    next.trunkBZ * cantileverW,
  );

  const attachY = tree.size.crownBase + (h - tree.size.crownBase) * 0.52;
  const rFrac = Math.min(1, Math.hypot(p[0], p[2]) / Math.max(tree.size.crownRadius, 0.5));
  const crownW = smoothstep(tree.size.crownBase * 0.75, h, p[1]) * rFrac * aboveStump;
  const lDisp = rotateTreeArmDispCpu(
    p[0],
    (p[1] - attachY) * 0.45,
    p[2],
    next.limbBX * crownW,
    next.limbBZ * crownW,
  );
  void limb;

  const leafWind = smoothstep(0.15, 5.2, speed) * (1 + Math.max(speed - 5.2, 0) * 0.05);
  const tuftAmp =
    Math.min(dabRadius, 0.4) *
    0.042 *
    leafWind *
    (1 - stiff * 0.45) *
    Math.max(onLimb, smoothstep(0.15, 0.45, p[1] / Math.max(h, 1)));

  void palm;
  return [
    tDisp[0] + lDisp[0] + Math.sin(time * 2.9 + own * 37.0) * tuftAmp,
    tDisp[1] + lDisp[1] + Math.cos(time * 2.3 + own * 53.0) * 0.6 * tuftAmp,
    tDisp[2] + lDisp[2] + Math.cos(time * 2.6 + own * 41.0) * tuftAmp,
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
      const stateRef: { state: TreeBoneSpringState } = {
        state: { trunkBX: 0, trunkBZ: 0, trunkVX: 0, trunkVZ: 0, limbBX: 0, limbBZ: 0, limbVX: 0, limbVZ: 0, flutterVal: 0, flutterPhase: 0, gustNow: 0.55 },
      };
      for (let t = 0; t <= 6; t += 0.25) {
        const d = evalWindDisp({ sp, tree, h: size.height, stiff: sp.stiffness, speed, time: t, own, dabRadius: rad }, p, l, onLimb, stateRef);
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

test("pipe-model wind rig scales physically with skeleton slenderness and preserves Raile stump rigid zone", () => {
  const oak = named("Oak");
  const pine = named("Scots pine");
  const palmSp = ALL_SPECIES.find((s) => s.architecture === "palm")!;
  assert.ok(palmSp, "palm species exists");
  const oakRig = computeVariantWindRig(specimen(oak, 1), oak);
  const pineRig = computeVariantWindRig(specimen(pine, 1), pine);
  const palmRig = computeVariantWindRig(specimen(palmSp, 1), palmSp);

  assert.ok(oakRig.omegaLimb > oakRig.omegaTrunk, "limbs oscillate faster than trunk bole");
  assert.ok(palmRig.palm === 1 && palmRig.omegaTrunk <= pineRig.omegaTrunk + 1.5, "palm rig flags palm architecture and lower bole frequency");

  // Raile stump zone (`y <= 1.3716 m` with `stump = true`) must have zero trunk deflection even in a gale.
  const scots = specimen(pine, 1);
  for (const y of [0.0, 0.5, 1.35]) {
    const d = evalWindDisp({ sp: pine, tree: scots, h: pine.height, stiff: pine.stiffness, speed: 18, time: 2.0, dabRadius: 0, stump: true }, [0.18, y, 0.05], [0, -2, 0], 0);
    assert.deepEqual(d, [0, 0, 0], `Raile stump vertex at y=${y} must remain strictly motionless (got ${JSON.stringify(d)})`);
  }

  // Limb rotation strictly preserves Euclidean arm length.
  const dRot = rotateTreeArmDispCpu(1.4, 0.6, -0.3, 0.25, -0.14);
  const len0 = Math.hypot(1.4, 0.6, -0.3);
  const len1 = Math.hypot(1.4 + dRot[0], 0.6 + dRot[1], -0.3 + dRot[2]);
  assert.ok(Math.abs(len0 - len1) < 1e-6, `limb rotation stretched arm: ${len0} -> ${len1}`);

  // Local force promotion deflects tree spring and rebounds cleanly when removed.
  const fImpulse = evalLocalForcesCpu(1.5, 0, [{ x: 0, y: 0, z: 0, radius: 5, strength: 1.8, kind: "radial" }]);
  assert.ok(fImpulse.fx > 0.8);
  let st: TreeBoneSpringState = { trunkBX: 0, trunkBZ: 0, trunkVX: 0, trunkVZ: 0, limbBX: 0, limbBZ: 0, limbVX: 0, limbVZ: 0, flutterVal: 0, flutterPhase: 0, gustNow: 0.55 };
  for (let i = 0; i < 30; i++) st = stepTreeBoneCpu(st, oakRig, 0, 1, 0, 0, fImpulse.fx, fImpulse.fz, 1, 1 / 60);
  const peakTrunk = st.trunkBX;
  assert.ok(peakTrunk > 0.02, `expected radial impulse to bend trunk, got ${peakTrunk}`);
  for (let i = 0; i < 180; i++) st = stepTreeBoneCpu(st, oakRig, 0, 1, 0, 0, 0, 0, 1, 1 / 60);
  assert.ok(Math.abs(st.trunkBX) < 0.005, `expected trunk spring to settle back toward 0, got ${st.trunkBX}`);
});

test("calibrated aerodynamic wind curve grows smoothly from 2 to 20 m/s without saturation across sway and skeleton modes", () => {
  const speeds = [2, 4, 6, 9, 12, 16, 20] as const;
  const checkSpecies = ["Oak", "Silver birch", "Spruce", "Canary date palm", "Mexican fan palm", "Weeping willow"] as const;

  for (const name of checkSpecies) {
    const sp = named(name);
    const tree = specimen(sp, 42);
    const rig = computeVariantWindRig(tree, sp);
    const bRig = buildTreeBoneRig(tree);
    const packed = packVariantBoneRig(bRig, tree, sp.architecture === "palm", sp.architecture);
    let topTrunkIdx = 0;
    let topBoneIdx = 0;
    for (let b = 0; b < bRig.count; b++) {
      if (bRig.order[b] === 0 && bRig.tailY[b] > bRig.tailY[topTrunkIdx]) topTrunkIdx = b;
      if (bRig.tailY[b] > bRig.tailY[topBoneIdx]) topBoneIdx = b;
    }

    let prevSwayTop = 0;
    let prevSkelTop = 0;
    let oak10Sway = 0;
    let oak16Sway = 0;
    let oak10Skel = 0;
    let oak16Skel = 0;

    for (const U of speeds) {
      let st: TreeBoneSpringState = {
        trunkBX: 0,
        trunkBZ: 0,
        trunkVX: 0,
        trunkVZ: 0,
        limbBX: 0,
        limbBZ: 0,
        limbVX: 0,
        limbVZ: 0,
        flutterVal: 0,
        flutterPhase: 0,
        gustNow: 0.29,
      };
      const skSt = createSkeletonWindState(bRig.count);
      const dt = 1 / 60;
      const steps = 1800; // 30 s per wind speed
      let windPhase = 0;
      let maxSwayTop = 0;
      let maxSkelTop = 0;
      let maxTrunkDegSway = 0;
      let maxTrunkDegSkel = 0;
      for (let i = 0; i < steps; i++) {
        windPhase += dt * evalGustPhaseRateCpu(U);
        const gPhase = evalWorldGustPhaseCpu(0, 0, 1, 0, windPhase);
        const gust = evalGustEnvelopeCpu(gPhase, 0.37);
        st = stepTreeBoneCpu(st, rig, gust, 1, 0, U, 0, 0, 1, dt, 0.37 * 6.283);
        stepTreeSkeletonCpu(skSt, packed, {
          windDirX: 1,
          windDirZ: 0,
          windSpeed: U,
          gustTheta: gPhase,
          retention: 1,
          stiffness: sp.stiffness,
          architecture: sp.architecture,
          dt,
        });
        if (i >= 180) {
          const trunkDeg = (Math.hypot(st.trunkBX, st.trunkBZ) * 180) / Math.PI;
          const [tdx, , tdz] = rotateTreeArmDispCpu(0, sp.height, 0, st.trunkBX, st.trunkBZ);
          const [, ,] = rotateTreeArmDispCpu(sp.crownRadius * 0.6, (sp.height - sp.crownBase) * 0.48 * 0.45, 0, st.limbBX * 0.6, 0);
          const swayTop = Math.hypot(tdx, tdz) * 0.72 + sp.crownRadius * 0.28 * Math.abs(st.limbBX);
          const skTrunkDeg = (Math.hypot(skSt.cumOmegaX[topTrunkIdx], skSt.cumOmegaZ[topTrunkIdx]) * 180) / Math.PI;
          const skelTop = Math.hypot(skSt.tailDispX[topBoneIdx], skSt.tailDispZ[topBoneIdx]);
          if (trunkDeg > maxTrunkDegSway) maxTrunkDegSway = trunkDeg;
          if (swayTop > maxSwayTop) maxSwayTop = swayTop;
          if (skTrunkDeg > maxTrunkDegSkel) maxTrunkDegSkel = skTrunkDeg;
          if (skelTop > maxSkelTop) maxSkelTop = skelTop;
        }
      }

      assert.ok(maxSwayTop > prevSwayTop * 1.08, `${name} sway top disp did not grow cleanly at U=${U}: ${prevSwayTop.toFixed(3)} -> ${maxSwayTop.toFixed(3)}`);
      assert.ok(maxSkelTop > prevSkelTop * 1.08, `${name} skel top disp did not grow cleanly at U=${U}: ${prevSkelTop.toFixed(3)} -> ${maxSkelTop.toFixed(3)}`);
      prevSwayTop = maxSwayTop;
      prevSkelTop = maxSkelTop;

      if (name === "Oak" && U <= 16) {
        assert.ok(maxTrunkDegSway < 1.8, `Oak sway trunk lean at U=${U} too high: ${maxTrunkDegSway.toFixed(2)}°`);
        assert.ok(maxTrunkDegSkel < 1.8, `Oak skel trunk lean at U=${U} too high: ${maxTrunkDegSkel.toFixed(2)}°`);
        if (U === 12) {
          oak10Sway = maxSwayTop;
          oak10Skel = maxSkelTop;
        }
        if (U === 16) {
          oak16Sway = maxSwayTop;
          oak16Skel = maxSkelTop;
        }
      }
    }

    if (name === "Oak") {
      assert.ok(oak10Sway >= 0.08 && oak10Sway <= 0.45, `Oak 12 m/s sway top disp=${oak10Sway.toFixed(3)} m out of range`);
      assert.ok(oak10Skel >= 0.1 && oak10Skel <= 0.55, `Oak 12 m/s skel top disp=${oak10Skel.toFixed(3)} m out of range`);
      assert.ok(oak16Sway >= 0.2 && oak16Sway <= 0.75, `Oak 16 m/s sway top disp=${oak16Sway.toFixed(3)} m out of range`);
      assert.ok(oak16Skel >= 0.25 && oak16Skel <= 0.85, `Oak 16 m/s skel top disp=${oak16Skel.toFixed(3)} m out of range`);
    }
  }

  // Height profile at U_10 = 10 m/s: a 4 m sapling receives noticeably less wind than an 18 m crown.
  assert.ok(evalWindHeightProfileCpu(4 * 0.65) < 0.8 * evalWindHeightProfileCpu(18 * 0.65));
  assert.ok(Math.abs(evalWindHeightProfileCpu(10) - 1.0) < 1e-6);
});

test("promoted slot allocator is deterministic, collision-free above 64 trees, and blends smoothly over 0.30 s", () => {
  const SLOTS = 64;
  const N = 100;
  const cx = new Float32Array(N);
  const cy = new Float32Array(N);
  const cz = new Float32Array(N);
  const radius = new Float32Array(N).fill(4);
  const heightScale = new Float32Array(N).fill(1);
  // Place all 100 trees within 42 m (rings at 10..39 m, including IDs spaced by 15 and 30).
  for (let i = 0; i < N; i++) {
    const r = 10 + (i * 29) / (N - 1);
    const a = i * 2.39996;
    cx[i] = Math.cos(a) * r;
    cy[i] = 6;
    cz[i] = Math.sin(a) * r;
  }
  const alloc = createPromotedSlotAllocator(SLOTS, N);
  const bounds = { cx, cy, cz, radius, heightScale };

  // First frame initializes the 64 nearest trees immediately with zero collisions.
  alloc.update(bounds, { camX: 0, camY: 2, camZ: 0, dt: 0, instant: true });
  const initialOwners = Array.from(alloc.slotOwner);
  const uniqueInitial = new Set(initialOwners.filter((id) => id >= 0));
  assert.equal(uniqueInitial.size, SLOTS);
  for (let i = 0; i < SLOTS; i++) {
    assert.ok(alloc.treeSlot[i] >= 0, `nearest tree ${i} should hold a slot`);
    assert.equal(alloc.slotBlend[alloc.treeSlot[i]], 1);
  }
  for (let i = SLOTS; i < N; i++) {
    assert.equal(alloc.treeSlot[i], -1, `farther tree ${i} (>64th) must stay ambient`);
  }

  // With a still camera across 120 frames, every single slot owner remains identical on every frame.
  for (let f = 0; f < 120; f++) {
    alloc.update(bounds, { camX: 0, camY: 2, camZ: 0, dt: 1 / 60, instant: false });
    for (let s = 0; s < SLOTS; s++) {
      assert.equal(alloc.slotOwner[s], initialOwners[s], `slot ${s} changed owner on still frame ${f}`);
      assert.equal(alloc.slotBlend[s], 1);
    }
  }

  // Move tree 99 right next to the camera to force promotion and verify ~0.30 s smooth ramp.
  cx[99] = 1.0;
  cz[99] = 1.0;
  let promotedFrame = -1;
  let maxBlendStep = 0;
  let prevBlend99 = 0;
  for (let f = 0; f < 45; f++) {
    alloc.update(bounds, { camX: 0, camY: 2, camZ: 0, dt: 1 / 60, instant: false });
    const s99 = alloc.treeSlot[99];
    const b99 = s99 >= 0 ? alloc.slotBlend[s99] : 0;
    if (s99 >= 0 && promotedFrame < 0) promotedFrame = f;
    maxBlendStep = Math.max(maxBlendStep, Math.abs(b99 - prevBlend99));
    prevBlend99 = b99;
  }
  assert.ok(promotedFrame >= 0, "newly approached tree 99 claimed a freed slot once demoted tree faded out");
  assert.ok(prevBlend99 > 0.9, `newly promoted tree 99 finished ramping up (got ${prevBlend99.toFixed(2)})`);
  assert.ok(maxBlendStep <= (1 / 60 / 0.3) * 1.8, `promotion blend jumped too fast in one frame: ${maxBlendStep}`);
});
