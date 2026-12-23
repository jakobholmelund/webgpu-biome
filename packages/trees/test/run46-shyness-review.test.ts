import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, type GrownTree, decodeCambiumDna, encodeCambiumDna, growCambiumTree } from "../src/index.ts";
import { type Point, WoodIndex, separation } from "../src/cambium/clearance.ts";
import { TIER_SHAPES, splitNearWoodPieces } from "../src/geometry.ts";
import { variantFor } from "../tools/calibration/metrics.mjs";
import { seedSets } from "../tools/calibration/search.mjs";
import { LEGACY_OAK_DNA, LEGACY_SPRUCE_DNA, LEGACY_STONE_PINE_DNA } from "./legacyFixture.ts";

type Pt3 = readonly [number, number, number];
const minus = (a: Pt3, b: Pt3): Pt3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Pt3, b: Pt3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = ([x, y, z]: Pt3, [u, v, w]: Pt3): Pt3 => [y * w - z * v, z * u - x * w, x * v - y * u];

function cuts(face: readonly Pt3[], tri: readonly [Pt3, Pt3, Pt3]): boolean {
  const [a, b, c] = tri;
  const u = minus(b, a);
  const v = minus(c, a);
  for (let i = 0; i < 3; i++) {
    const d = minus(face[(i + 1) % 3], face[i]);
    const s = minus(face[i], a);
    const p = cross(d, v);
    const q = cross(s, u);
    const det = dot(u, p);
    if (Math.abs(det) < 1e-18) continue;
    const t = dot(v, q) / det;
    const r = dot(s, p) / det;
    const w = dot(d, q) / det;
    if (t > 1e-7 && t < 1 - 1e-7 && r > 0 && w > 0 && r + w < 1) return true;
  }
  return false;
}

function measureBarkCrossings(tree: GrownTree): number {
  const { parent, radius, count, x, y, z } = tree.skeleton;
  const height = tree.size.height;
  const wood = new WoodIndex(height * 0.022);
  const flags: [number, number][] = [];
  const groups = new Map<number, [Pt3, Pt3, Pt3][]>();
  const point = (j: number): Point => [x[j], y[j], z[j]];
  const collar = (j: number, k: number): boolean => {
    for (let u = j, i = 0; u >= 0 && i <= 5; u = parent[u], i++) {
      for (let v = k, l = 0; v >= 0 && l <= 5; v = parent[v], l++) if (u === v) return true;
    }
    return false;
  };
  for (let j = 0; j < count; j++) {
    const p = parent[j];
    if (p < 0 || y[j] < height * 0.17 || radius[j] < height * 0.00075) continue;
    const a = point(p);
    const b = point(j);
    const r1 = radius[j];
    const r0 = Math.min(radius[p], 1.25 * r1);
    for (const e of wood.near(a, b, Math.max(r0, r1))) {
      if (collar(j, e.to) || separation(a, b, r0, r1, e) >= 0) continue;
      flags.push([j, e.to]);
      groups.set(j, []);
      groups.set(e.to, []);
    }
    wood.add({ tree, from: p, to: j, a, b, r0, r1 });
  }
  if (!flags.length) return 0;
  const { upper } = splitNearWoodPieces([tree], TIER_SHAPES[0]);
  const idx = upper.index;
  const n = upper.vertexNodes;
  if (!n) throw new Error("Expected vertexNodes on near-wood mesh");
  const pos = upper.attributes.position.array as Float32Array;
  const rad = upper.attributes.aRadial.array as Float32Array;
  const vertex = (i: number): Pt3 => {
    const r = rad[4 * i + 3];
    return [pos[3 * i] + rad[4 * i] * r, pos[3 * i + 1] + rad[4 * i + 1] * r, pos[3 * i + 2] + rad[4 * i + 2] * r];
  };
  for (let i = 0; i < idx.length; i += 3) {
    const p = idx[i];
    const q = idx[i + 1];
    const r = idx[i + 2];
    if (!groups.has(n[p]) && !groups.has(n[q]) && !groups.has(n[r])) continue;
    const f: [Pt3, Pt3, Pt3] = [vertex(p), vertex(q), vertex(r)];
    for (const k of new Set([n[p], n[q], n[r]])) groups.get(k)?.push(f);
  }
  let crossings = 0;
  for (const [j, k] of flags) {
    const ga = groups.get(j) ?? [];
    const gb = groups.get(k) ?? [];
    if (ga.some((a) => gb.some((b) => cuts(a, b) || cuts(b, a)))) crossings++;
  }
  return crossings;
}

function auditTree(tree: GrownTree) {
  const { count, parent, order, x, y, z } = tree.skeleton;
  const height = tree.size.height;
  const live = (i: number) => !tree.nodeState || tree.nodeState[i] === 1;
  const familyId = new Int32Array(count);
  let maxY = 0;
  for (let i = 0; i < count; i++) {
    const p = parent[i];
    if (live(i)) maxY = Math.max(maxY, y[i]);
    if (p < 0) familyId[i] = i;
    else if (order[i] === 1 && order[p] === 0) familyId[i] = i;
    else familyId[i] = familyId[p];
  }
  const apexNodes: { x: number; y: number; z: number }[] = [];
  for (let i = 0; i < count; i++) {
    if (live(i) && y[i] >= 0.92 * maxY) apexNodes.push({ x: x[i], y: y[i], z: z[i] });
  }
  apexNodes.sort((a, b) => b.y - a.y);
  const clusters: { x: number; y: number; z: number }[] = [];
  const sep = Math.max(0.25, 0.06 * height);
  for (const pt of apexNodes) {
    if (!clusters.some((c) => Math.hypot(c.x - pt.x, c.z - pt.z) <= sep)) clusters.push(pt);
  }
  const twigs = tree.cambium?.twigs;
  let twigCount = 0;
  let interBoughOverlap = 0;
  if (twigs && twigs.count > 0) {
    twigCount = twigs.count;
    const margin = Math.max(0.25, Math.min(0.75, 0.035 * height));
    const inv = 1 / margin;
    const grid = new Map<number, { x: number; y: number; z: number; fam: number }[]>();
    const key = (ix: number, iy: number, iz: number) => Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791);
    const pts: { x: number; y: number; z: number; fam: number }[] = [];
    for (let i = 0; i < twigs.count; i++) {
      const ni = twigs.nodeIndex[i];
      const fam = ni >= 0 && ni < count ? familyId[ni] : -1;
      const pt = { x: twigs.x[i], y: twigs.y[i], z: twigs.z[i], fam };
      pts.push(pt);
      const k = key(Math.floor(pt.x * inv), Math.floor(pt.y * inv), Math.floor(pt.z * inv));
      let bin = grid.get(k);
      if (!bin) grid.set(k, (bin = []));
      bin.push(pt);
    }
    const m2 = margin * margin;
    for (const pt of pts) {
      const ix = Math.floor(pt.x * inv);
      const iy = Math.floor(pt.y * inv);
      const iz = Math.floor(pt.z * inv);
      let hit = false;
      outer: for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            const bin = grid.get(key(ix + dx, iy + dy, iz + dz));
            if (!bin) continue;
            for (const o of bin) {
              if (o.fam !== pt.fam && (pt.x - o.x) ** 2 + (pt.y - o.y) ** 2 + (pt.z - o.z) ** 2 <= m2) {
                hit = true;
                break outer;
              }
            }
          }
        }
      }
      if (hit) interBoughOverlap++;
    }
  }
  return {
    crossings: measureBarkCrossings(tree),
    establishedForks: tree.cambium?.scaffold?.establishedForks ?? 0,
    apexClusters: clusters.length,
    interBoughTwigPct: twigCount ? +((100 * interBoughOverlap) / twigCount).toFixed(1) : 0,
  };
}

test("CDNA1 codec round-trips pathReview and boughShyness and truncates trailing zeros", () => {
  const dec = decodeCambiumDna(LEGACY_OAK_DNA);
  assert.equal(dec.pathReview, 0);
  assert.equal(dec.boughShyness, 0);
  assert.equal(encodeCambiumDna({ ...dec, pathReview: 0, boughShyness: 0 }), LEGACY_OAK_DNA);

  const enc = encodeCambiumDna({ ...dec, pathReview: 0.85, boughShyness: 0.72 });
  const rt = decodeCambiumDna(enc);
  assert.equal(rt.pathReview, 0.85);
  assert.equal(rt.boughShyness, 0.72);
});

test("Oak keeps its planned forks under lateralClearance and Stage A pathReview cuts crossings >50%", () => {
  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const trainSeed = seedSets(oak, 61823047, [4, 8, 6]).train[0];
  const v = variantFor(oak, trainSeed);
  const baseDec = decodeCambiumDna(oak.dna!);

  // A step without a free heading keeps its course. It must not end the axis and everything planned beyond it.
  const crowdedDna = encodeCambiumDna({ ...baseDec, lateralClearance: 1, pathReview: 0, boughShyness: 0 });
  const crowdedTree = growCambiumTree({ ...oak, dna: crowdedDna }, v.size, v.seed);
  assert.ok((crowdedTree.cambium?.scaffold?.establishedForks ?? 0) >= 70);

  // Control without pathReview / lateralClearance vs Stage A pathReview + lateralClearance
  const ctrlDna = encodeCambiumDna({
    ...baseDec,
    lateralClearance: 0,
    pathReview: 0,
    boughShyness: 0,
    fineBranching: 0.9,
    sprayFill: 0.55,
  });
  const ctrlTree = growCambiumTree({ ...oak, dna: ctrlDna }, v.size, v.seed);
  const ctrlAudit = auditTree(ctrlTree);

  const stageADna = encodeCambiumDna({
    ...baseDec,
    lateralClearance: 1,
    pathReview: 0.9,
    boughShyness: 0,
    fineBranching: 0.46,
    sprayFill: 0.45,
  });
  const stageATree = growCambiumTree({ ...oak, dna: stageADna }, v.size, v.seed);
  const stageAAudit = auditTree(stageATree);

  assert.ok(stageAAudit.establishedForks >= 70, `Expected >= 70 established forks, got ${stageAAudit.establishedForks}`);
  assert.ok(
    stageAAudit.crossings <= ctrlAudit.crossings * 0.5,
    `Expected crossings <= 50% of control (${ctrlAudit.crossings}), got ${stageAAudit.crossings}`,
  );
});

test("Stage B boughShyness stays selective and opens inter-bough space on Spruce and Oak", () => {
  const spruce = ALL_SPECIES.find((s) => s.name === "Spruce")!;
  const spSeed = seedSets(spruce, 61823047, [4, 8, 6]).train[0];
  const vs = variantFor(spruce, spSeed);
  const spBaseDna = encodeCambiumDna({ ...decodeCambiumDna(LEGACY_SPRUCE_DNA), boughShyness: 0 });
  const spBaseTree = growCambiumTree({ ...spruce, dna: spBaseDna }, vs.size, vs.seed);
  const spBaseAudit = auditTree(spBaseTree);

  const spShyDna = encodeCambiumDna({
    ...decodeCambiumDna(LEGACY_SPRUCE_DNA),
    boughCoordination: 0.52,
    shadeResponse: 0.44,
    innerShootReduction: 0.24,
    boughShyness: 0.85,
  });
  const spShyTree = growCambiumTree({ ...spruce, dna: spShyDna }, vs.size, vs.seed);
  const spShyAudit = auditTree(spShyTree);
  const spStats = spShyTree.cambium?.shyness;

  assert.equal(spShyAudit.crossings, 0);
  assert.equal(spShyAudit.apexClusters, 1);
  assert.ok(
    spShyAudit.interBoughTwigPct < spBaseAudit.interBoughTwigPct,
    `Expected Spruce interBoughTwigPct < ${spBaseAudit.interBoughTwigPct}, got ${spShyAudit.interBoughTwigPct}`,
  );
  assert.ok(spStats && spStats.sprayChecks > 0);
  const spSprayRate = spStats.sprayTrimmed / spStats.sprayChecks;
  assert.ok(spSprayRate >= 0.02 && spSprayRate <= 0.65, `Spruce spray trim rate out of selective bounds: ${spSprayRate}`);

  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const os = seedSets(oak, 61823047, [4, 8, 6]).train[0];
  const vo = variantFor(oak, os);
  const oakShyDna = encodeCambiumDna({
    ...decodeCambiumDna(oak.dna!),
    lateralClearance: 1,
    pathReview: 0.9,
    boughShyness: 0.8,
    fineBranching: 0.46,
    sprayFill: 0.45,
  });
  const oakShyTree = growCambiumTree({ ...oak, dna: oakShyDna }, vo.size, vo.seed);
  const oakStats = oakShyTree.cambium?.shyness;
  assert.ok(oakStats && oakStats.shootChecks > 0);
  const shootRate = oakStats.shootSteered / oakStats.shootChecks;
  assert.ok(shootRate <= 0.70, `Oak shoot steer rate too global: ${shootRate}`);
});

// (The timeout is only there to end a hang. How long a tree takes to grow is not limited.)
test("Pooled arena resets planned state and finishes unplanned pathReview trees without Infinity hangs", { timeout: 300_000 }, () => {
  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const stone = ALL_SPECIES.find((s) => s.name === "Stone pine")!;
  const spruce = ALL_SPECIES.find((s) => s.name === "Spruce")!;
  const vo = variantFor(oak, seedSets(oak, 61823047, [4, 8, 6]).selection[0]);
  const vs = variantFor(stone, seedSets(stone, 61823047, [4, 8, 6]).selection[0]);
  const vsp = variantFor(spruce, seedSets(spruce, 61823047, [4, 8, 6]).selection[0]);

  const oakDna = encodeCambiumDna({ ...decodeCambiumDna(LEGACY_OAK_DNA), lateralClearance: 1, pathReview: 0.92, boughShyness: 0.8 });
  const stoneDna = encodeCambiumDna({ ...decodeCambiumDna(LEGACY_STONE_PINE_DNA), pathReview: 0.9, boughShyness: 0.82 });
  const spruceDna = encodeCambiumDna({ ...decodeCambiumDna(LEGACY_SPRUCE_DNA), pathReview: 0.85, boughShyness: 0.85 });

  for (const [sp, dna, v] of [[oak, oakDna, vo], [stone, stoneDna, vs], [spruce, spruceDna, vsp]] as const) {
    const tree = growCambiumTree({ ...sp, dna }, v.size, v.seed);
    assert.ok(tree.skeleton.count > 10);
    for (let i = 0; i < tree.skeleton.count; i++) {
      assert.ok(Number.isFinite(tree.skeleton.x[i]) && Number.isFinite(tree.skeleton.y[i]) && Number.isFinite(tree.skeleton.z[i]));
    }
  }
});
