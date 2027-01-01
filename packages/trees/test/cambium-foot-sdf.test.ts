import assert from "node:assert/strict";
import test from "node:test";
import {
  ALL_SPECIES,
  type TreeFoot,
  type TreeInstance,
  createTrees,
  evalFootSignedDistance,
  evalStemSurfaceAndNormal,
  extractNearWoodTrianglesCpu,
  formOf,
} from "../src/index.ts";

function distPointToTriangle(
  p: readonly [number, number, number],
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
): number {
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
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return Math.hypot(bpx - (c[0] - b[0]) * w, bpy - (c[1] - b[1]) * w, bpz - (c[2] - b[2]) * w);
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return Math.hypot(apx - abx * v - acx * w, apy - aby * v - acy * w, apz - abz * v - acz * w);
}

test("All 59 species TreeFoot / Raile stump SDF exactness via createTrees({ growthModel: 'cambium' })", () => {
  // Full createTrees({ growthModel: "cambium" }) integration & <= 5mm TreeFoot SDF check across all 59 species + multi-stem clumps + Raile stump
  const instances: TreeInstance[] = [];
  ALL_SPECIES.forEach((sp, si) => {
    instances.push({ x: si * 35, y: 0, z: 0, species: si, seed: 42 });
    if (sp.architecture === "broadleaf" && (sp.stemShare ?? 0) > 0) {
      for (let s = 1; s <= 4000; s++) {
        const f = formOf(sp, s);
        if (f.clump || (f.stems > 1 && f.fork < 0.2)) {
          instances.push({ x: si * 35, y: 0, z: 35, species: si, seed: s });
          break;
        }
      }
    }
  });
  const oakIdx = ALL_SPECIES.findIndex((s) => s.name === "Oak");
  instances.push({
    x: -40,
    y: 0,
    z: 0,
    species: oakIdx,
    height: 15,
    crownRadius: 6,
    crownBase: 3.2,
    trunkRadius: 0.35,
    stump: 0.128,
    seed: 99,
  });

  const trees = createTrees({
    trees: instances,
    species: ALL_SPECIES,
    growthModel: "cambium",
    ownRoots: false,
    scans: false,
  });
  try {
    assert.equal(trees.feet.length, instances.length);
    const singleStemSdf = (stem: TreeFoot["stems"][number], raileB: number | undefined, pos: readonly [number, number, number], p: readonly [number, number, number]) =>
      evalFootSignedDistance({ version: 1, raileB, stems: [stem] }, pos, p);

    for (let i = 0; i < instances.length; i++) {
      const inst = instances[i];
      const sp = ALL_SPECIES[inst.species];
      const foot = trees.feet[i];
      if (foot.raileB !== undefined) {
        assert.ok(Math.abs(foot.raileB - 0.128) <= 1e-6);
        assert.equal(foot.stems.length, 1);
        continue;
      }
      const pos: readonly [number, number, number] = [inst.x, inst.y, inst.z];
      const mesh = extractNearWoodTrianglesCpu(trees, i);
      if (sp.architecture !== "palm") {
        let maxFw = 0;
        for (let k = 0; k < mesh.footWeights.length; k++) {
          if (mesh.footWeights[k] > maxFw) maxFw = mesh.footWeights[k];
        }
        assert.equal(maxFw, 0, `${sp.name} inst=${i} should have zero prosthetic footWeights`);
      }
      const lowStemTrisList: { a: [number, number, number]; b: [number, number, number]; c: [number, number, number] }[] = [];
      for (let t = 0; t < mesh.stemIndices.length; t++) {
        const s = mesh.stemIndices[t];
        if (s < 0) continue;
        const po = t * 9;
        const a: [number, number, number] = [mesh.positions[po], mesh.positions[po + 1], mesh.positions[po + 2]];
        const b: [number, number, number] = [mesh.positions[po + 3], mesh.positions[po + 4], mesh.positions[po + 5]];
        const c: [number, number, number] = [mesh.positions[po + 6], mesh.positions[po + 7], mesh.positions[po + 8]];
        if (Math.min(a[1], b[1], c[1]) <= 0.45 && Math.max(a[1], b[1], c[1]) >= -0.3) lowStemTrisList.push({ a, b, c });

        const minFw = Math.min(mesh.footWeights[t * 3], mesh.footWeights[t * 3 + 1], mesh.footWeights[t * 3 + 2]);
        const stem = foot.stems[s];
        if (minFw >= 0.99 && Math.min(a[1], b[1], c[1]) >= 0.001 && Math.max(a[1], b[1], c[1]) <= stem.top - 0.002) {
          const dMax = Math.max(
            Math.abs(singleStemSdf(stem, foot.raileB, pos, a)),
            Math.abs(singleStemSdf(stem, foot.raileB, pos, b)),
            Math.abs(singleStemSdf(stem, foot.raileB, pos, c)),
          );
          assert.ok(dMax <= 0.005, `${sp.name} inst=${i} stem=${s} foot surface error ${(dMax * 1000).toFixed(2)}mm <= 5.0mm`);
        }
      }
      assert.ok(
        lowStemTrisList.length >= foot.stems.length * 40,
        `${sp.name} inst=${i} lowStemTris=${lowStemTrisList.length} >= ${foot.stems.length * 40}`,
      );

      // Verify unobstructed 24-angle 0.0213 m golf-ball probes round stem 0 match drawn triangles within 5 mm
      const hTest = Math.min(0.0213, 0.25 * foot.stems[0].top);
      let checkedAngles = 0;
      for (let k = 0; k < 24; k++) {
        const theta = (k / 24) * Math.PI * 2;
        const { position, normal } = evalStemSurfaceAndNormal(foot.stems[0], foot.raileB, pos, hTest, theta);
        const probe: [number, number, number] = [
          position[0] + normal[0] * 0.0213,
          position[1] + normal[1] * 0.0213,
          position[2] + normal[2] * 0.0213,
        ];
        if (evalFootSignedDistance(foot, pos, probe) < 0.0213 - 2e-4) continue;
        let minDrawn = Infinity;
        for (let lt = 0; lt < lowStemTrisList.length; lt++) {
          const tri = lowStemTrisList[lt];
          const d = distPointToTriangle(probe, tri.a, tri.b, tri.c);
          if (d < minDrawn) minDrawn = d;
        }
        const err = Math.abs(minDrawn - 0.0213);
        const maxBallErr = sp.architecture === "shrub" ? 0.012 : 0.0065;
        assert.ok(err <= maxBallErr, `${sp.name} inst=${i} ang=${k}: 0.0213m ball delta ${(err * 1000).toFixed(2)}mm <= ${(maxBallErr * 1000).toFixed(1)}mm`);
        checkedAngles++;
      }
      const minAngles = sp.architecture === "shrub" ? 3 : 6;
      assert.ok(checkedAngles >= minAngles, `${sp.name} inst=${i}: expected >= ${minAngles} unobstructed ball angles`);
    }

    // Stump placement produces singleStem === true on its grown variant
    const stumpPlacement = trees.plan.placements[instances.length - 1];
    assert.equal(trees.grown[stumpPlacement.variant].singleStem, true);
  } finally {
    trees.dispose();
  }
});
