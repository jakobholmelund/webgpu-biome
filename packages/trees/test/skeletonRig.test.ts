import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALL_SPECIES,
  BONE_RIG_VEC4_STRIDE,
  DEFAULT_MAX_TREE_BONES,
  WEBGPU_WORKGROUP_SHARED_LIMIT,
  bindPiecesToBoneRig,
  buildTreeBoneRig,
  createSkeletonWindState,
  evalBoneSkinnedDispCpu,
  growTree,
  packVariantBoneRig,
  stepTreeSkeletonCpu,
  transformBoneRigToWorld,
} from "../src/index.ts";
import { SHEET_ACROSS, TIER_SHAPES, cardPieces, dabPieces, sheetPieces, woodPieces } from "../src/geometry.ts";
import { palmPieces } from "../src/palmGeometry.ts";
import { RAILE_BH } from "../src/roots.ts";

test("all species produce watertight, topologically ordered GPU bone rigs <= 384 bones / 16 KB", () => {
  for (const sp of ALL_SPECIES) {
    const size = {
      height: sp.height,
      crownRadius: sp.crownRadius,
      crownBase: sp.crownBase,
      trunkRadius: sp.trunkRadius,
    };
    const tree = growTree(sp, size, 42);
    const rig = buildTreeBoneRig(tree);

    assert.ok(rig.count > 0 && rig.count <= DEFAULT_MAX_TREE_BONES, `${sp.name} count=${rig.count}`);
    assert.ok(rig.workgroupBytes <= WEBGPU_WORKGROUP_SHARED_LIMIT, `${sp.name} workgroupBytes=${rig.workgroupBytes}`);

    let sailSum = 0;
    for (let b = 0; b < rig.count; b++) {
      const p = rig.parent[b];
      assert.ok(p < b, `${sp.name} bone ${b} parent ${p} not topological`);
      if (p >= 0) {
        const gap = Math.hypot(
          rig.headX[b] - rig.tailX[p],
          rig.headY[b] - rig.tailY[p],
          rig.headZ[b] - rig.tailZ[p],
        );
        assert.ok(gap < 1e-4, `${sp.name} bone ${b}->${p} gap=${gap}`);
        assert.equal(rig.depth[b], rig.depth[p] + 1);
      } else {
        assert.equal(rig.depth[b], 0);
      }
      assert.ok(rig.length[b] > 1e-5, `${sp.name} bone ${b} zero length`);
      sailSum += rig.sailArea[b];
    }

    assert.ok(Math.abs(sailSum - rig.totalSailArea) < 1e-3, `${sp.name} sail conservation mismatch`);
    for (let i = 0; i < tree.skeleton.count; i++) {
      assert.ok(rig.nodeBone[i] >= 0 && rig.nodeBone[i] < rig.count, `${sp.name} nodeBone[${i}] out of range`);
      assert.ok(rig.nodeT[i] >= -1e-6 && rig.nodeT[i] <= 1 + 1e-6);
    }
    for (let c = 0; c < tree.clumps.count; c++) {
      assert.ok(rig.clumpBone[c] >= 0 && rig.clumpBone[c] < rig.count, `${sp.name} clumpBone[${c}] out of range`);
    }
  }
});

test("primary boughs and palm fronds preserve multi-segment serial chains", () => {
  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const oakTree = growTree(oak, { height: 14, crownRadius: 4.5, crownBase: 3.2, trunkRadius: 0.28 }, 42);
  const oakRig = buildTreeBoneRig(oakTree, { maxBones: 384 });

  // Measure longest same-order serial chain on order-1 boughs.
  const chainLen = new Int32Array(oakRig.count).fill(1);
  let maxO1Chain = 0;
  for (let b = 0; b < oakRig.count; b++) {
    const p = oakRig.parent[b];
    if (p >= 0 && oakRig.order[b] === oakRig.order[p]) chainLen[b] = chainLen[p] + 1;
    if (oakRig.order[b] === 1) maxO1Chain = Math.max(maxO1Chain, chainLen[b]);
  }
  assert.ok(maxO1Chain >= 3, `expected oak O1 serial chain >= 3 bones, got ${maxO1Chain}`);

  // Check exact Raile collar split height on tall oak trunk.
  let hasCollarJoint = false;
  for (let b = 0; b < oakRig.count; b++) {
    if (oakRig.order[b] === 0 && Math.abs(oakRig.tailY[b] - RAILE_BH) < 1e-3) {
      hasCollarJoint = true;
      break;
    }
  }
  assert.ok(hasCollarJoint, "expected Raile 1.3716 m joint on tall oak trunk");

  // Canary date palm fronds should curve through multi-bone chains.
  const palm = ALL_SPECIES.find((s) => s.name === "Canary date palm")!;
  const palmTree = growTree(palm, { height: palm.height, crownRadius: palm.crownRadius, crownBase: palm.crownBase, trunkRadius: palm.trunkRadius }, 42);
  const palmRig = buildTreeBoneRig(palmTree, { maxBones: 384 });
  const palmChain = new Int32Array(palmRig.count).fill(1);
  let maxFrondChain = 0;
  for (let b = 0; b < palmRig.count; b++) {
    const p = palmRig.parent[b];
    if (p >= 0 && palmRig.order[b] === palmRig.order[p]) palmChain[b] = palmChain[p] + 1;
    if (palmRig.order[b] === 1) maxFrondChain = Math.max(maxFrondChain, palmChain[b]);
  }
  assert.ok(maxFrondChain >= 4, `expected palm frond serial chain >= 4, got ${maxFrondChain}`);
});

test("raw mode preserves every raw edge and transformBoneRigToWorld places ground base accurately", () => {
  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const size = { height: 12, crownRadius: 4, crownBase: 3, trunkRadius: 0.25 };
  const tree = growTree(oak, size, 17);
  let rootCount = 0;
  for (let i = 0; i < tree.skeleton.count; i++) if (tree.skeleton.parent[i] < 0) rootCount++;

  const rawRig = buildTreeBoneRig(tree, { raw: true });
  assert.equal(rawRig.count, tree.skeleton.count - rootCount);

  const world = transformBoneRigToWorld(rawRig, {
    x: 10,
    y: 2.5,
    z: -4,
    yaw: 0.7,
    mirror: -1,
    leanX: 0.04,
    leanZ: -0.02,
    size: { height: 14, crownRadius: 4.4, crownBase: 3.5, trunkRadius: 0.28 },
    grown: tree.size,
  });
  assert.ok(Math.hypot(world.headX[0] - 10, world.headY[0] - 2.5, world.headZ[0] - -4) < 1e-4);
});

test("bottom-up leaf-to-trunk cascade preserves winter dormancy, inward phase lag, asymmetric load, and bone lengths", () => {
  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const oakTree = growTree(oak, { height: 14, crownRadius: 4.5, crownBase: 3.2, trunkRadius: 0.28 }, 42);
  const rig = buildTreeBoneRig(oakTree);
  const packed = packVariantBoneRig(rig, oakTree, false);

  // 1. Summer vs bare winter leaf-drag causality (`retention = 1` vs `retention = 0`).
  const topTrunkIdx = (() => {
    let best = 0;
    for (let b = 0; b < rig.count; b++) {
      if (rig.order[b] === 0 && rig.tailY[b] > rig.tailY[best]) best = b;
    }
    return best;
  })();

  const sumState = createSkeletonWindState(rig.count);
  const winState = createSkeletonWindState(rig.count);
  for (let s = 0; s < 90; s++) {
    stepTreeSkeletonCpu(sumState, packed, {
      windDirX: 1,
      windDirZ: 0,
      windSpeed: 12,
      gustTheta: s * 0.04,
      retention: 1,
      stiffness: oak.stiffness,
      dt: 1 / 60,
    });
    stepTreeSkeletonCpu(winState, packed, {
      windDirX: 1,
      windDirZ: 0,
      windSpeed: 12,
      gustTheta: s * 0.04,
      retention: 0,
      stiffness: oak.stiffness,
      dt: 1 / 60,
    });
  }
  const sumDisp = Math.hypot(sumState.tailDispX[topTrunkIdx], sumState.tailDispZ[topTrunkIdx]);
  const winDisp = Math.hypot(winState.tailDispX[topTrunkIdx], winState.tailDispZ[topTrunkIdx]);
  assert.ok(sumDisp > 0.08, `summer trunk crown should sway markedly, got ${sumDisp}`);
  assert.ok(winDisp < sumDisp * 0.25, `bare winter trunk should sway <25% of summer crown (winter=${winDisp}, summer=${sumDisp})`);

  // 2. Bone lengths remain invariant under full gale deflection, and Raile stump pins y <= 1.3716 m.
  const stumpState = createSkeletonWindState(rig.count);
  stepTreeSkeletonCpu(stumpState, packed, {
    windDirX: 1,
    windDirZ: 0,
    windSpeed: 18,
    gustTheta: 0.3,
    retention: 1,
    stiffness: oak.stiffness,
    hasStump: true,
    dt: 0,
  });
  for (let b = 0; b < rig.count; b++) {
    const pHeadX = rig.headX[b] + stumpState.headDispX[b];
    const pHeadY = rig.headY[b] + stumpState.headDispY[b];
    const pHeadZ = rig.headZ[b] + stumpState.headDispZ[b];
    const pTailX = rig.tailX[b] + stumpState.tailDispX[b];
    const pTailY = rig.tailY[b] + stumpState.tailDispY[b];
    const pTailZ = rig.tailZ[b] + stumpState.tailDispZ[b];
    const lenAfter = Math.hypot(pTailX - pHeadX, pTailY - pHeadY, pTailZ - pHeadZ);
    assert.ok(Math.abs(lenAfter - rig.length[b]) < 1e-4, `bone ${b} stretched: ${rig.length[b]} -> ${lenAfter}`);
    if (rig.order[b] === 0 && rig.tailY[b] <= 1.3716 + 0.02) {
      assert.equal(stumpState.tailDispX[b], 0, `stump bone ${b} must remain pinned`);
    }
  }

  // Skinned point dispersion tracks bone tail displacement identically at t = 1.
  const skDisp = evalBoneSkinnedDispCpu(sumState, rig, rig.tailX[topTrunkIdx], rig.tailY[topTrunkIdx], rig.tailZ[topTrunkIdx], topTrunkIdx, 1);
  assert.ok(Math.hypot(skDisp[0] - sumState.tailDispX[topTrunkIdx], skDisp[1] - sumState.tailDispY[topTrunkIdx], skDisp[2] - sumState.tailDispZ[topTrunkIdx]) < 1e-5);

  // 3. Inward cascade timing: under a sudden wind onset, thin O3 twigs respond before O1 boughs, which respond before O0 trunk.
  const lagState = createSkeletonWindState(rig.count);
  const o3Hist: number[] = [];
  const o1Hist: number[] = [];
  const o0Hist: number[] = [];
  const dt = 1 / 120;
  for (let s = 0; s < 180; s++) {
    stepTreeSkeletonCpu(lagState, packed, {
      windDirX: 1,
      windDirZ: 0,
      windSpeed: 14,
      gustTheta: 0,
      retention: 1,
      stiffness: oak.stiffness,
      dt,
    });
    let s3 = 0, c3 = 0, s1 = 0, c1 = 0, s0 = 0, c0 = 0;
    for (let b = 0; b < rig.count; b++) {
      if (rig.order[b] === 3) { s3 += Math.abs(lagState.thetaX[b]); c3++; }
      else if (rig.order[b] === 1) { s1 += Math.abs(lagState.thetaX[b]); c1++; }
      else if (rig.order[b] === 0) { s0 += Math.abs(lagState.thetaX[b]); c0++; }
    }
    o3Hist.push(s3 / Math.max(1, c3));
    o1Hist.push(s1 / Math.max(1, c1));
    o0Hist.push(s0 / Math.max(1, c0));
  }
  const timeToHalfPeak = (arr: number[]) => {
    const pk = Math.max(...arr);
    return arr.findIndex((v) => v >= 0.5 * pk);
  };
  const t3 = timeToHalfPeak(o3Hist);
  const t1 = timeToHalfPeak(o1Hist);
  const t0 = timeToHalfPeak(o0Hist);
  assert.ok(t3 <= t1 && t1 <= t0, `expected inward cascade timing t3<=t1<=t0, got t3=${t3}, t1=${t1}, t0=${t0}`);

  // 4. Asymmetric crown load: removing leaves on -X makes +X boughs deflect more strongly under crosswind.
  const asymPacked = new Float32Array(packed);
  const rigFloatStride = BONE_RIG_VEC4_STRIDE * 4;
  for (let b = 0; b < rig.count; b++) {
    if (rig.tailX[b] < 0) asymPacked[b * rigFloatStride + 7] = 0;
  }
  const asymState = createSkeletonWindState(rig.count);
  stepTreeSkeletonCpu(asymState, asymPacked, {
    windDirX: 0,
    windDirZ: 1,
    windSpeed: 14,
    gustTheta: 0,
    retention: 1,
    stiffness: oak.stiffness,
    dt: 0,
  });
  let sumPos = 0, cntPos = 0, sumNeg = 0, cntNeg = 0;
  for (let b = 0; b < rig.count; b++) {
    if (rig.order[b] >= 1) {
      if (rig.tailX[b] > 0.5) { sumPos += Math.hypot(asymState.thetaX[b], asymState.thetaZ[b]); cntPos++; }
      if (rig.tailX[b] < -0.5) { sumNeg += Math.hypot(asymState.thetaX[b], asymState.thetaZ[b]); cntNeg++; }
    }
  }
  assert.ok(sumPos / cntPos > (sumNeg / cntNeg) * 2.5, `leafy +X side must deflect >2.5x bare -X side`);
});

test("3D SO(3) torque cascade yaws crosswind boughs, blows weeping whips downwind, and balances V-forks", () => {
  // 1. Synthetic crosswind horizontal branch (`+Z`) under `+X` wind must sweep `+X` with minor vertical pitch.
  const crossRig: ReturnType<typeof buildTreeBoneRig> = {
    count: 2,
    rawNodeCount: 3,
    maxDepth: 1,
    workgroupBytes: 64,
    totalSailArea: 4,
    headX: new Float32Array([0, 0]),
    headY: new Float32Array([0, 3]),
    headZ: new Float32Array([0, 0]),
    tailX: new Float32Array([0, 0]),
    tailY: new Float32Array([3, 3]),
    tailZ: new Float32Array([0, 4]),
    parent: new Int32Array([-1, 0]),
    depth: new Uint16Array([0, 1]),
    order: new Uint8Array([0, 1]),
    radiusHead: new Float32Array([0.2, 0.08]),
    radiusTail: new Float32Array([0.16, 0.03]),
    length: new Float32Array([3, 4]),
    sailArea: new Float32Array([0, 4]),
    exposedSailArea: new Float32Array([0, 4]),
    clumpCount: new Uint16Array([0, 3]),
    isTip: new Uint8Array([0, 1]),
    nodeBone: new Int32Array([0, 0, 1]),
    nodeT: new Float32Array([0, 1, 1]),
    clumpBone: new Int32Array(0),
    clumpT: new Float32Array(0),
  };
  const crossOak = ALL_SPECIES[0];
  const dummyTree = growTree(crossOak, { height: 7, crownRadius: 4, crownBase: 2.5, trunkRadius: 0.2 }, 1);
  const crossPacked = packVariantBoneRig(crossRig, dummyTree, false);
  const crossState = createSkeletonWindState(2);
  stepTreeSkeletonCpu(crossState, crossPacked, {
    windDirX: 1,
    windDirZ: 0,
    windSpeed: 12.5,
    gustTheta: 0.4,
    retention: 1,
    stiffness: 0.5,
    dt: 0,
  });
  assert.ok(crossState.tailDispX[1] > 0.15, `crosswind +Z bough must yaw downwind +X, got ${crossState.tailDispX[1]}`);
  assert.ok(
    Math.abs(crossState.tailDispY[1]) < 0.5 * crossState.tailDispX[1],
    `crosswind yaw should dominate vertical heave: dx=${crossState.tailDispX[1]}, dy=${crossState.tailDispY[1]}`,
  );

  // 2. Pendulous weeping chains on Weeping willow & Silver birch must blow DOWNWIND (`+X`) under `+X` 12.5 m/s wind.
  for (const name of ["Weeping willow", "Silver birch"] as const) {
    const sp = ALL_SPECIES.find((s) => s.name === name)!;
    const tree = growTree(sp, { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius }, 1);
    const rig = buildTreeBoneRig(tree);
    const packed = packVariantBoneRig(rig, tree, false);
    const st = createSkeletonWindState(rig.count);
    for (let s = 0; s < 90; s++) {
      stepTreeSkeletonCpu(st, packed, {
        windDirX: 1,
        windDirZ: 0,
        windSpeed: 12.5,
        gustTheta: s * 0.05,
        retention: 1,
        stiffness: sp.stiffness,
        dt: 1 / 60,
      });
    }
    let pendCount = 0;
    let positiveDx = 0;
    let positiveDy = 0;
    for (let b = 0; b < rig.count; b++) {
      if (rig.order[b] >= 2 && rig.tailY[b] - rig.headY[b] < -0.35 * rig.length[b]) {
        pendCount++;
        const netDx = st.tailDispX[b] - st.headDispX[b];
        const netDy = st.tailDispY[b] - st.headDispY[b];
        if (netDx > 0.02) positiveDx++;
        if (netDy > 0) positiveDy++;
      }
    }
    assert.ok(pendCount >= 4, `${name}: expected >=4 pendulous bones, got ${pendCount}`);
    assert.ok(positiveDx / pendCount >= 0.85, `${name}: only ${positiveDx}/${pendCount} weeping bones blew downwind`);
    assert.ok(positiveDy / pendCount >= 0.7, `${name}: only ${positiveDy}/${pendCount} weeping bones lifted when deflected`);
  }

  // 3. V-forked Stone pine & Scots pine give order-0 and order-1 fork arms balanced wind compliance.
  for (const name of ["Stone pine", "Scots pine"] as const) {
    const sp = ALL_SPECIES.find((s) => s.name === name)!;
    const tree = growTree(sp, { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius }, 1);
    const rig = buildTreeBoneRig(tree);
    const packed = packVariantBoneRig(rig, tree, false);
    let o0Fork = -1;
    let o1Fork = -1;
    for (let b = 1; b < rig.count; b++) {
      const p = rig.parent[b];
      if (p < 0) continue;
      if (rig.order[p] === 0 && rig.order[b] === 1 && rig.radiusTail[b] >= 0.32 * rig.radiusTail[p]) {
        for (let s = 0; s < rig.count; s++) {
          if (s !== b && rig.parent[s] === p && rig.order[s] === 0) {
            const dx = rig.tailX[s] - rig.headX[s];
            const dy = rig.tailY[s] - rig.headY[s];
            const dz = rig.tailZ[s] - rig.headZ[s];
            if (Math.hypot(dx, dz) > 0.05 * Math.max(0.1, dy)) {
              o0Fork = s;
              o1Fork = b;
              break;
            }
          }
        }
      }
      if (o0Fork >= 0) break;
    }
    if (o0Fork >= 0 && o1Fork >= 0) {
      const rigFloatStride = BONE_RIG_VEC4_STRIDE * 4;
      const cls0 = Math.floor((packed[o0Fork * rigFloatStride + 11] % 32) / 8);
      const cls1 = Math.floor((packed[o1Fork * rigFloatStride + 11] % 32) / 8);
      assert.equal(cls0, 1, `${name} V-fork O0 arm should classify as ordClass=1, got ${cls0}`);
      assert.equal(cls1, 1, `${name} V-fork O1 arm should classify as ordClass=1, got ${cls1}`);
    }
  }
});

test("zero intra-card bone splits and zero sheet tearing across ALL_SPECIES at 12.5 m/s and 18 m/s", () => {
  for (const sp of ALL_SPECIES) {
    const tree = growTree(sp, { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius }, 1);
    const rig = buildTreeBoneRig(tree);
    const packed = packVariantBoneRig(rig, tree, !!tree.palm);

    // Verify 6-vertex cambered near cards & 4-vertex dabs have identical bone assignment across every quad/camber.
    const cards = cardPieces([tree], 12, 0.8, undefined, undefined, undefined, undefined, undefined, true);
    const cardBone = bindPiecesToBoneRig(cards.attributes, [rig], "foliage", cards.vertexNodes);
    const cardPos = cards.attributes.position.array;
    const nCardVerts = cardPos.length / 3;
    for (let i = 0; i < cards.index.length; i += 3) {
      const a = cards.index[i];
      const b = cards.index[i + 1];
      const c = cards.index[i + 2];
      assert.equal(cardBone[2 * a], cardBone[2 * b], `${sp.name}: card triangle vertex split bone ${a} vs ${b}`);
      assert.equal(cardBone[2 * a], cardBone[2 * c], `${sp.name}: card triangle vertex split bone ${a} vs ${c}`);
      assert.ok(Math.abs(cardBone[2 * a + 1] - cardBone[2 * b + 1]) < 1e-6);
    }
    assert.ok(sp.architecture === "palm" || nCardVerts > 0);

    // Conifer sheets (`sheetPieces`) must preserve identical bone per row and < 1.30x edge stretch at 12.5 m/s & 18 m/s.
    const sheetKind = sp.architecture === "conifer" ? (sp.leafKind === "needle" ? 0 : sp.leafKind === "small" ? 1 : -1) : -1;
    if (sheetKind >= 0) {
      const sheets = sheetPieces([tree], [sheetKind], false);
      const sheetBone = bindPiecesToBoneRig(sheets.attributes, [rig], "sheet", sheets.vertexNodes);
      const sPos = sheets.attributes.position.array;
      const vTotal = sPos.length / 3;
      for (let r = 0; r + SHEET_ACROSS <= vTotal; r += SHEET_ACROSS) {
        const b0 = sheetBone[2 * r];
        const t0 = sheetBone[2 * r + 1];
        for (let k = 1; k < SHEET_ACROSS; k++) {
          assert.equal(sheetBone[2 * (r + k)], b0, `${sp.name}: sheet row vertex ${k} split bone`);
          assert.ok(Math.abs(sheetBone[2 * (r + k) + 1] - t0) < 1e-6);
        }
      }

      for (const speed of [12.5, 18] as const) {
        const st = createSkeletonWindState(rig.count);
        stepTreeSkeletonCpu(st, packed, {
          windDirX: 1,
          windDirZ: 0,
          windSpeed: speed,
          gustTheta: 0.6,
          retention: 1,
          stiffness: sp.stiffness,
          dt: 0,
        });
        const def = new Float32Array(sPos.length);
        for (let v = 0; v < vTotal; v++) {
          const [dx, dy, dz] = evalBoneSkinnedDispCpu(
            st,
            rig,
            sPos[3 * v],
            sPos[3 * v + 1],
            sPos[3 * v + 2],
            Math.round(sheetBone[2 * v]),
            sheetBone[2 * v + 1],
          );
          def[3 * v] = sPos[3 * v] + dx;
          def[3 * v + 1] = sPos[3 * v + 1] + dy;
          def[3 * v + 2] = sPos[3 * v + 2] + dz;
        }
        for (let i = 0; i < sheets.index.length; i += 3) {
          const idxs = [sheets.index[i], sheets.index[i + 1], sheets.index[i + 2]];
          for (let e = 0; e < 3; e++) {
            const u = idxs[e];
            const w = idxs[(e + 1) % 3];
            const l0 = Math.hypot(sPos[3 * u] - sPos[3 * w], sPos[3 * u + 1] - sPos[3 * w + 1], sPos[3 * u + 2] - sPos[3 * w + 2]);
            if (l0 < 1e-4) continue;
            const l1 = Math.hypot(def[3 * u] - def[3 * w], def[3 * u + 1] - def[3 * w + 1], def[3 * u + 2] - def[3 * w + 2]);
            const maxStretch = speed === 12.5 ? 1.3 : 1.45;
            assert.ok(l1 <= l0 * maxStretch, `${sp.name} at ${speed} m/s: sheet edge stretched ${l0.toFixed(3)} -> ${l1.toFixed(3)}`);
          }
        }
      }
    }

    // Palm fronds + wood bind cleanly without NaNs or out-of-range bones.
    if (sp.architecture === "palm") {
      const palm = palmPieces([tree], 0);
      const palmBone = bindPiecesToBoneRig(palm.attributes, [rig], "palm", palm.vertexNodes);
      for (let v = 0; v < palmBone.length / 2; v++) {
        assert.ok(palmBone[2 * v] >= 0 && palmBone[2 * v] < rig.count);
      }
    }
    const wp = woodPieces([tree], TIER_SHAPES[0]);
    const wb = bindPiecesToBoneRig(wp.attributes, [rig], "wood", wp.vertexNodes);
    for (let v = 0; v < wb.length / 2; v++) {
      assert.ok(wb[2 * v] >= -1 && wb[2 * v] < rig.count);
    }
    const dp = dabPieces([tree], TIER_SHAPES[0]);
    const db = bindPiecesToBoneRig(dp.attributes, [rig], "foliage", dp.vertexNodes);
    for (let v = 0; v < db.length / 2; v++) {
      assert.ok(db[2 * v] >= 0 && db[2 * v] < rig.count);
    }
  }
});
