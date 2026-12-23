// Surface roots radiating from mature flared trunk bases in the near tier: aligned with buttress lobes,
// scaling with species buttress strength, diving underground at their tips, absent on palms, thin shrubs,
// and mid/far tiers, while leaving every wood tube watertight.

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { TIER_SHAPES, woodPieces } from "../src/geometry.ts";
import { growTree } from "../src/grow.ts";
import { ROOT_SEG_FLOATS, ROOT_SEG_SKIRT_MIN, ROOT_STRIDE, type TreeRoot, buildRootTemplateGeometry, evalRaileRadius, evalRootSegmentVertex, evalStumpFlutedRadius, packRoots, unpackRootSegments } from "../src/roots.ts";
import { ALL_SPECIES, type TreeSpecies } from "../src/species.ts";
import { type GrownTree } from "../src/tree.ts";
import { createTrees, growCambiumTree, growTree as growTreePublic } from "../src/index.ts";

const NEAR = TIER_SHAPES[0];
const MID = TIER_SHAPES[1];
const FAR = TIER_SHAPES[2];

function byName(name: string): TreeSpecies {
  const sp = ALL_SPECIES.find((s) => s.name === name);
  assert.ok(sp, `missing species ${name}`);
  return sp;
}

function growSpecimen(sp: TreeSpecies, seed = 1): GrownTree {
  return growTree(sp, { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius }, seed);
}

interface RootStats {
  /** Vertices with horizontal reach past 1.25 * rFoot near ground level (-0.1 <= y <= 0.35 * rFoot + 0.1). */
  surfaceRootVerts: number;
  maxHorizReach: number;
  minRootY: number;
}

function measureRootVerts(tree: GrownTree, shape = NEAR): RootStats {
  const P = woodPieces([tree], shape);
  const pos = P.attributes.position.array;
  const rad = P.attributes.aRadial.array;
  const wood = P.attributes.aWood.array;
  const axis = P.attributes.aAxis.array;
  const sk = tree.skeleton;
  const rFoot = sk.radius[0];
  let surfaceRootVerts = 0;
  let maxHorizReach = 0;
  let minRootY = Infinity;
  for (let v = 0; v < pos.length / 3; v++) {
    const x = pos[3 * v];
    const y = pos[3 * v + 1];
    const z = pos[3 * v + 2];
    const r = rad[4 * v + 3];
    const order = wood[4 * v + 1];
    const axisY = axis[3 * v + 1];
    const dist = Math.hypot(x, z);
    // Surface roots are order-0 horizontally spreading/diving tubes near ground level, thinner than 0.45 * r0.
    if (order === 0 && dist > 1.05 * rFoot && r >= 0.017 && r < 0.45 * rFoot && axisY < 0.25 && y < 0.5) {
      surfaceRootVerts++;
      maxHorizReach = Math.max(maxHorizReach, dist);
      minRootY = Math.min(minRootY, y);
    }
  }
  return { surfaceRootVerts, maxHorizReach, minRootY };
}

for (const name of ["Oak", "Western red cedar", "Sitka spruce", "Beech"]) {
  test(`${name}: near tier emits radiating surface roots that dive underground`, () => {
    const sp = byName(name);
    const tree = growSpecimen(sp, 1);
    const rFoot = tree.skeleton.radius[0];
    const stats = measureRootVerts(tree, NEAR);
    assert.ok(stats.surfaceRootVerts >= 60, `${name}: only ${stats.surfaceRootVerts} root vertices`);
    assert.ok(stats.maxHorizReach >= 1.35 * rFoot, `${name}: max reach ${stats.maxHorizReach.toFixed(2)} m <= 1.35 * ${rFoot.toFixed(2)}`);
    assert.ok(stats.minRootY <= -0.1, `${name}: root tip only drops to ${stats.minRootY.toFixed(2)} m`);
  });
}

test("heavily buttressed species (Western red cedar) extend surface roots further relative to foot radius", () => {
  const cedar = growSpecimen(byName("Western red cedar"), 2);
  const pine = growSpecimen(byName("Scots pine"), 2);
  const cedarReach = measureRootVerts(cedar, NEAR).maxHorizReach / cedar.skeleton.radius[0];
  const pineReach = measureRootVerts(pine, NEAR).maxHorizReach / pine.skeleton.radius[0];
  assert.ok(cedarReach > pineReach, `cedar reach/rFoot ${cedarReach.toFixed(2)} <= pine ${pineReach.toFixed(2)}`);
});

test("palms, thin shrubs, and mid/far tiers emit zero surface root tubes", () => {
  for (const name of ["Canary date palm", "Queen palm", "Gorse", "Scotch broom"]) {
    const stats = measureRootVerts(growSpecimen(byName(name), 1), NEAR);
    assert.equal(stats.surfaceRootVerts, 0, `${name} should have no surface roots`);
  }
  const oak = growSpecimen(byName("Oak"), 1);
  assert.equal(measureRootVerts(oak, MID).surfaceRootVerts, 0, "mid tier should have no surface roots");
  assert.equal(measureRootVerts(oak, FAR).surfaceRootVerts, 0, "far tier should have no surface roots");
});

test("a Cambium tree's roots are its collar's ridges: no separate tubes laid through them", () => {
  const birch = byName("Silver birch");
  const tree = growCambiumTree(birch, { height: birch.height, crownRadius: birch.crownRadius, crownBase: birch.crownBase, trunkRadius: birch.trunkRadius }, 5);
  assert.ok(tree.skeleton.radius[0] >= 0.12);
  const limb = woodPieces([tree], NEAR).attributes.aLimb.array;
  let rootVerts = 0;
  for (let v = 0; v < limb.length / 4; v++) if (limb[4 * v + 1] === -2) rootVerts++;
  assert.equal(rootVerts, 0);
});

/** Numerically exact SDF for straight 3D tapered capsule via point projection along cone/end-spheres. */
function distToTaperedCapsule(px: number, py: number, pz: number, ax: number, ay: number, az: number, ra: number, bx: number, by: number, bz: number, rb: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const L = Math.hypot(dx, dy, dz);
  if (L <= Math.abs(ra - rb) + 1e-6) {
    return Math.min(Math.hypot(px - ax, py - ay, pz - az) - ra, Math.hypot(px - bx, py - by, pz - bz) - rb);
  }
  const ux = dx / L;
  const uy = dy / L;
  const uz = dz / L;
  const wx = px - ax;
  const wy = py - ay;
  const wz = pz - az;
  const t = wx * ux + wy * uy + wz * uz;
  const perp = Math.hypot(wx - ux * t, wy - uy * t, wz - uz * t);
  const sinA = (ra - rb) / L;
  const cosA = Math.sqrt(Math.max(1e-8, 1 - sinA * sinA));
  // Closest sphere center parameter s satisfies (t - s) / sqrt((t - s)^2 + perp^2) = sinA => s = t - perp * tan(alpha).
  const s = t - perp * (sinA / cosA);
  if (s <= 0) return Math.hypot(wx, wy, wz) - ra;
  if (s >= L) return Math.hypot(px - bx, py - by, pz - bz) - rb;
  const rs = ra + (rb - ra) * (s / L);
  return Math.hypot(wx - ux * s, wy - uy * s, wz - uz * s) - rs;
}

function distToRootChain(px: number, py: number, pz: number, segData: Float32Array, segStart: number, segCount: number): number {
  let best = Infinity;
  for (let i = 0; i < segCount; i++) {
    const o = (segStart + i) * ROOT_SEG_FLOATS;
    const d = distToTaperedCapsule(
      px,
      py,
      pz,
      segData[o],
      segData[o + 1],
      segData[o + 2],
      segData[o + 3],
      segData[o + 4],
      segData[o + 5],
      segData[o + 6],
      segData[o + 7],
    );
    if (d < best) best = d;
  }
  return best;
}

function distPointToTriangle(p: readonly [number, number, number], a: readonly [number, number, number], b: readonly [number, number, number], c: readonly [number, number, number]): number {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
  const apx = p[0] - a[0], apy = p[1] - a[1], apz = p[2] - a[2];
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return Math.hypot(apx, apy, apz);
  const bpx = p[0] - b[0], bpy = p[1] - b[1], bpz = p[2] - b[2];
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return Math.hypot(bpx, bpy, bpz);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return Math.hypot(apx - abx * v, apy - aby * v, apz - abz * v);
  }
  const cpx = p[0] - c[0], cpy = p[1] - c[1], cpz = p[2] - c[2];
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return Math.hypot(cpx, cpy, cpz);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return Math.hypot(apx - acx * w, apy - acy * w, apz - acz * w);
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return Math.hypot(bpx - (c[0] - b[0]) * w, bpy - (c[1] - b[1]) * w, bpz - (c[2] - b[2]) * w);
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return Math.hypot(apx - abx * v - acx * w, apy - aby * v - acy * w, apz - abz * v - acz * w);
}

test("ownRoots: false suppresses all procedural surface roots and removes wood beyond trunk foot", () => {
  const oak = growSpecimen(byName("Oak"), 1);
  const noRoots = woodPieces([oak], NEAR, false);
  const pos = noRoots.attributes.position.array;
  const wood = noRoots.attributes.aWood.array;
  const limb = noRoots.attributes.aLimb.array;
  const rFoot = oak.skeleton.radius[0];
  let maxHorizLow = 0;
  for (let v = 0; v < pos.length / 3; v++) {
    assert.ok(limb[4 * v + 1] > -1.5, "no procedural root vertices flagged with rootLimb (-2)");
    if (wood[4 * v + 1] === 0 && pos[3 * v + 1] < 0.3) {
      maxHorizLow = Math.max(maxHorizLow, Math.hypot(pos[3 * v], pos[3 * v + 2]));
    }
  }
  assert.ok(maxHorizLow < 1.15 * rFoot, `with ownRoots: false, order-0 centreline below 0.3 m stays inside trunk (got ${maxHorizLow.toFixed(3)} m)`);
});

test("packRoots and unpackRootSegments validate strides and preserve world-space capsule spines", () => {
  const roots: TreeRoot[] = [
    { tree: 0, points: [[1, 0.2, 2, 0.12], [2, 0.15, 2.3, 0.04]] },
    {
      tree: 1,
      points: [
        [10, -0.1, -4, 0.18],
        [10.8, -0.05, -3.5, 0.11],
        [11.5, 0.02, -2.9, 0.05],
        [12.1, -0.02, -2.2, 0.015],
      ],
    },
  ];
  const packed = packRoots(roots);
  assert.equal(packed.length, 2 * ROOT_STRIDE);
  assert.equal(packed[0], 0);
  assert.equal(packed[1], 2);
  assert.equal(packed[ROOT_STRIDE], 1);
  assert.equal(packed[ROOT_STRIDE + 1], 4);
  assert.throws(() => packRoots([{ tree: 0, points: [[0, 0, 0, 0.1]] }]), RangeError);
  assert.throws(() => packRoots([{ tree: 0, points: [[0, 0, 0, 0.1], [1, 0, 0, 0.08], [2, 0, 0, 0.06], [3, 0, 0, 0.04], [4, 0, 0, 0.02]] }]), RangeError);
  assert.throws(() => unpackRootSegments(new Float32Array(ROOT_STRIDE - 1), 2), RangeError);

  const u = unpackRootSegments(packed, 3);
  assert.equal(u.segCount, 4);
  assert.deepEqual([...u.treesWithRoots].sort(), [0, 1]);
});

test("host-supplied roots stay within 5 mm of tapered capsules for 2/3/4-point shapes and 0.0213 m sphere contact", () => {
  const hostRoots: TreeRoot[] = [
    {
      tree: 0,
      points: [
        [0.0, 0.0, 0.0, 0.20],
        [1.4, 0.08, 0.35, 0.03],
      ],
    },
    {
      tree: 0,
      points: [
        [-0.05, 0.05, 0.05, 0.14],
        [-0.65, 0.18, 0.55, 0.085],
        [-1.30, 0.02, 1.05, 0.025],
      ],
    },
    {
      tree: 0,
      points: [
        [0.10, -0.02, -0.10, 0.09],
        [0.55, 0.14, -0.50, 0.055],
        [1.05, 0.22, -1.00, 0.025],
        [1.45, 0.06, -1.35, 0.010],
      ],
    },
  ];
  const { data, segCount } = unpackRootSegments(hostRoots, 1);
  assert.equal(segCount, 6);
  const geom = buildRootTemplateGeometry();
  const grid = geom.getAttribute("aRootGrid").array as Float32Array;
  const idx = geom.index!.array as Uint16Array | Uint32Array;

  let segOffset = 0;
  for (const r of hostRoots) {
    const nSegs = r.points.length - 1;
    for (let s = 0; s < nSegs; s++) {
      const segIdx = segOffset + s;
      const verts: ReturnType<typeof evalRootSegmentVertex>[] = [];
      for (let v = 0; v < grid.length / 4; v++) {
        const ev = evalRootSegmentVertex(data, segIdx, grid[v * 4], grid[v * 4 + 1], grid[v * 4 + 2], grid[v * 4 + 3]);
        verts.push(ev);
        if (grid[v * 4 + 3] < 0.5) {
          // Every non-skirt vertex lies directly on its owning tapered capsule (< 0.05 mm).
          const o = segIdx * ROOT_SEG_FLOATS;
          const dOwn = Math.abs(
            distToTaperedCapsule(ev.position[0], ev.position[1], ev.position[2], data[o], data[o + 1], data[o + 2], data[o + 3], data[o + 4], data[o + 5], data[o + 6], data[o + 7]),
          );
          assert.ok(dOwn < 5e-5, `segment ${segIdx} vertex error ${(dOwn * 1000).toFixed(3)} mm >= 0.05 mm`);
        } else {
          // Underground skirt drops below spine and tucks horizontally inside the capsule flanks.
          assert.ok(ev.position[1] <= ev.spineY - ROOT_SEG_SKIRT_MIN + ev.radius);
        }
      }

      // Check every upper-surface triangle midpoint (skirt === 0) & outward face winding.
      let worstMidErr = 0;
      for (let t = 0; t < idx.length; t += 3) {
        const i0 = idx[t];
        const i1 = idx[t + 1];
        const i2 = idx[t + 2];
        const sk0 = grid[i0 * 4 + 3];
        const sk1 = grid[i1 * 4 + 3];
        const sk2 = grid[i2 * 4 + 3];
        if (sk0 > 0.5 || sk1 > 0.5 || sk2 > 0.5) continue;
        const p0 = verts[i0].position;
        const p1 = verts[i1].position;
        const p2 = verts[i2].position;
        const mx = (p0[0] + p1[0] + p2[0]) / 3;
        const my = (p0[1] + p1[1] + p2[1]) / 3;
        const mz = (p0[2] + p1[2] + p2[2]) / 3;
        const o = segIdx * ROOT_SEG_FLOATS;
        const dMid = Math.abs(distToTaperedCapsule(mx, my, mz, data[o], data[o + 1], data[o + 2], data[o + 3], data[o + 4], data[o + 5], data[o + 6], data[o + 7]));
        worstMidErr = Math.max(worstMidErr, dMid);

        // Outward face normal check.
        const e1x = p1[0] - p0[0];
        const e1y = p1[1] - p0[1];
        const e1z = p1[2] - p0[2];
        const e2x = p2[0] - p0[0];
        const e2y = p2[1] - p0[1];
        const e2z = p2[2] - p0[2];
        const cx = e1y * e2z - e1z * e2y;
        const cy = e1z * e2x - e1x * e2z;
        const cz = e1x * e2y - e1y * e2x;
        const cl = Math.hypot(cx, cy, cz);
        if (cl > 1e-8) {
          const n0 = verts[i0].normal;
          const dotN = (cx * n0[0] + cy * n0[1] + cz * n0[2]) / cl;
          assert.ok(dotN > 0.7, `triangle ${t / 3} inverted winding (dot=${dotN.toFixed(3)})`);
        }
      }
      assert.ok(worstMidErr < 0.004, `segment ${segIdx} triangle chord error ${(worstMidErr * 1000).toFixed(2)} mm >= 4 mm`);
    }

    // 0.0213 m golf ball check: place spheres along exact outward surface normals at flanks, joints, and tip,
    // verify the closest point distance across all drawn upper triangles is within < 5 mm of ballR.
    const ballR = 0.021335;
    let checkedSpots = 0;
    for (let s = 0; s < nSegs; s++) {
      const segIdx = segOffset + s;
      const evs: [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]][] = [];
      for (let t = 0; t < idx.length; t += 3) {
        const i0 = idx[t];
        const i1 = idx[t + 1];
        const i2 = idx[t + 2];
        if (grid[i0 * 4 + 3] > 0.5 || grid[i1 * 4 + 3] > 0.5 || grid[i2 * 4 + 3] > 0.5) continue;
        evs.push([
          evalRootSegmentVertex(data, segIdx, grid[i0 * 4], grid[i0 * 4 + 1], grid[i0 * 4 + 2], 0).position,
          evalRootSegmentVertex(data, segIdx, grid[i1 * 4], grid[i1 * 4 + 1], grid[i1 * 4 + 2], 0).position,
          evalRootSegmentVertex(data, segIdx, grid[i2 * 4], grid[i2 * 4 + 1], grid[i2 * 4 + 2], 0).position,
        ]);
      }
      const samples: [number, number][] = [
        [0, 0.3],
        [1, 0.2],
        [1, 0.5],
        [1, 0.8],
        [2, 0.5],
        [2, 1.0],
      ];
      for (const [kind, uParam] of samples) {
        for (const deg of [20, 60, 90, 120, 160]) {
          const ev = evalRootSegmentVertex(data, segIdx, kind, uParam, (deg * Math.PI) / 180, 0);
          const bc: [number, number, number] = [
            ev.position[0] + ev.normal[0] * ballR,
            ev.position[1] + ev.normal[1] * ballR,
            ev.position[2] + ev.normal[2] * ballR,
          ];
          const contractDist = distToRootChain(bc[0], bc[1], bc[2], data, segOffset, nSegs);
          // Skip samples on interior joint seams hidden inside a neighboring segment's capsule.
          if (contractDist < ballR - 1e-4) continue;
          let minDrawn = Infinity;
          for (const tri of evs) {
            const d = distPointToTriangle(bc, tri[0], tri[1], tri[2]);
            if (d < minDrawn) minDrawn = d;
          }
          assert.ok(Math.abs(minDrawn - ballR) < 0.005, `ball clearance delta ${(Math.abs(minDrawn - ballR) * 1000).toFixed(2)} mm >= 5 mm`);
          checkedSpots++;
        }
      }
    }
    assert.ok(checkedSpots >= 20, `too few exterior ball spots (${checkedSpots})`);
    segOffset += nSegs;
  }
  geom.dispose();
});

test("Raile stump: single-stem upright below 1.3716 m, 0 mm outside and <= 5 mm inside r(h), shrubs & NaN excluded", () => {
  const B = 0.128;
  // Verify analytical fluted curve + 40-gon chord sag stays strictly in [r(h) - 5 mm, r(h)] across B=0.128.
  for (const rBH of [0.06, 0.25, 0.45]) {
    for (let hi = 0; hi <= 68; hi++) {
      const h = (hi / 68) * 1.3716;
      const rEnv = evalRaileRadius(rBH, B, h);
      const sag40 = rEnv * (1 - Math.cos(Math.PI / 40));
      for (let ai = 0; ai < 16; ai++) {
        const a = (ai / 16) * Math.PI * 2;
        const { r, rEnv: envCheck } = evalStumpFlutedRadius(rBH, B, h, a, 0.37);
        assert.ok(Math.abs(rEnv - envCheck) < 1e-9);
        assert.ok(r <= rEnv + 1e-6, `fluted radius ${r} exceeded Raile envelope ${rEnv} at h=${h}`);
        assert.ok(rEnv - (r - sag40) < 0.005, `total inward offset + 40-gon sag ((${((rEnv - r + sag40) * 1000).toFixed(2)} mm)) >= 5 mm`);
      }
    }
  }

  // Multi-stem broadleaf (Silver birch) becomes single-stem upright below 1.3716 m when singleStem is set.
  const birch = byName("Silver birch");
  const grownBirch = growTree(birch, { height: 11, crownRadius: 3.2, crownBase: 2.2, trunkRadius: 0.22 }, 42, undefined, { singleStem: true });
  const sk = grownBirch.skeleton;
  for (let i = 0; i < sk.x.length; i++) {
    if (sk.parent[i] >= 0 && sk.order[i] === 0 && sk.y[i] <= 1.3716 + 0.05) {
      assert.ok(Math.hypot(sk.x[i], sk.z[i]) < 1e-5, `stump main trunk leaned at h=${sk.y[i].toFixed(2)}: (${sk.x[i]}, ${sk.z[i]})`);
    }
  }
  const nearWood = woodPieces([grownBirch], NEAR, false);
  const footPos = nearWood.attributes.position.array;
  const footRad = nearWood.attributes.aRadial.array;
  const footOrder = nearWood.attributes.aWood.array;
  // Main stem below 1.3716 m should have STUMP_FOOT_SIDES vertices per ring and no secondary stems starting at h=0.
  let mainRingsNearGround = 0;
  for (let v = 0; v < footPos.length / 3; v++) {
    if (footOrder[4 * v + 1] === 0 && footPos[3 * v + 1] >= -0.001 && footPos[3 * v + 1] <= 0.001 && footRad[4 * v + 3] > 0.05) {
      mainRingsNearGround++;
    }
  }
  assert.equal(mainRingsNearGround, 40, "singleStem foot ring should have STUMP_FOOT_SIDES (40) vertices");

  // Short tree with crownBase < 1.3716 m + shrub + NaN trunkRadius exclusion via createTrees:
  const oakIdx = ALL_SPECIES.findIndex((s) => s.name === "Oak");
  const gorseIdx = ALL_SPECIES.findIndex((s) => s.name === "Gorse");
  const birchIdx = ALL_SPECIES.findIndex((s) => s.name === "Silver birch");
  const palmIdx = ALL_SPECIES.findIndex((s) => s.name === "Canary date palm");

  const t = createTrees({
    trees: [
      { x: 0, y: 0, z: 0, species: oakIdx, height: 14, crownRadius: 4, crownBase: 3, trunkRadius: 0.35 },
      { x: 10, y: 0, z: 0, species: oakIdx, height: 2.2, crownRadius: 1.1, crownBase: 0.8, trunkRadius: 0.06 },
      { x: 20, y: 0, z: 0, species: birchIdx, height: 10, crownRadius: 3, crownBase: 2.0, trunkRadius: 0.18 },
      { x: 30, y: 0, z: 0, species: gorseIdx },
      { x: 40, y: 0, z: 0, species: oakIdx, height: 3, crownRadius: 1.4, crownBase: 1.0, trunkRadius: NaN },
      { x: 50, y: 0, z: 0, species: palmIdx, height: 9, crownRadius: 3.5, crownBase: 7.0, trunkRadius: 0.25 },
    ],
    species: ALL_SPECIES,
    stump: 0.128,
    ownRoots: true,
    roots: [{ tree: 0, points: [[0, 0, 0, 0.15], [1.2, 0.04, 0.2, 0.03]] }],
  });

  // Birch variant must be grown single-stem; Gorse & NaN-trunk must NOT have singleStem or stump.
  const placements = t.plan.placements;
  assert.equal(t.plan.variants[placements[0].variant].singleStem, true);
  assert.equal(t.plan.variants[placements[2].variant].singleStem, true);
  assert.equal(Boolean(t.plan.variants[placements[3].variant].singleStem), false);
  assert.equal(Boolean(t.plan.variants[placements[4].variant].singleStem), false);
  assert.equal(t.plan.variants[placements[5].variant].singleStem, true);

  // Toggling setRoots updates without throwing and grows host-root capacity dynamically.
  t.setRoots([
    { tree: 0, points: [[0, 0, 0, 0.15], [1.2, 0.04, 0.2, 0.03], [1.8, -0.02, 0.5, 0.015]] },
    { tree: 2, points: [[10, 0, 0, 0.1], [10.8, 0.02, 0.4, 0.02]] },
  ]);
  t.setRoots(null);
  t.dispose();
});

test("trees without roots, ownRoots, or stump keep identical variants and placements to 0.2.0 defaults", () => {
  const oakIdx = ALL_SPECIES.findIndex((s) => s.name === "Oak");
  const pineIdx = ALL_SPECIES.findIndex((s) => s.name === "Scots pine");
  const birchIdx = ALL_SPECIES.findIndex((s) => s.name === "Silver birch");
  const list = [
    { x: 0, y: 0, z: 0, species: oakIdx },
    { x: 15, y: 0, z: 5, species: pineIdx },
    { x: -12, y: 0, z: -8, species: birchIdx },
  ];
  const a = createTrees({ trees: list, species: ALL_SPECIES });
  const b = createTrees({ trees: list, species: ALL_SPECIES, ownRoots: true });
  assert.deepEqual(a.plan, b.plan);
  assert.deepEqual(a.pieces, b.pieces);
  assert.equal(growTreePublic(ALL_SPECIES[oakIdx], { height: 12, crownRadius: 4, crownBase: 3, trunkRadius: 0.3 }, 7).skeleton.x.length > 0, true);
  a.dispose();
  b.dispose();
});
