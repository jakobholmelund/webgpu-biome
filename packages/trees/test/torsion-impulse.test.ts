import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALL_SPECIES,
  BONE_RIG_VEC4_STRIDE,
  buildTreeBoneRig,
  createSkeletonWindState,
  growTree,
  packVariantBoneRig,
  packWindForces,
  stepTreeSkeletonCpu,
  type GrownTree,
} from "../src/index.ts";
import { evalBoneContactForcesCpu, evalLocalForcesCpu, type WindForce } from "../src/wind.ts";

function makeLimbTestTree(clumpPositions: readonly [number, number, number][]): GrownTree {
  const count = 3;
  const x = new Float32Array([0, 0, 4]);
  const y = new Float32Array([0, 3, 3]);
  const z = new Float32Array([0, 0, 0]);
  const radius = new Float32Array([0.24, 0.18, 0.06]);
  const parent = new Int32Array([-1, 0, 1]);
  const order = new Uint8Array([0, 0, 1]);
  const limb = new Int32Array([0, 0, 2]);
  const along = new Float32Array([0, 3, 7]);

  const clCount = clumpPositions.length;
  const cx = new Float32Array(clCount);
  const cy = new Float32Array(clCount);
  const cz = new Float32Array(clCount);
  const cr = new Float32Array(clCount).fill(0.9);
  const nx = new Float32Array(clCount).fill(0);
  const ny = new Float32Array(clCount).fill(1);
  const nz = new Float32Array(clCount).fill(0);
  const node = new Int32Array(clCount).fill(2);
  const depth = new Float32Array(clCount).fill(0);
  const tx = new Float32Array(clCount).fill(1);
  const ty = new Float32Array(clCount).fill(0);
  const tz = new Float32Array(clCount).fill(0);

  for (let i = 0; i < clCount; i++) {
    cx[i] = clumpPositions[i][0];
    cy[i] = clumpPositions[i][1];
    cz[i] = clumpPositions[i][2];
  }

  return {
    size: { height: 7, crownRadius: 4.5, crownBase: 2.5, trunkRadius: 0.24 },
    skeleton: { count, x, y, z, radius, parent, order, limb, along },
    clumps: { count: clCount, x: cx, y: cy, z: cz, radius: cr, nx, ny, nz, node, depth, tx, ty, tz },
  };
}

test("packWindForces and evalBoneContactForcesCpu handle 3D capsule and impulse forces cleanly", () => {
  const forces: WindForce[] = [
    { kind: "capsule", x: 1, y: 2, z: 3, radius: 2, height: 4, strength: 10 },
    { kind: "impulse", x: 5, y: 6, z: 7, radius: 3, strength: 8, dirX: 0, dirY: 3, dirZ: 4 },
  ];

  const buf = new Float32Array(16);
  const n = packWindForces(forces, buf);
  assert.equal(n, 2);

  // Capsule encoding: kindCode = 3, [base+4] = height, [base+5] = 0
  assert.equal(buf[4], 4);
  assert.equal(buf[5], 0);
  assert.equal(buf[7], 3);

  // Impulse encoding: normalized (0, 0.6, 0.8), kindCode = 4 + 0.6 * 0.4 = 4.24
  assert.ok(Math.abs(buf[12] - 0) < 1e-6);
  assert.ok(Math.abs(buf[13] - 0.8) < 1e-6);
  const decodedUy = Math.max(-1, Math.min(1, (buf[15] - 4) / 0.4));
  assert.ok(Math.abs(decodedUy - 0.6) < 1e-5);

  // 2D evalLocalForcesCpu ignores capsule and impulse forces
  const f2d = evalLocalForcesCpu(1.5, 3, forces);
  assert.equal(f2d.fx, 0);
  assert.equal(f2d.fz, 0);
  assert.equal(f2d.weight, 0);

  // Capsule pushes radially outward from vertical segment [y=2 .. y=6]
  const capMid = evalBoneContactForcesCpu(2, 4, 3, forces);
  assert.ok(capMid.fx > 4, `expected +X radial push inside capsule, got ${capMid.fx}`);
  assert.ok(Math.abs(capMid.fy) < 1e-6, `expected zero vertical push along capsule side, got ${capMid.fy}`);
  assert.ok(Math.abs(capMid.fz) < 1e-6);

  const capOut = evalBoneContactForcesCpu(2, 9, 3, forces);
  assert.deepEqual(capOut, { fx: 0, fy: 0, fz: 0 });

  // Impulse pushes along normalized 3D direction (0, 0.6, 0.8)
  const impHit = evalBoneContactForcesCpu(5, 6, 7, forces);
  assert.ok(Math.abs(impHit.fx) < 1e-6);
  assert.ok(Math.abs(impHit.fy - 8 * 0.6) < 1e-5);
  assert.ok(Math.abs(impHit.fz - 8 * 0.8) < 1e-5);
});

test("symmetric clumps yield negligible axial twist while +Z asymmetric clumps twist +X limb with invariant bone lengths and winter dormancy", () => {
  assert.equal(BONE_RIG_VEC4_STRIDE, 4);

  // Symmetric clumps around +X limb (one at +Z, one at -Z)
  const symTree = makeLimbTestTree([
    [2, 3, 1.2],
    [2, 3, -1.2],
  ]);
  const symRig = buildTreeBoneRig(symTree, { raw: true });
  assert.ok(Math.abs(symRig.cpOffZ[1]) < 1e-5, `symmetric cpOffZ expected ~0, got ${symRig.cpOffZ[1]}`);
  const symPacked = packVariantBoneRig(symRig, symTree, false);
  const symState = createSkeletonWindState(symRig.count);
  stepTreeSkeletonCpu(symState, symPacked, {
    windDirX: 1,
    windDirZ: 0,
    windSpeed: 16,
    gustTheta: -0.25,
    retention: 1,
    stiffness: 0.2,
    dt: 0,
  });
  assert.ok(Math.abs(symState.thTwist[1]) < 1e-4, `symmetric clumps twist expected <1e-4, got ${symState.thTwist[1]}`);

  // Asymmetric clumps on +Z off +X limb (and verify perpendicular clamp at 1.8 m)
  const asymTree = makeLimbTestTree([
    [2, 3, 5.0],
    [2, 3, 5.0],
  ]);
  const asymRig = buildTreeBoneRig(asymTree, { raw: true });
  assert.ok(asymRig.cpOffZ[1] > 1.5 && asymRig.cpOffZ[1] <= 1.8 + 1e-4, `clamped cpOffZ=${asymRig.cpOffZ[1]}`);
  const asymPacked = packVariantBoneRig(asymRig, asymTree, false);

  const summerState = createSkeletonWindState(asymRig.count);
  for (let s = 0; s < 60; s++) {
    stepTreeSkeletonCpu(summerState, asymPacked, {
      windDirX: 1,
      windDirZ: 0,
      windSpeed: 16,
      gustTheta: -0.25,
      retention: 1,
      stiffness: 0.2,
      dt: 1 / 60,
    });
  }
  assert.ok(
    Math.abs(summerState.thTwist[1]) > 5e-4,
    `expected clear non-zero torsional twist on +Z asymmetric limb, got ${summerState.thTwist[1]}`,
  );

  // Verify exact bone length preservation under torsion + bending
  for (let b = 0; b < asymRig.count; b++) {
    const hx = asymRig.headX[b] + summerState.headDispX[b];
    const hy = asymRig.headY[b] + summerState.headDispY[b];
    const hz = asymRig.headZ[b] + summerState.headDispZ[b];
    const tx = asymRig.tailX[b] + summerState.tailDispX[b];
    const ty = asymRig.tailY[b] + summerState.tailDispY[b];
    const tz = asymRig.tailZ[b] + summerState.tailDispZ[b];
    const lenAfter = Math.hypot(tx - hx, ty - hy, tz - hz);
    assert.ok(Math.abs(lenAfter - asymRig.length[b]) < 1e-4, `bone ${b} stretched: ${asymRig.length[b]} -> ${lenAfter}`);
  }

  // Winter dormancy (retention = 0): cpVec reverts to 0.5 * bVec, producing zero foliage torsion
  const winterState = createSkeletonWindState(asymRig.count);
  stepTreeSkeletonCpu(winterState, asymPacked, {
    windDirX: 1,
    windDirZ: 0,
    windSpeed: 16,
    gustTheta: -0.25,
    retention: 0,
    stiffness: 0.2,
    dt: 0,
  });
  assert.ok(
    Math.abs(winterState.thTwist[1]) < 1e-4,
    `winter retention=0 must eliminate foliage twist on +X limb, got ${winterState.thTwist[1]}`,
  );
});

test("targeted 3D impulse WindForce deflects hit upper bough >5x more than opposite-side bough", () => {
  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const tree = growTree(oak, { height: 14, crownRadius: 4.5, crownBase: 3.2, trunkRadius: 0.28 }, 42);
  const rig = buildTreeBoneRig(tree);
  const packed = packVariantBoneRig(rig, tree, false, oak.architecture);

  let hitB = -1;
  let maxX = -Infinity;
  for (let b = 0; b < rig.count; b++) {
    if (rig.order[b] >= 1 && rig.tailY[b] > 6.5 && rig.tailX[b] > maxX) {
      maxX = rig.tailX[b];
      hitB = b;
    }
  }
  assert.ok(hitB >= 0, "found upper +X bough");

  const hitMidX = 0.5 * (rig.headX[hitB] + rig.tailX[hitB]);
  const hitMidY = 0.5 * (rig.headY[hitB] + rig.tailY[hitB]);
  const hitMidZ = 0.5 * (rig.headZ[hitB] + rig.tailZ[hitB]);

  let oppB = -1;
  let minX = Infinity;
  for (let b = 0; b < rig.count; b++) {
    if (rig.order[b] >= 1 && rig.tailY[b] > 6.5 && rig.tailX[b] < minX) {
      const mx = 0.5 * (rig.headX[b] + rig.tailX[b]);
      const my = 0.5 * (rig.headY[b] + rig.tailY[b]);
      const mz = 0.5 * (rig.headZ[b] + rig.tailZ[b]);
      if (Math.hypot(mx - hitMidX, my - hitMidY, mz - hitMidZ) > 3.5) {
        minX = rig.tailX[b];
        oppB = b;
      }
    }
  }
  assert.ok(oppB >= 0, "found opposite-side upper bough");

  const origin: readonly [number, number, number] = [10, 1, -5];
  const forces: WindForce[] = [
    {
      kind: "impulse",
      x: origin[0] + hitMidX,
      y: origin[1] + hitMidY,
      z: origin[2] + hitMidZ,
      radius: 1.6,
      strength: 15,
      dirX: 0,
      dirY: 0.4,
      dirZ: 0.9,
    },
  ];

  const st = createSkeletonWindState(rig.count);
  for (let s = 0; s < 45; s++) {
    stepTreeSkeletonCpu(st, packed, {
      windDirX: 1,
      windDirZ: 0,
      windSpeed: 0,
      gustTheta: 0,
      retention: 1,
      stiffness: oak.stiffness,
      architecture: oak.architecture,
      forces,
      treeOrigin: origin,
      dt: 1 / 60,
    });
  }

  const hitDisp = Math.hypot(st.tailDispX[hitB], st.tailDispY[hitB], st.tailDispZ[hitB]);
  const oppDisp = Math.hypot(st.tailDispX[oppB], st.tailDispY[oppB], st.tailDispZ[oppB]);
  assert.ok(hitDisp > 0.05, `expected substantial deflection on hit bough, got ${hitDisp}`);
  assert.ok(
    hitDisp > oppDisp * 5,
    `expected hit bough deflection (${hitDisp.toFixed(4)}) > 5x opposite bough (${oppDisp.toFixed(4)})`,
  );

  // Bone lengths remain invariant under 3D impulse
  for (let b = 0; b < rig.count; b++) {
    const hx = rig.headX[b] + st.headDispX[b];
    const hy = rig.headY[b] + st.headDispY[b];
    const hz = rig.headZ[b] + st.headDispZ[b];
    const tx = rig.tailX[b] + st.tailDispX[b];
    const ty = rig.tailY[b] + st.tailDispY[b];
    const tz = rig.tailZ[b] + st.tailDispZ[b];
    const lenAfter = Math.hypot(tx - hx, ty - hy, tz - hz);
    assert.ok(Math.abs(lenAfter - rig.length[b]) < 1e-4, `bone ${b} stretched under impulse: ${rig.length[b]} -> ${lenAfter}`);
  }
});
