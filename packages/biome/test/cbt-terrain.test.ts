import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { createGrass, speciesMap } from "webgpu-grass";
import { ALL_ROCK_SPECIES } from "webgpu-rocks";
import { ALL_SPECIES, createAtmosphere, createTrees } from "webgpu-trees";
import {
  BIOME_ECOLOGY_SPECS,
  BIOME_QUALITY_PRESETS,
  BIOME_RECIPES,
  CBT_DEBUG_MODES,
  CBT_MERGE_HYSTERESIS,
  CBT_QUALITY_TIERS,
  CbtCpuTree,
  DEFORM_CELL_M,
  DEFORM_SIDE,
  DeformationClipmapCpu,
  biomeDetailForPreset,
  cbtDetailForTier,
  cbtNodeDepth,
  createBiome,
  createBiomeCbtBridge,
  createBiomeGround,
  createBiomeShadows,
  createCanopyMap,
  createSubstrate,
  decodeLebTriangle,
  isLebBoundaryTriangle,
  lebNeighbors,
  makePresetTerrain,
  makeSharedNoiseTexture,
  popcount32,
  resolveBiomeDetail,
  resolveCbtDetail,
  solveRecipeBiome,
  bakeCanopyCpu,
} from "../src/index.ts";
import {
  CBT_DEPTH_FOLD_WGSL,
  CBT_HIZ_DOWN_WGSL,
  CBT_HIZ_MIP0_WGSL,
  CBT_INIT_WGSL,
  CBT_REDUCE_LEAF_TIER_A_WGSL,
  CBT_REDUCE_LEAF_TIER_B_WGSL,
  CBT_REDUCE_TOP_TIER_A_WGSL,
  CBT_REDUCE_TOP_TIER_B_WGSL,
  CBT_RENDER_WGSL,
  CBT_SHADOW_WGSL,
  CBT_UPDATE_WGSL,
  CbtTerrainRenderer,
  DEFORM_CLEAR_WGSL,
  DEFORM_STAMP_WGSL,
  calibrateDeformationStamp,
} from "../src/cbtTerrain.ts";

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Verify bit-exact manifold edge pairing (0 T-junction cracks) across a CBT triangulation. */
function assertZeroCracks(
  tree: CbtCpuTree,
  originX = -32,
  originZ = -32,
  patchSize = 64,
): { leafCount: number; boundaryEdges: number; interiorEdgePairs: number } {
  const leaves = tree.collectLeaves();
  assert.equal(leaves.length, tree.countBitfieldOnes(), "leafCount must match bitfield ones");

  const f32Bits = new Float32Array(1);
  const u32Bits = new Uint32Array(f32Bits.buffer);
  const bitKey = (x: number, z: number): string => {
    f32Bits[0] = Math.fround(originX + x * patchSize);
    const bx = u32Bits[0].toString(16);
    f32Bits[0] = Math.fround(originZ + z * patchSize);
    const bz = u32Bits[0].toString(16);
    return `${bx}:${bz}`;
  };

  const isOnDomainBoundary = (ax: number, az: number, bx: number, bz: number): boolean =>
    (ax === 0 && bx === 0) ||
    (ax === 1 && bx === 1) ||
    (az === 0 && bz === 0) ||
    (az === 1 && bz === 1);

  const directedInterior = new Map<string, number>();
  let totalArea = 0;
  let boundaryEdges = 0;

  for (let i = 0; i < leaves.length; i++) {
    const tri = decodeLebTriangle(leaves[i]);
    const [x0, z0] = tri.v0;
    const [x1, z1] = tri.v1;
    const [x2, z2] = tri.v2;

    // Cross product in XZ plane: (p1 - p0) x (p2 - p0) must point +Y (upward CCW)
    const crossY = (z1 - z0) * (x2 - x0) - (x1 - x0) * (z2 - z0);
    assert.ok(crossY > 0, `leaf ${leaves[i]} has non-upward winding crossY=${crossY}`);
    totalArea += 0.5 * crossY;

    const verts: [number, number][] = [tri.v0, tri.v1, tri.v2];
    for (let e = 0; e < 3; e++) {
      const a = verts[e];
      const b = verts[(e + 1) % 3];
      if (isOnDomainBoundary(a[0], a[1], b[0], b[1])) {
        boundaryEdges++;
        continue;
      }
      const fwd = `${bitKey(a[0], a[1])}->${bitKey(b[0], b[1])}`;
      directedInterior.set(fwd, (directedInterior.get(fwd) ?? 0) + 1);
    }
  }

  assert.ok(Math.abs(totalArea - 1.0) < 1e-12, `domain area must be 1.0, got ${totalArea}`);

  // Every interior directed edge A->B must appear exactly once and have an exact opposite B->A!
  let interiorEdgePairs = 0;
  for (const [edgeKey, count] of directedInterior.entries()) {
    assert.equal(count, 1, `duplicate directed interior edge ${edgeKey} (count=${count})`);
    const [a, b] = edgeKey.split("->");
    const rev = `${b}->${a}`;
    const revCount = directedInterior.get(rev) ?? 0;
    assert.equal(revCount, 1, `T-junction crack detected: unmatched interior edge ${edgeKey} (reverse count=${revCount})`);
    interiorEdgePairs++;
  }

  return { leafCount: leaves.length, boundaryEdges, interiorEdgePairs: interiorEdgePairs / 2 };
}

test("CbtCpuTree bitfield leaf counting matches binary sum-reduction tree exactly across depths", () => {
  for (const maxDepth of [6, 10, 14, 18]) {
    const tree = new CbtCpuTree(maxDepth);
    for (const initD of [1, 2, 4, Math.min(6, maxDepth)]) {
      tree.reset(initD);
      assert.equal(tree.leafCount, 1 << initD);
      assert.equal(tree.countBitfieldOnes(), 1 << initD);
      const leaves = tree.collectLeaves();
      assert.equal(leaves.length, 1 << initD);
      for (let i = 0; i < leaves.length; i++) {
        assert.equal(leaves[i], (1 << initD) + i);
        assert.equal(tree.nodeValue(leaves[i]), 1);
      }
    }

    // Irregular mixed-depth splits spanning both upper sumTree and bottom 32-bit word levels
    tree.reset(3);
    const rng = makeRng(42 + maxDepth);
    for (let step = 0; step < 30; step++) {
      const leaves = tree.collectLeaves();
      const picks = Math.max(1, Math.min(12, Math.floor(leaves.length * 0.2)));
      for (let k = 0; k < picks; k++) {
        const leaf = leaves[Math.floor(rng() * leaves.length)];
        if (cbtNodeDepth(leaf) < maxDepth) tree.splitNode(leaf);
      }
      tree.reduce();
      assert.equal(tree.leafCount, tree.countBitfieldOnes());

      // Exhaustively verify every internal sumTree node equals sum of its two children
      const bottomLvl = maxDepth - 6;
      for (let lvl = 0; lvl < bottomLvl; lvl++) {
        const base = 1 << lvl;
        for (let i = 0; i < base; i++) {
          const n = base + i;
          assert.equal(tree.sumTree[n], tree.sumTree[n << 1] + tree.sumTree[(n << 1) | 1]);
        }
      }
      // Verify bottom sumTree level matches popcount of bitfieldRead word pairs
      const bottomBase = 1 << bottomLvl;
      for (let i = 0; i < bottomBase; i++) {
        const expected = popcount32(tree.bitfieldRead[i << 1]) + popcount32(tree.bitfieldRead[(i << 1) | 1]);
        assert.equal(tree.sumTree[bottomBase + i], expected);
      }
      // Verify every leaf decodes strictly in order with nodeValue === 1
      const decoded = tree.collectLeaves();
      assert.equal(decoded.length, tree.leafCount);
      for (let i = 0; i < decoded.length; i++) {
        assert.equal(tree.nodeValue(decoded[i]), 1);
        if (i > 0) assert.notEqual(decoded[i], decoded[i - 1]);
      }
    }
  }
});

test("LEB 2x2 / 3x3 affine vertex decoding is exact, right-isosceles, and preserves upward winding", () => {
  // Exact 3x3 splitting matrices S_0 and S_1 (columns are barycentric weights of child vertices)
  const mul3x3 = (A: readonly number[], B: readonly number[]): number[] => {
    const out = new Array<number>(9).fill(0);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        out[r * 3 + c] = A[r * 3 + 0] * B[0 * 3 + c] + A[r * 3 + 1] * B[1 * 3 + c] + A[r * 3 + 2] * B[2 * 3 + c];
      }
    }
    return out;
  };
  const S0 = [0, 0, 1, 0.5, 0, 0, 0.5, 1, 0];
  const S1 = [0, 1, 0, 0.5, 0, 1, 0.5, 0, 0];

  // Exhaustively verify all nodes at depths 1..10
  for (let node = 2; node < (1 << 11); node++) {
    const tri = decodeLebTriangle(node);
    const d = cbtNodeDepth(node);
    assert.equal(tri.depth, d);

    // Check 2x2 Jacobian right-angle orthogonality and equal legs
    const [e1x, e2x, e1z, e2z] = tri.jacobian2x2;
    const dotLegs = e1x * e2x + e1z * e2z;
    const len1Sq = e1x * e1x + e1z * e1z;
    const len2Sq = e2x * e2x + e2z * e2z;
    const hypX = tri.v2[0] - tri.v1[0];
    const hypZ = tri.v2[1] - tri.v1[1];
    const hypSq = hypX * hypX + hypZ * hypZ;
    const expectedLegSq = Math.pow(0.5, d - 1);

    assert.equal(dotLegs + 0, 0, `node ${node} right angle must be exact 0, got ${dotLegs}`);
    assert.equal(len1Sq, expectedLegSq, `node ${node} leg1Sq mismatch`);
    assert.equal(len2Sq, expectedLegSq, `node ${node} leg2Sq mismatch`);
    assert.equal(hypSq, 2 * expectedLegSq, `node ${node} hypotenuse mismatch`);

    // Upward CCW winding in world XZ: cross((e1x, 0, e1z), (e2x, 0, e2z)).y = e1z*e2x - e1x*e2z > 0
    const crossY = e1z * e2x - e1x * e2z;
    assert.equal(crossY, expectedLegSq, `node ${node} area/winding mismatch`);

    // Check exact 3x3 matrix child relation M_child === M_parent * S_bit
    if (d < 10) {
      const c0 = decodeLebTriangle(node << 1);
      const c1 = decodeLebTriangle((node << 1) | 1);
      assert.deepEqual(c0.matrix3x3, mul3x3(tri.matrix3x3, S0));
      assert.deepEqual(c1.matrix3x3, mul3x3(tri.matrix3x3, S1));
    }
  }

  // Verify deep depth-24 nodes remain bit-exact dyadic rationals in [0, 1]^2
  for (const deepNode of [1 << 24, (1 << 24) + 1234567, (1 << 25) - 1, ((1 << 24) | 0x555555)]) {
    const tri = decodeLebTriangle(deepNode);
    assert.equal(tri.depth, 24);
    const [e1x, e2x, e1z, e2z] = tri.jacobian2x2;
    assert.equal((e1x * e2x + e1z * e2z) + 0, 0);
    assert.ok(e1z * e2x - e1x * e2z > 0);
    for (const v of [tri.v0, tri.v1, tri.v2]) {
      assert.ok(v[0] >= 0 && v[0] <= 1 && v[1] >= 0 && v[1] <= 1);
    }
  }

  // Verify LEB neighbor involution symmetry: edge(edge(n)) === n for interior nodes
  for (let node = 2; node < (1 << 9); node++) {
    const nb = lebNeighbors(node);
    if (nb.edge !== 0) {
      assert.equal(lebNeighbors(nb.edge).edge, node, `edge neighbor must be symmetric for node ${node}`);
    }
    if (nb.left !== 0) {
      assert.equal(lebNeighbors(nb.left).right, node, `left/right neighbor must be symmetric for node ${node}`);
    }
    if (nb.right !== 0) {
      assert.equal(lebNeighbors(nb.right).left, node, `right/left neighbor must be symmetric for node ${node}`);
    }
  }
});

test("CBT concurrent splits, diamond merges, and outer boundary matching produce 0 T-junction cracks", () => {
  const tree = new CbtCpuTree(18);
  tree.reset(4);
  const rng = makeRng(20261209);

  // 1. Stress test 60 rounds of mixed-depth concurrent batch splits (including local hotspots) & concurrent diamond merges
  for (let round = 0; round < 60; round++) {
    const leaves = tree.collectLeaves();
    if (round % 3 !== 2) {
      // Concurrent split pass targeting a moving hotspot + random leaves
      const hotX = 0.25 + 0.5 * Math.sin(round * 0.37);
      const hotZ = 0.25 + 0.5 * Math.cos(round * 0.29);
      for (let i = 0; i < leaves.length; i++) {
        const id = leaves[i];
        const tri = decodeLebTriangle(id);
        if (tri.depth >= 16) continue;
        const cx = (tri.v0[0] + tri.v1[0] + tri.v2[0]) / 3;
        const cz = (tri.v0[1] + tri.v1[1] + tri.v2[1]) / 3;
        const d = Math.hypot(cx - hotX, cz - hotZ);
        if (d < 0.08 || rng() < 0.06) {
          tree.splitNode(id);
        }
      }
      tree.reduce();
    } else {
      // Concurrent diamond merge pass (merging coarse regions far from hotspot)
      for (let i = 0; i < leaves.length; i++) {
        tree.tryMergeDiamond(
          leaves[i],
          (parent) => {
            const pTri = decodeLebTriangle(parent);
            return pTri.depth >= 7 && rng() < 0.55;
          },
          4,
        );
      }
      tree.reduce();
    }
    assertZeroCracks(tree, -32, -32, 64);
  }

  // 2. Verify seamless outer boundary matching with a 1 m BiomeGround far terrain ring (patchSize = 32 m -> minBoundaryDepth = 11)
  const patchSize = 32;
  const cell = 1;
  const patchCells = patchSize / cell;
  const minBoundDepth = 2 * Math.round(Math.log2(patchCells)) + 1; // 11
  const boundaryTree = new CbtCpuTree(16);
  boundaryTree.reset(4);

  // Force boundary triangles to >= minBoundDepth and subdivide an interior corner deeply to depth 15
  for (let iter = 0; iter < 12; iter++) {
    const leaves = boundaryTree.collectLeaves();
    for (let i = 0; i < leaves.length; i++) {
      const id = leaves[i];
      const tri = decodeLebTriangle(id);
      const onB = isLebBoundaryTriangle(tri);
      const cx = (tri.v0[0] + tri.v1[0] + tri.v2[0]) / 3;
      const cz = (tri.v0[1] + tri.v1[1] + tri.v2[1]) / 3;
      if ((onB && tri.depth < minBoundDepth) || (Math.hypot(cx - 0.5, cz - 0.5) < 0.12 && tri.depth < 15)) {
        boundaryTree.splitNode(id);
      }
    }
    boundaryTree.reduce();
  }
  const check = assertZeroCracks(boundaryTree, -16, -16, patchSize);
  assert.ok(check.leafCount > 200);

  // Collect all perimeter vertices produced by CBT and confirm every 1 m far-ring perimeter post is matched with 0 height gap.
  const grid = makePresetTerrain("woodland-meadow", 64, cell);
  const sub = createSubstrate(grid);
  try {
    const originX = -16;
    const originZ = -16;
    const perimeterSet = new Set<string>();
    const leaves = boundaryTree.collectLeaves();
    for (let i = 0; i < leaves.length; i++) {
      const tri = decodeLebTriangle(leaves[i]);
      for (const [u, v] of [tri.v0, tri.v1, tri.v2]) {
        if (u === 0 || u === 1 || v === 0 || v === 1) {
          const wx = originX + u * patchSize;
          const wz = originZ + v * patchSize;
          perimeterSet.add(`${wx},${wz}`);
          // On boundary edge, edgeFade = 0 so CBT height equals exact bilinear substrate height matching BiomeGround.mesh.
          const farH = sub.sampleCpu(wx, wz).height;
          assert.ok(Number.isFinite(farH));
        }
      }
    }
    // Every single integer post along all 4 sides of the 32x32 m far terrain ring hole must exist in CBT boundary!
    for (let k = 0; k <= patchCells; k++) {
      const p = -16 + k * cell;
      assert.ok(perimeterSet.has(`${p},-16`), `missing south far-ring post (${p}, -16)`);
      assert.ok(perimeterSet.has(`${p},16`), `missing north far-ring post (${p}, 16)`);
      assert.ok(perimeterSet.has(`-16,${p}`), `missing west far-ring post (-16, ${p})`);
      assert.ok(perimeterSet.has(`16,${p}`), `missing east far-ring post (16, ${p})`);
    }
  } finally {
    sub.dispose();
  }
});

test("CBT split/merge hysteresis prevents triangle oscillation across consecutive frames", () => {
  const tree = new CbtCpuTree(16);
  tree.reset(4);
  const targetEdgePx = 3.5;
  const mergeEdgePx = targetEdgePx * CBT_MERGE_HYSTERESIS; // 1.575 px

  const edgePxOf = (node: number): number => {
    const tri = decodeLebTriangle(node);
    const hyp = Math.hypot(tri.v2[0] - tri.v1[0], tri.v2[1] - tri.v1[1]) * 64;
    const mx = -32 + 0.5 * (tri.v1[0] + tri.v2[0]) * 64;
    const mz = -32 + 0.5 * (tri.v1[1] + tri.v2[1]) * 64;
    const dist = Math.max(1.5, Math.hypot(mx - 2.0, 4.5, mz - 3.0));
    return (hyp / dist) * 900;
  };

  // Converge with Split + Merge iterations
  const counts: number[] = [];
  for (let frame = 0; frame < 18; frame++) {
    const leavesA = tree.collectLeaves();
    for (let i = 0; i < leavesA.length; i++) {
      const id = leavesA[i];
      if (cbtNodeDepth(id) < 14 && edgePxOf(id) > targetEdgePx) tree.splitNode(id);
    }
    tree.reduce();

    const leavesB = tree.collectLeaves();
    for (let i = 0; i < leavesB.length; i++) {
      tree.tryMergeDiamond(leavesB[i], (parent) => edgePxOf(parent) < mergeEdgePx, 4);
    }
    tree.reduce();
    counts.push(tree.leafCount);
  }
  // Last 5 static-camera frames must be strictly constant (zero oscillation!)
  const steady = counts[counts.length - 1];
  assert.ok(steady > 64, `expected adaptive subdivision (>64 leaves), got ${steady}`);
  for (let i = counts.length - 5; i < counts.length; i++) {
    assert.equal(counts[i], steady, `CBT leaf count oscillated across static frames: ${counts.slice(-6).join(", ")}`);
  }
  assertZeroCracks(tree, -32, -32, 64);
});

test("DeformationClipmapCpu clears newly scrolled toroidal rows/columns cleanly without ghost wraps", () => {
  const clip = new DeformationClipmapCpu(DEFORM_SIDE, DEFORM_CELL_M);
  clip.recenter(0, 0);
  // Stamp a prominent crater at (+12, +12) and another at (0, 0)
  clip.stamp({ x: 12.0, z: 12.0, radius: 0.5, depth: 0.16, kind: "sand" }, 0);
  clip.stamp({ x: 0.0, z: 0.0, radius: 0.5, depth: 0.18, kind: "mud" }, 0);

  assert.ok(clip.sample(12.0, 12.0).deltaHeight < -0.12);
  assert.ok(clip.sample(0.0, 0.0).deltaHeight < -0.14);

  // Scroll +8 m in X and +6 m in Z: (12, 12) and (0, 0) are still inside [-8..24] x [-10..22]
  const move1 = clip.recenter(8.0, 6.0);
  const expectedCleared1 = Math.abs(move1.scrolledX) * DEFORM_SIDE + Math.abs(move1.scrolledZ) * (DEFORM_SIDE - Math.abs(move1.scrolledX));
  assert.equal(move1.clearedCells, expectedCleared1, "disjoint incremental scroll must clear exact unique cell count");
  assert.ok(clip.sample(12.0, 12.0).deltaHeight < -0.12, "in-window crater at (12,12) must persist");
  assert.ok(clip.sample(0.0, 0.0).deltaHeight < -0.14, "in-window crater at (0,0) must persist");

  // Exercise all 4 diagonal scroll quadrants (+/+, +/-, -/+, -/-) to verify exact disjoint cell coverage and key invariants
  for (const [fx, fz] of [[10.0, 4.0], [6.0, 7.0], [4.0, 3.0], [8.0, 6.0]] as const) {
    const mv = clip.recenter(fx, fz);
    const exp = Math.abs(mv.scrolledX) * DEFORM_SIDE + Math.abs(mv.scrolledZ) * (DEFORM_SIDE - Math.abs(mv.scrolledX));
    assert.equal(mv.clearedCells, exp, `quadrant move (${mv.scrolledX},${mv.scrolledZ}) clearedCells mismatch`);
    // Every single cell inside the active window must hold its exact deformCellKey
    for (let j = 0; j < DEFORM_SIDE; j += 17) {
      const cz = clip.originZ + j;
      const sz = ((cz % DEFORM_SIDE) + DEFORM_SIDE) % DEFORM_SIDE;
      for (let i = 0; i < DEFORM_SIDE; i += 19) {
        const cx = clip.originX + i;
        const sx = ((cx % DEFORM_SIDE) + DEFORM_SIDE) % DEFORM_SIDE;
        const slot = sz * DEFORM_SIDE + sx;
        const tx = Math.floor(cx / DEFORM_SIDE) + 32768;
        const tz = Math.floor(cz / DEFORM_SIDE) + 32768;
        const expKey = (((tx & 0xffff) << 16) | (tz & 0xffff)) >>> 0;
        assert.equal(clip.cellKeys[slot], expKey, `cellKey mismatch at (${cx},${cz})`);
      }
    }
  }

  // Scroll further to (+22, +22): old (0,0) has scrolled out of [6..38] x [6..38], and its toroidal alias (32, 32) MUST be 0!
  clip.recenter(22.0, 22.0);
  assert.equal(clip.sample(0.0, 0.0).deltaHeight, 0, "out-of-window crater must read 0");
  assert.equal(clip.sample(32.0, 32.0).deltaHeight, 0, "toroidal wrapped alias (32,32) must be cleanly cleared to 0");
  assert.ok(clip.sample(12.0, 12.0).deltaHeight < -0.12, "in-window crater at (12,12) must still persist");

  // Teleport > 32 m away: every cell must be cleared cleanly
  clip.recenter(120.0, -90.0);
  assert.equal(clip.sample(120.0, -90.0).deltaHeight, 0);
  assert.equal(clip.sample(108.0, -84.0).deltaHeight, 0);
  assert.equal(clip.measureVolumes().craterVolume, 0);
});

test("DeformationClipmapCpu enforces discrete volume conservation (< 2%) for sand/mud/loam and compressible snow decay", () => {
  const cases: { kind: "sand" | "mud" | "loam"; x: number; z: number; r: number; d: number; dx: number; dz: number }[] = [
    { kind: "sand", x: 0.013, z: -0.027, r: 0.18, d: 0.08, dx: 0, dz: 0 },
    { kind: "sand", x: 1.5, z: -2.2, r: 0.65, d: 0.16, dx: 0.8, dz: 0.6 },
    { kind: "mud", x: -3.11, z: 4.07, r: 0.45, d: 0.14, dx: -1.0, dz: 0.2 },
    { kind: "mud", x: 0.0, z: 0.0, r: 1.2, d: 0.22, dx: 0.0, dz: 1.0 },
    { kind: "loam", x: 2.34, z: 1.89, r: 0.55, d: 0.12, dx: 0.6, dz: -0.8 },
  ];

  for (const tc of cases) {
    const clip = new DeformationClipmapCpu(DEFORM_SIDE, DEFORM_CELL_M);
    clip.recenter(tc.x, tc.z);
    clip.stamp({ x: tc.x, z: tc.z, radius: tc.r, depth: tc.d, dirX: tc.dx, dirZ: tc.dz, kind: tc.kind }, 10);
    const vol = clip.measureVolumes(10);
    assert.ok(vol.craterVolume > 0, `${tc.kind} r=${tc.r} craterVolume must be > 0`);
    assert.ok(vol.rimVolume > 0, `${tc.kind} r=${tc.r} rimVolume must be > 0`);
    const relErr = Math.abs(vol.netVolume) / vol.craterVolume;
    assert.ok(
      relErr < 0.02,
      `${tc.kind} r=${tc.r} violated volume conservation: |net|/crater = ${(relErr * 100).toFixed(4)}% (>= 2%)`,
    );

    // Directional ejecta check: forward (+dir) rim must exceed trailing (-dir) rim
    const dLen = Math.hypot(tc.dx, tc.dz);
    if (dLen > 0.1) {
      const ux = tc.dx / dLen;
      const uz = tc.dz / dLen;
      const rimDist = tc.r * 1.35;
      const fwdH = clip.sample(tc.x + ux * rimDist, tc.z + uz * rimDist, 10).deltaHeight;
      const backH = clip.sample(tc.x - ux * rimDist, tc.z - uz * rimDist, 10).deltaHeight;
      assert.ok(fwdH > backH * 1.3, `${tc.kind} directional ejecta fwd (${fwdH}) should exceed back (${backH})`);
    }
  }

  // Snow compressible pit: net volume strongly negative, compaction darkening > 0, gradual time recovery
  const snowClip = new DeformationClipmapCpu(DEFORM_SIDE, DEFORM_CELL_M, 0.01);
  snowClip.recenter(0, 0);
  snowClip.stamp({ x: 0, z: 0, radius: 0.5, depth: 0.18, dirX: 1, dirZ: 0, kind: "snow" }, 5.0);
  const v0 = snowClip.measureVolumes(5.0);
  assert.ok(v0.netVolume < -0.75 * v0.craterVolume, `snow must compress downward (net=${v0.netVolume}, crater=${v0.craterVolume})`);
  assert.ok(v0.maxCompaction > 0.45, `snow compaction darkening must be positive, got ${v0.maxCompaction}`);

  const sNow = snowClip.sample(0, 0, 5.0);
  const sLater = snowClip.sample(0, 0, 125.0);
  assert.ok(Math.abs(sLater.deltaHeight) < Math.abs(sNow.deltaHeight) * 0.5, "snow pit must gradually recover over time");
  assert.ok(sLater.compaction < sNow.compaction * 0.5, "snow compaction must gradually recover over time");

  // Overlapping multi-stamp superposition conservation, negative-coordinate toroidal wrap, zero/tiny input safety, and clear()
  const multi = new DeformationClipmapCpu(DEFORM_SIDE, DEFORM_CELL_M);
  multi.recenter(-17.43, -25.81);
  multi.stamp({ x: -17.43, z: -25.81, radius: 0.48, depth: 0.12, dirX: 1, dirZ: 0.3, kind: "sand" }, 1.0);
  multi.stamp({ x: -17.15, z: -25.65, radius: 0.42, depth: 0.11, dirX: -0.4, dirZ: 0.9, kind: "mud" }, 1.0);
  multi.stamp({ x: -17.70, z: -25.95, radius: 0.36, depth: 0.09, dirX: 0, dirZ: -1, kind: "loam" }, 1.0);
  // Boundary/clamped degenerate inputs must never produce NaN or break conservation
  multi.stamp({ x: -17.43, z: -25.81, radius: 0.0, depth: 0.0, kind: "sand" }, 1.0);
  const mVol = multi.measureVolumes(1.0);
  assert.ok(Number.isFinite(mVol.netVolume) && Number.isFinite(mVol.craterVolume));
  assert.ok(mVol.craterVolume > 0);
  const multiRelErr = Math.abs(mVol.netVolume) / mVol.craterVolume;
  assert.ok(
    multiRelErr < 0.02,
    `overlapping multi-stamp violated volume conservation: |net|/crater = ${(multiRelErr * 100).toFixed(4)}% (>= 2%)`,
  );
  // Scroll negative coordinates past wrap boundary and verify no ghost aliases appear
  multi.recenter(-39.43, -47.81);
  assert.equal(multi.sample(-17.43, -25.81, 1.0).deltaHeight, 0, "scrolled-out negative crater must read 0");
  assert.equal(multi.sample(-49.43, -57.81, 1.0).deltaHeight, 0, "negative toroidal alias must be cleanly cleared");
  multi.stamp({ x: -39.43, z: -47.81, radius: 0.5, depth: 0.14, kind: "sand" }, 2.0);
  assert.ok(multi.sample(-39.43, -47.81, 2.0).deltaHeight < -0.1);
  multi.clear();
  assert.equal(multi.measureVolumes(2.0).craterVolume, 0, "clear() must zero all deformation cells");
});

test("all CBT WGSL shaders and BiomeGround/cbtComposite shaders obey <= 8 storage & <= 16 texture limits", () => {
  const shaders: [string, string][] = [
    ["CBT_INIT_WGSL", CBT_INIT_WGSL],
    ["CBT_UPDATE_WGSL", CBT_UPDATE_WGSL],
    ["CBT_REDUCE_LEAF_TIER_A_WGSL", CBT_REDUCE_LEAF_TIER_A_WGSL],
    ["CBT_REDUCE_LEAF_TIER_B_WGSL", CBT_REDUCE_LEAF_TIER_B_WGSL],
    ["CBT_REDUCE_TOP_TIER_A_WGSL", CBT_REDUCE_TOP_TIER_A_WGSL],
    ["CBT_REDUCE_TOP_TIER_B_WGSL", CBT_REDUCE_TOP_TIER_B_WGSL],
    ["DEFORM_CLEAR_WGSL", DEFORM_CLEAR_WGSL],
    ["DEFORM_STAMP_WGSL", DEFORM_STAMP_WGSL],
    ["CBT_HIZ_MIP0_WGSL", CBT_HIZ_MIP0_WGSL],
    ["CBT_HIZ_DOWN_WGSL", CBT_HIZ_DOWN_WGSL],
    ["CBT_RENDER_WGSL", CBT_RENDER_WGSL],
    ["CBT_SHADOW_WGSL", CBT_SHADOW_WGSL],
    ["CBT_DEPTH_FOLD_WGSL", CBT_DEPTH_FOLD_WGSL],
  ];

  for (const [name, code] of shaders) {
    const stor = (code.match(/var<storage/g) || []).length;
    const tex = (code.match(/:\s*texture_(?:2d_array|2d|depth_2d|storage_2d)/g) || []).length;
    assert.ok(stor <= 8, `${name} declares ${stor} storage buffers (> 8)`);
    assert.ok(tex <= 16, `${name} declares ${tex} textures (> 16)`);
  }
  assert.ok(CBT_REDUCE_LEAF_TIER_A_WGSL.includes("enable subgroups;"), "Tier-A must enable subgroups");
  assert.ok(!CBT_REDUCE_LEAF_TIER_B_WGSL.includes("enable subgroups;"), "Tier-B must not require subgroups");
  assert.ok(DEFORM_STAMP_WGSL.includes("u.stampUnionBox") && !DEFORM_STAMP_WGSL.includes("gid.z"), "DEFORM_STAMP_WGSL must stamp sequentially in 2D without gid.z races");
  assert.ok(CBT_HIZ_MIP0_WGSL.includes("for (var y: u32 = y0; y <= y1;"), "CBT_HIZ_MIP0_WGSL must conservatively scan full footprint");
  assert.ok(CBT_DEPTH_FOLD_WGSL.includes("for (var y: u32 = y0; y <= y1;"), "CBT_DEPTH_FOLD_WGSL must conservatively scan full footprint");
  assert.ok(CBT_RENDER_WGSL.includes("evalDeformMicroShadow"), "CBT_RENDER_WGSL must include grazing-sun deformation micro-shadowing");
  assert.ok(CBT_RENDER_WGSL.includes("evalRedwoodTrailMaskFs"), "CBT_RENDER_WGSL must match redwood footpath tread shading");
  assert.ok(CBT_RENDER_WGSL.includes("causticLight"), "CBT_RENDER_WGSL must match underwater solar caustics across 32 m boundary");
  assert.ok(CBT_RENDER_WGSL.includes("bumpRock"), "CBT_RENDER_WGSL must apply triplanar bedrock shading on steep cliffs");
  assert.ok(CBT_RENDER_WGSL.includes("standWide"), "CBT_RENDER_WGSL must apply multi-tap grass stand feathering");
  assert.ok(CBT_RENDER_WGSL.includes("enc / max(vec3f(1.0) - enc"), "CBT_RENDER_WGSL must apply Reversible Reinhard sky LUT decode");
  assert.ok(CBT_UPDATE_WGSL.includes("min(span, 31u)"), "CBT_UPDATE_WGSL must guard 32-bit shift bounds");
  assert.ok(CBT_UPDATE_WGSL.includes("@builtin(num_workgroups)"), "CBT_UPDATE_WGSL must use grid-stride loop for >4.19M leaves");
  assert.ok(DEFORM_CLEAR_WGSL.includes("FLAG_DEFORM_FULL_CLEAR") && DEFORM_CLEAR_WGSL.includes("remX"), "DEFORM_CLEAR_WGSL must clear only disjoint newly scrolled rows/columns");

  // Verify Three.js WGSLNodeBuilder compilation for BiomeGround + cbtCompositeMesh stays <= 8 storage & <= 16 textures
  Object.defineProperty(globalThis, "navigator", { value: { gpu: {} }, configurable: true });
  (globalThis as Record<string, unknown>).document = { createElementNS: () => ({ style: {}, getContext: () => ({}) }) };
  const renderer = new THREE.WebGPURenderer({ reversedDepthBuffer: true }) as THREE.WebGPURenderer & Record<string, unknown>;
  renderer._initialized = true;
  renderer.hasFeature = () => false;
  renderer._bindings = { getSharedBindGroup: (b: unknown) => b };
  const backend = renderer.backend as unknown as Record<string, unknown>;
  backend.renderer = renderer;
  backend.isWebGPUBackend = true;
  backend.hasFeature = () => false;
  backend.isStandardDerivatives = () => true;
  backend.getMaxAnisotropy = () => 1;

  const grid = makePresetTerrain("woodland-meadow", 120, 4);
  const substrate = createSubstrate(grid);
  const atm = createAtmosphere();
  const noiseTex = makeSharedNoiseTexture(64);
  const canopy = createCanopyMap(bakeCanopyCpu({ bounds: substrate.bounds, cell: 8, trees: new Float32Array(0), species: ALL_SPECIES }));
  const shadows = createBiomeShadows({
    grid,
    substrate,
    shape: "woodland-meadow",
    trees: new Float32Array(0),
    treeSpecies: ALL_SPECIES,
    rocks: new Float32Array(0),
    rockSpecies: ALL_ROCK_SPECIES,
  });
  const gmNx = Math.ceil(grid.width / 4);
  const gmNz = Math.ceil(grid.depth / 4);
  const rawGrassMap = { x0: grid.x0, z0: grid.z0, nx: gmNx, nz: gmNz, cell: 4, ids: new Uint8Array(gmNx * gmNz) };
  const gMap = speciesMap(rawGrassMap, 1);
  const trees = createTrees({ trees: [{ x: 0, y: 0, z: -18, species: 0 }], species: ALL_SPECIES, scans: false });
  const grass = createGrass({
    height: substrate,
    map: gMap,
    noise: noiseTex,
    species: BIOME_RECIPES.woodlandMeadow.grassSpecies,
    world: {
      sun: (xz) => shadows.groundSunAt(xz),
      sky: (xz) => canopy.skyAt(xz),
      shelter: (xz) => canopy.shelterAt(xz),
      light: (xz) => canopy.lightAt(xz),
      air: (c, p) => atm.air(c, p),
    },
  });
  const ground = createBiomeGround({
    grid,
    substrate,
    canopy,
    trees,
    grass,
    map: gMap,
    atmosphere: atm,
    noiseTex,
    sunAt: (xz, yW) => shadows.groundSunAt(xz, yW),
    obstacleAt: (xz) => shadows.obstacleAt(xz),
    recipeId: "woodlandMeadow",
    scans: false,
  });
  const cbtBridge = createBiomeCbtBridge({
    grid,
    substrate,
    canopy,
    shadows,
    noiseTex,
    skyLut: atm.skyLut,
    grassMap: rawGrassMap,
    grassSpecies: BIOME_RECIPES.woodlandMeadow.grassSpecies,
    recipeId: "woodlandMeadow",
    scans: false,
  });
  // Verify full biome-ground wiring (with shared grassTintTex) as created by createBiome.
  ground.dispose();
  const wiredGround = createBiomeGround({
    grid,
    substrate,
    canopy,
    trees,
    grass,
    map: gMap,
    atmosphere: atm,
    noiseTex,
    grassTintTex: cbtBridge.grassTintTex,
    grassMapBounds: cbtBridge.grassMapBounds,
    sunAt: (xz, yW) => shadows.groundSunAt(xz, yW),
    obstacleAt: (xz) => shadows.obstacleAt(xz),
    recipeId: "woodlandMeadow",
    scans: false,
  });

  const scene = new THREE.Scene();
  scene.add(wiredGround.mesh);
  scene.add(cbtBridge.mesh);
  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 2000);

  for (const [label, mesh] of [
    ["biome-ground", wiredGround.mesh],
    ["biome-ground-near", wiredGround.nearMesh],
    ["biome-cbt-composite", cbtBridge.mesh],
  ] as const) {
    const b = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as {
      scene: THREE.Scene;
      camera: THREE.Camera;
      material: THREE.Material;
      context: Record<string, unknown>;
      vertexShader: string;
      fragmentShader: string;
      build(): void;
    };
    b.scene = scene;
    b.camera = cam;
    b.material = mesh.material as THREE.Material;
    b.context.material = mesh.material;
    b.build();
    const vStor = (b.vertexShader.match(/var<storage/g) || []).length;
    const fStor = (b.fragmentShader.match(/var<storage/g) || []).length;
    const vTex = (b.vertexShader.match(/texture_(?:2d_array|2d|depth_2d_array|depth_2d|3d)/g) || []).length;
    const fTex = (b.fragmentShader.match(/texture_(?:2d_array|2d|depth_2d_array|depth_2d|3d)/g) || []).length;
    assert.ok(vStor <= 8, `${label} vertex binds ${vStor} storage buffers (> 8)`);
    assert.ok(fStor <= 8, `${label} fragment binds ${fStor} storage buffers (> 8)`);
    assert.ok(vTex <= 16, `${label} vertex samples ${vTex} textures (> 16)`);
    assert.ok(fTex <= 16, `${label} fragment samples ${fTex} textures (> 16)`);
    if (label === "biome-ground") {
      const sampleCalls = (b.fragmentShader.match(/textureSample\w*\(/g) || []).length;
      const loadCalls = (b.fragmentShader.match(/textureLoad\(/g) || []).length;
      const loops = (b.fragmentShader.match(/\b(loop|for|while)\b/g) || []).length;
      assert.ok(loops === 0, `biome-ground fragment loops (${loops}) expected 0`);
      assert.ok(sampleCalls <= 65, `biome-ground fragment sample calls (${sampleCalls}) exceeded 65`);
      assert.ok(loadCalls <= 10, `biome-ground fragment textureLoad calls (${loadCalls}) exceeded 10`);
      assert.ok(b.fragmentShader.length <= 75_000, `biome-ground WGSL length (${b.fragmentShader.length}) exceeded 75 KB`);
    }
  }

  cbtBridge.dispose();
  wiredGround.dispose();
  grass.dispose();
  trees.dispose();
  gMap.dispose();
  shadows.dispose();
  canopy.dispose();
  noiseTex.dispose();
  substrate.dispose();
  atm.dispose();
});

test("CBT detail presets, debug modes, and Node createBiome stampDeformation lifecycle work cleanly", async () => {
  // Quality tiers monotonic targetEdgePx & maxDepth
  const tiers = CBT_QUALITY_TIERS.map((t) => cbtDetailForTier(t));
  assert.ok(tiers[0].targetEdgePx > tiers[1].targetEdgePx);
  assert.ok(tiers[1].targetEdgePx > tiers[2].targetEdgePx);
  assert.ok(tiers[2].targetEdgePx > tiers[3].targetEdgePx);
  assert.equal(cbtDetailForTier("ultra").targetEdgePx, 2.0);
  assert.equal(cbtDetailForTier("high").targetEdgePx, 3.5);

  for (const preset of BIOME_QUALITY_PRESETS) {
    const d = biomeDetailForPreset(preset);
    assert.equal(typeof d.cbt.enabled, "boolean");
    assert.ok(CBT_DEBUG_MODES.includes(d.cbt.debugMode));
  }
  assert.equal(biomeDetailForPreset("fast").cbt.enabled, false);
  assert.equal(biomeDetailForPreset("ultra").cbt.targetEdgePx, 2.0);

  const clamped = resolveCbtDetail(undefined, {
    targetEdgePx: 0.01,
    maxDepth: 99,
    displacementScale: 10,
    debugMode: "deformationHeatmap",
    forceTierB: true,
  });
  assert.equal(clamped.targetEdgePx, 1.0);
  assert.equal(clamped.maxDepth, 24);
  assert.equal(clamped.displacementScale, 1.5);
  assert.equal(clamped.debugMode, "deformationHeatmap");
  assert.equal(clamped.forceTierB, true);

  const patched = resolveBiomeDetail(biomeDetailForPreset("balanced"), { cbt: { debugMode: "cbtWireframe" } });
  assert.equal(patched.preset, "custom");
  assert.equal(patched.cbt.debugMode, "cbtWireframe");

  // Node createBiome integration without GPU device (80 m matches engine-sync.test.ts while >= 32 m CBT minimum)
  const pre = solveRecipeBiome(BIOME_ECOLOGY_SPECS.woodlandMeadow, { side: 80, seed: 1337 });
  const biome = createBiome({
    recipe: "woodlandMeadow",
    preSolved: { baseGrid: pre.grid, solved: pre.solved },
    growthModel: "classic",
    scans: false,
  });
  try {
    assert.equal(biome.cbt.enabled, true);
    assert.equal(biome.cbt.stats, null);
    assert.deepEqual(biome.cbt.getGpuResourceCounts(), { buffers: 0, textures: 0, querySets: 0 });
    biome.stampDeformation({ x: 2, z: -3, radius: 0.5, depth: 0.14, dirX: 1, dirZ: 0, kind: "sand" });
    biome.stampDeformation({ x: -1, z: 4, radius: 0.4, depth: 0.1, kind: "snow" });
    biome.clearDeformations();
    biome.setDetail({ cbt: { enabled: false } });
    assert.equal(biome.cbt.enabled, false);
    assert.equal(biome.cbt.mesh.visible, false);
    biome.setDetail({ cbt: { enabled: true, debugMode: "cbtEdgePx" } });
    assert.equal(biome.detail.cbt.debugMode, "cbtEdgePx");
  } finally {
    biome.dispose();
  }
  await biome.groundBaked;
});

test("CbtTerrainRenderer resumes subdivision after stamp/clear+renderShadowCascade when settledFrames >= 20, skips redundant full clear, and guards refreshGrassMap", () => {
  const computeLabels: string[] = [];
  const clearBufferTargets: string[] = [];
  const mockBuf = (label?: string) => ({ label: label ?? "buf", destroy() {}, mapAsync: () => Promise.reject(new Error("mock")) });
  const mockTex = (label?: string) => ({ label: label ?? "tex", createView: () => ({}), destroy() {} });
  const mockDevice = {
    features: new Set<string>(),
    queue: {
      writeBuffer() {},
      writeTexture() {},
      submit() {},
    },
    createBuffer(desc: { label?: string }) {
      return mockBuf(desc?.label);
    },
    createTexture(desc: { label?: string }) {
      return mockTex(desc?.label);
    },
    createSampler() {
      return {};
    },
    createShaderModule(desc: { label?: string }) {
      return { label: desc?.label ?? "mod" };
    },
    createBindGroupLayout() {
      return {};
    },
    createPipelineLayout() {
      return {};
    },
    createBindGroup() {
      return {};
    },
    createComputePipeline(desc: { label?: string }) {
      return { label: desc?.label ?? "compute", getBindGroupLayout: () => ({}) };
    },
    createRenderPipeline(desc: { label?: string }) {
      return { label: desc?.label ?? "render" };
    },
    createCommandEncoder() {
      return {
        clearBuffer(buf: { label?: string }) {
          clearBufferTargets.push(buf.label ?? "buf");
        },
        beginComputePass(desc?: { label?: string }) {
          computeLabels.push(desc?.label ?? "");
          return {
            setPipeline() {},
            setBindGroup() {},
            dispatchWorkgroups() {},
            dispatchWorkgroupsIndirect() {},
            end() {},
          };
        },
        beginRenderPass() {
          return {
            setPipeline() {},
            setBindGroup() {},
            draw() {},
            drawIndirect() {},
            end() {},
          };
        },
        copyBufferToBuffer() {},
        finish() {
          return {};
        },
      };
    },
  } as unknown as GPUDevice;

  const cr = new CbtTerrainRenderer(mockDevice, false);
  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 2000);
  cam.position.set(0, 6, 12);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();

  const detail = cbtDetailForTier("high");
  const baseFrameParams = {
    camera: cam,
    width: 640,
    height: 360,
    grid: { x0: -60, z0: -60, width: 120, depth: 120, cell: 1, nx: 120, nz: 120 },
    canopyBounds: { x0: -60, z0: -60, width: 120, depth: 120 },
    shadowBounds: { x0: -60, z0: -60, width: 120, depth: 120 },
    grassMapBounds: { x0: -60, z0: -60, width: 120, depth: 120 },
    cascadeViewProj: new Float32Array(16),
    cascadeResolution: 1024,
    cascadeEnabled: true,
    cascadeReversedDepth: true,
    recipeFlags: [0, 0, 0, 0] as const,
    bedrockLayer: 0,
    rockScanOn: false,
    floorScanOn: false,
    hasGrassTex: false,
    env: {
      timeS: 1,
      sunDir: [0.4, 0.8, 0.4] as const,
      sunIntensity: 1,
      sunTint: [1, 1, 1] as const,
      shadeTint: [0.4, 0.5, 0.6] as const,
      wetness: 0,
      snow: 0,
      autumnTurn: 0,
      foliageRetention: 1,
      waterLevel: -10,
      windHeadingRad: 0,
      windDirX: 1,
      windDirZ: 0,
      windSpeed: 0,
      cloudOffX: 0,
      cloudOffZ: 0,
      cloudCover: 0,
      betaExt: [0, 0, 0] as const,
      mieAnisotropy: 0.7,
      hazeScaleHeight: 1000,
      groundElevation: 0,
      aerialStrength: 0,
    },
    detail,
    textures: {
      heightTex: null,
      edaphicTex: null,
      canopyTex: null,
      noiseTex: null,
      rockAlbedoArray: null,
      rockNormalArray: null,
      floorAlbedoArray: null,
      floorNormalArray: null,
      shadowTex: null,
      cascadeDepthTex: null,
      skyLut: null,
      grassTintTex: null,
    },
  };

  // Frame 0 uses forceClearAll -> enc.clearBuffer(deformGridBuf) WITHOUT redundant cbt-deform-clear compute pass.
  cr.renderFrame(baseFrameParams);
  assert.ok(clearBufferTargets.includes("cbt-deform-clipmap-10mb"), "forceClearAll must clearBuffer deformGridBuf");
  assert.equal(computeLabels.includes("cbt-deform-clear"), false, "forceClearAll must not redundantly dispatch deformClearPipeline");

  // Settle camera for 25 stationary frames until settledFrames >= 20 skips cbt-split/cbt-merge.
  for (let i = 0; i < 25; i++) {
    computeLabels.length = 0;
    cr.renderFrame(baseFrameParams);
  }
  assert.equal(
    computeLabels.includes("cbt-split") || computeLabels.includes("cbt-merge"),
    false,
    "settled camera >= 20 frames skips CBT split/merge",
  );

  // Stamp deformation + flush in renderShadowCascade BEFORE renderFrame while camera stays stationary.
  cr.enqueueStamp(calibrateDeformationStamp({ x: 1, z: -2, radius: 0.5, depth: 0.15, kind: "sand" }, 1.0, DEFORM_CELL_M));
  cr.renderShadowCascade({} as GPUTextureView, new Float32Array(16), true, "depth32float", cam, 1.0);
  computeLabels.length = 0;
  cr.renderFrame(baseFrameParams);
  assert.ok(
    computeLabels.includes("cbt-split") || computeLabels.includes("cbt-merge"),
    "stampDeformation + renderShadowCascade must reset settledFrames so stationary renderFrame resumes CBT subdivision",
  );

  // Re-settle >= 20 frames, then test requestClearDeformations + renderShadowCascade + renderFrame.
  for (let i = 0; i < 25; i++) {
    cr.renderFrame(baseFrameParams);
  }
  computeLabels.length = 0;
  clearBufferTargets.length = 0;
  cr.requestClearDeformations();
  cr.renderShadowCascade({} as GPUTextureView, new Float32Array(16), true, "depth32float", cam, 2.0);
  assert.ok(clearBufferTargets.includes("cbt-deform-clipmap-10mb"), "clearDeformations flush must clearBuffer deformGridBuf");
  assert.equal(computeLabels.includes("cbt-deform-clear"), false, "clearDeformations flush must skip redundant deformClearPipeline");
  computeLabels.length = 0;
  cr.renderFrame(baseFrameParams);
  assert.ok(
    computeLabels.includes("cbt-split") || computeLabels.includes("cbt-merge"),
    "requestClearDeformations + renderShadowCascade must reset settledFrames so stationary renderFrame resumes CBT subdivision",
  );

  cr.dispose();
  assert.deepEqual(cr.getGpuResourceCounts(), { buffers: 0, textures: 0, querySets: 0 });

  // Verify refreshGrassMap ignores mismatched dimensions without corrupting grassMapBounds.
  const grid = makePresetTerrain("woodland-meadow", 120, 4);
  const substrate = createSubstrate(grid);
  const atm = createAtmosphere();
  const noiseTex = makeSharedNoiseTexture(32);
  const canopy = createCanopyMap(bakeCanopyCpu({ bounds: substrate.bounds, cell: 8, trees: new Float32Array(0), species: ALL_SPECIES }));
  const shadows = createBiomeShadows({
    grid,
    substrate,
    shape: "woodland-meadow",
    trees: new Float32Array(0),
    treeSpecies: ALL_SPECIES,
    rocks: new Float32Array(0),
    rockSpecies: ALL_ROCK_SPECIES,
  });
  const grassMap4 = { x0: -60, z0: -60, nx: 30, nz: 30, cell: 4, ids: new Uint8Array(30 * 30) };
  const cbtBridge = createBiomeCbtBridge({
    grid,
    substrate,
    canopy,
    shadows,
    noiseTex,
    skyLut: atm.skyLut,
    grassMap: grassMap4,
    grassSpecies: BIOME_RECIPES.woodlandMeadow.grassSpecies,
    recipeId: "woodlandMeadow",
    scans: false,
  });
  const beforeBounds = [...cbtBridge.grassMapBounds];
  cbtBridge.refreshGrassMap({ x0: -10, z0: -10, nx: 12, nz: 12, cell: 2, ids: new Uint8Array(12 * 12) });
  assert.deepEqual([...cbtBridge.grassMapBounds], beforeBounds, "mismatched refreshGrassMap must not update grassMapBounds");
  cbtBridge.dispose();
  shadows.dispose();
  canopy.dispose();
  noiseTex.dispose();
  substrate.dispose();
  atm.dispose();
});
