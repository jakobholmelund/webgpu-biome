import assert from "node:assert/strict";
import test from "node:test";
import { cambiumTreeAsGrown } from "../src/cambium.ts";
import { planScaffold } from "../src/cambium/scaffold.ts";
import {
  ALL_SPECIES,
  type CambiumDna,
  decodeCambiumDna,
  encodeCambiumDna,
  growCambiumTree,
  simulateCambiumTree,
  speciesToCambiumDna,
} from "../src/index.ts";
import { countBoughForks, measureBoughLaterals, measureBoughSweep } from "../tools/boughs.mjs";
import { LEGACY_BEECH_DNA, LEGACY_OAK_DNA } from "./legacyFixture.ts";

/** A tree as its plan, its growth and the fit to its size leave it, before the wood between its limbs and its leaves is laid (src/cambium/ramify.ts): there a plan's forks are counted. */
const asGrown = (...args: Parameters<typeof cambiumTreeAsGrown>) => cambiumTreeAsGrown(...args).tree;

const beech = { ...ALL_SPECIES.find((species) => species.name === "Beech")!, dna: LEGACY_BEECH_DNA };
const oakLegacy = { ...ALL_SPECIES.find((species) => species.name === "Oak")!, dna: LEGACY_OAK_DNA };
const legacyCode = beech.dna;
const payloadOf = (code: string) =>
  JSON.parse(Buffer.from(code.slice("CDNA1-".length), "base64url").toString("utf8")) as { g: number[] };

test("Cambium stem loci extend CDNA1 and preserve canonical legacy codes", () => {
  const legacy = decodeCambiumDna(legacyCode);
  assert.equal(payloadOf(legacyCode).g.length, 49);
  assert.equal(legacy.scaffoldSpacing, 0);
  assert.equal(legacy.clearStemFraction, 0);
  assert.equal(legacy.axisPersistence, 0);
  assert.equal(legacy.gapColonization, 0);
  assert.equal(encodeCambiumDna(legacy), legacyCode);

  for (const length of [31, 37, 41, 47]) {
    const payload = payloadOf(legacyCode);
    payload.g = payload.g.slice(0, length);
    const olderCode = `CDNA1-${Buffer.from(JSON.stringify(payload)).toString("base64url")}`;
    const older = decodeCambiumDna(olderCode);
    assert.equal(older.scaffoldSpacing, 0);
    assert.equal(older.clearStemFraction, 0);
    assert.equal(older.axisPersistence, 0);
    const canonical = encodeCambiumDna(older);
    assert.equal(payloadOf(canonical).g.length, 49);
    assert.equal(encodeCambiumDna(decodeCambiumDna(canonical)), canonical);
  }

  const extended = encodeCambiumDna({ ...legacy, scaffoldSpacing: 0.071, clearStemFraction: 0.36 });
  assert.deepEqual(payloadOf(extended).g, [...payloadOf(legacyCode).g, 0.071, 0.36]);
  const decoded = decodeCambiumDna(extended);
  assert.equal(decoded.scaffoldSpacing, 0.071);
  assert.equal(decoded.clearStemFraction, 0.36);
  assert.equal(encodeCambiumDna(decoded), extended);
  assert.equal(decoded.axisPersistence, 0);

  const persistent = encodeCambiumDna({ ...decoded, axisPersistence: 0.62 });
  assert.deepEqual(payloadOf(persistent).g, [...payloadOf(extended).g, 0.62]);
  assert.equal(decodeCambiumDna(persistent).axisPersistence, 0.62);
  assert.equal(encodeCambiumDna(decodeCambiumDna(persistent)), persistent);
  assert.equal(encodeCambiumDna({ ...decodeCambiumDna(persistent), axisPersistence: 0 }), extended);
  assert.equal(encodeCambiumDna({ ...legacy, axisPersistence: 0 }), legacyCode);
  const withGaps = encodeCambiumDna({ ...legacy, gapColonization: 0.6 });
  assert.deepEqual(payloadOf(withGaps).g, [...payloadOf(legacyCode).g, 0, 0, 0, 0.6]);
  assert.equal(encodeCambiumDna(decodeCambiumDna(withGaps)), withGaps);
  assert.equal(encodeCambiumDna({ ...decodeCambiumDna(persistent), gapColonization: 0 }), persistent);
  assert.equal(encodeCambiumDna({ ...decodeCambiumDna(withGaps), gapColonization: 0 }), legacyCode);
});

test("Cambium species compilation honors serialized phyllotaxis and divergence", () => {
  const traits = { ...beech, phyllotaxis: "opposite" as const };
  const dna = encodeCambiumDna({ ...decodeCambiumDna(legacyCode), phyllotaxis: "whorled", divergenceDeg: 113.5 });
  const serialized = speciesToCambiumDna({ ...traits, dna });
  assert.equal(serialized.phyllotaxis, "whorled");
  assert.equal(serialized.divergenceDeg, 113.5);
  const uncalibrated = speciesToCambiumDna({ ...traits, dna: undefined });
  assert.equal(uncalibrated.phyllotaxis, "opposite");
  assert.equal(uncalibrated.divergenceDeg, 90);
});

test("Cambium stem loci distribute scaffolds on anonymous non-pine trees", () => {
  const original = speciesToCambiumDna(beech);
  const anonymous = { ...original, name: "Unnamed trial" };
  const simulate = (dna: CambiumDna) =>
    simulateCambiumTree(dna, 42, { years: dna.matureYears, computeShadows: false });
  const scaffoldHeights = ({ skeleton }: ReturnType<typeof simulate>) => {
    const heights: number[] = [];
    for (let i = 1; i < skeleton.count; i++) {
      const parent = skeleton.parent[i];
      if (parent >= 0 && skeleton.order[parent] === 0 && skeleton.order[i] === 1 && skeleton.radius[i] > 0.09) {
        heights.push(skeleton.y[parent]);
      }
    }
    assert.ok(heights.length > 0, "the tree grows substantial trunk-attached scaffolds");
    return heights;
  };

  const baseline = simulate(anonymous);
  const spacedDna = { ...anonymous, scaffoldSpacing: 0.07 };
  const spaced = simulate(spacedDna);
  const renamed = simulate({ ...spacedDna, name: "Another nursery selection" });
  assert.deepEqual(spaced.skeleton, renamed.skeleton);
  assert.deepEqual(spaced.twigs, renamed.twigs);
  assert.deepEqual(spaced.skeleton, simulate(spacedDna).skeleton);

  const baselineHeights = scaffoldHeights(baseline);
  const spacedHeights = scaffoldHeights(spaced);
  assert.ok(Math.max(...spacedHeights) > Math.max(...baselineHeights) + 1);
  const clearedHeights = scaffoldHeights(simulate({ ...spacedDna, clearStemFraction: 0.35 }));
  assert.ok(Math.min(...clearedHeights) > Math.min(...spacedHeights) + 2);
});

test("Cambium axis persistence gives fine forks a longer continuation and a shorter side shoot", () => {
  const dna = { ...speciesToCambiumDna(beech), name: "Unnamed nursery selection" };
  const measureForks = (seed: number, axisPersistence: number) => {
    const { skeleton } = simulateCambiumTree({ ...dna, axisPersistence }, seed, {
      years: dna.matureYears,
      computeShadows: false,
    });
    assert.equal(skeleton.parent[0], -1);
    const children: number[][] = Array.from({ length: skeleton.count }, () => []);
    for (let i = 1; i < skeleton.count; i++) {
      const parent = skeleton.parent[i];
      assert.ok(parent >= 0 && parent < i, `node ${i} has a valid preceding parent`);
      children[parent].push(i);
    }

    const segment = (from: number, to: number) => [
      skeleton.x[to] - skeleton.x[from], skeleton.y[to] - skeleton.y[from], skeleton.z[to] - skeleton.z[from],
    ];
    let forks = 0;
    let angleGap = 0;
    let shortOverLong = 0;
    let longerContinuations = 0;
    for (let i = 1; i < skeleton.count; i++) {
      if (skeleton.order[i] < 2 || children[i].length !== 2) continue;
      const [a, b] = children[i];
      if (children[a].length || children[b].length || Math.max(skeleton.radius[a], skeleton.radius[b]) > 0.015) continue;
      const incoming = segment(skeleton.parent[i], i);
      const armA = segment(i, a);
      const armB = segment(i, b);
      const incomingLength = Math.hypot(...incoming);
      const lengthA = Math.hypot(...armA);
      const lengthB = Math.hypot(...armB);
      if (Math.min(incomingLength, lengthA, lengthB) < 0.1) continue;
      const departure = (arm: number[], length: number) => {
        const dot = arm.reduce((sum, component, axis) => sum + component * incoming[axis], 0);
        return Math.acos(Math.max(-1, Math.min(1, dot / (length * incomingLength)))) * 180 / Math.PI;
      };
      const angleA = departure(armA, lengthA);
      const angleB = departure(armB, lengthB);
      angleGap += Math.abs(angleA - angleB);
      shortOverLong += Math.min(lengthA, lengthB) / Math.max(lengthA, lengthB);
      if ((angleA < angleB && lengthA > lengthB) || (angleB < angleA && lengthB > lengthA)) longerContinuations++;
      forks++;
    }
    assert.ok(forks >= 20, `seed ${seed} yielded enough fine terminal forks`);
    return { angleGap: angleGap / forks, shortOverLong: shortOverLong / forks, continuationShare: longerContinuations / forks };
  };

  for (const seed of [7, 17, 42]) {
    const even = measureForks(seed, 0);
    const persistent = measureForks(seed, 0.88);
    assert.ok(persistent.angleGap > even.angleGap + 8, `seed ${seed} has more asymmetric departure angles`);
    assert.ok(persistent.shortOverLong < even.shortOverLong - 0.15, `seed ${seed} grows less equal arm lengths`);
    assert.ok(persistent.continuationShare > 0.85, `seed ${seed} usually gives the longer arm the straighter path`);
  }
});

test("light-responsive lateral growth is deterministic and independent of the species name", () => {
  const original = speciesToCambiumDna(beech);
  const grow = (dna: CambiumDna) => simulateCambiumTree(dna, 42, { years: dna.matureYears, computeShadows: false });
  const gapDna = { ...original, gapColonization: 0.65 };
  const baseline = grow({ ...original, gapColonization: 0 }).skeleton;
  const activated = grow(gapDna);
  const renamed = grow({ ...gapDna, name: "Anonymous selection" });
  assert.deepEqual(renamed.skeleton, activated.skeleton);
  assert.deepEqual(renamed.twigs, activated.twigs);
  const forks = (s: typeof baseline) => {
    const daughters = new Uint16Array(s.count);
    for (let i = 1; i < s.count; i++) {
      assert.ok(s.parent[i] >= 0 && s.parent[i] < i);
      if (s.radius[i] > 0.026) daughters[s.parent[i]]++;
    }
    return daughters.filter((n, i) => n >= 2 && s.order[i] > 0).length;
  };
  assert.ok(forks(activated.skeleton) > forks(baseline));
});

test("optional scaffold fork loci round-trip without expanding older genomes", () => {
  const original = decodeCambiumDna(legacyCode);
  const withColonization = encodeCambiumDna({ ...original, gapColonization: 0.57 });
  const decoded = decodeCambiumDna(withColonization);
  assert.equal(decoded.scaffoldForkRun, 0);
  assert.equal(decoded.scaffoldDaughterRatio, 0);

  const edited = encodeCambiumDna({ ...decoded, scaffoldForkRun: 0.117, scaffoldDaughterRatio: 0.74 });
  assert.deepEqual(payloadOf(edited).g, [...payloadOf(withColonization).g, 0.117, 0.74]);
  assert.equal(encodeCambiumDna(decodeCambiumDna(edited)), edited);
  assert.equal(encodeCambiumDna({ ...decodeCambiumDna(edited), scaffoldForkRun: 0, scaffoldDaughterRatio: 0 }), withColonization);
});

test("a longer encoded bough run delays substantial forks on trunk-attached beech axes", () => {
  const dna = { ...speciesToCambiumDna(beech), name: "Unnamed trial" };
  function observedRuns(scaffoldForkRun: number): number[] {
    const distances: number[] = [];
    for (const seed of [3, 5, 8, 12, 31]) {
      const tree = simulateCambiumTree({ ...dna, scaffoldForkRun }, seed, { computeShadows: false });
      const s = tree.skeleton;
      const children = Array.from({ length: s.count }, (): number[] => []);
      for (let i = 1; i < s.count; i++) {
        const parent = s.parent[i];
        if (tree.nodeState[i] === 1 && parent >= 0) children[parent].push(i);
      }
      for (let root = 1; root < s.count; root++) {
        const stem = s.parent[root];
        if (stem < 0 || s.order[stem] !== 0 || s.order[root] !== 1 || s.radius[root] < 0.005 * dna.matureHeight) continue;
        for (let i = root; i >= 0;) {
          const [forward, side] = children[i].sort((a, b) => s.radius[b] - s.radius[a]);
          if (side !== undefined && s.radius[side] > Math.max(0.04, 0.3 * s.radius[i])) {
            distances.push(s.along[i] - s.along[stem]);
            break;
          }
          i = forward ?? -1;
        }
      }
    }
    return distances.sort((a, b) => a - b);
  }
  const early = observedRuns(0.065), late = observedRuns(0.22);
  assert.ok(early.length >= 20 && late.length >= 20);
  assert.ok(late[Math.floor(late.length / 2)] > early[Math.floor(early.length / 2)] + 0.2);
});

test("daughter radius control strengthens wood without rerouting or adding branches", () => {
  const dna = { ...speciesToCambiumDna(beech), name: "Unnamed trial" };
  const grow = (scaffoldDaughterRatio: number) =>
    simulateCambiumTree({ ...dna, scaffoldDaughterRatio }, 42, { computeShadows: false });
  const plain = grow(0), reinforced = grow(0.9);
  for (const key of ["parent", "order", "x", "y", "z"] as const) {
    assert.deepEqual(reinforced.skeleton[key], plain.skeleton[key], key);
  }
  assert.deepEqual(reinforced.nodeState, plain.nodeState);
  let largestIncrease = 0;
  for (let i = 0; i < plain.skeleton.count; i++) {
    const increase = reinforced.skeleton.radius[i] - plain.skeleton.radius[i];
    assert.ok(increase >= 0);
    largestIncrease = Math.max(largestIncrease, increase);
  }
  assert.ok(largestIncrease > 0.02, `largest radius increase was ${largestIncrease} m`);
  assert.deepEqual(grow(0).skeleton, plain.skeleton);
});

test("the crownward side-bud locus preserves older CDNA1 payloads", () => {
  const original = decodeCambiumDna(legacyCode);
  const forkCode = encodeCambiumDna({ ...original, scaffoldForkRun: 0.17, scaffoldDaughterRatio: 0.74 });
  const decoded = decodeCambiumDna(forkCode);
  assert.equal(decoded.scaffoldSideBranching, 0);
  const earlyCode = encodeCambiumDna({ ...decoded, scaffoldSideBranching: 0.62 });
  assert.deepEqual(payloadOf(earlyCode).g, [...payloadOf(forkCode).g, 0.62]);
  assert.equal(encodeCambiumDna(decodeCambiumDna(earlyCode)), earlyCode);
  assert.equal(encodeCambiumDna({ ...decodeCambiumDna(earlyCode), scaffoldSideBranching: 0 }), forkCode);
});

test("redirected first-fork buds produce a deterministic crown on anonymous oak DNA", () => {
  const oak = oakLegacy;
  const dna = { ...speciesToCambiumDna(oak), scaffoldForkRun: 0.145, scaffoldDaughterRatio: 0.75 };
  const grow = (d: CambiumDna, seed: number) => simulateCambiumTree(d, seed, { computeShadows: false });
  const lateral = { ...dna, scaffoldSideBranching: 0.55 };
  const baseline = grow(dna, 12);
  const shifted = grow(lateral, 12);
  assert.notDeepEqual(shifted.skeleton, baseline.skeleton);
  assert.deepEqual(grow({ ...lateral, name: "Anonymous rule test" }, 12).skeleton, shifted.skeleton);
  assert.deepEqual(grow({ ...lateral, scaffoldSideBranching: 0 }, 12).skeleton, baseline.skeleton);

  function liveForkCount(tree: ReturnType<typeof grow>): number {
    const children = new Uint16Array(tree.skeleton.count);
    for (let i = 1; i < tree.skeleton.count; i++) {
      const p = tree.skeleton.parent[i];
      if (p >= 0 && tree.nodeState[i] === 1) children[p]++;
    }
    return children.filter((n) => n >= 2).length;
  }
  let originalForks = 0, shiftedForks = 0;
  for (const seed of [3, 5, 8, 12, 31]) {
    originalForks += liveForkCount(grow(dna, seed));
    shiftedForks += liveForkCount(grow(lateral, seed));
  }
  const ratio = shiftedForks / originalForks;
  assert.ok(ratio > 0.86 && ratio < 1.14, `pooled fork count ratio was ${ratio}`);
});

test("the crown support locus round-trips without changing older DNA encodings", () => {
  const dna = { ...decodeCambiumDna(legacyCode), scaffoldSideBranching: 0.62 };
  const older = encodeCambiumDna(dna);
  const extended = encodeCambiumDna({ ...dna, crownSupportRetention: 0.75 });
  assert.equal(decodeCambiumDna(older).crownSupportRetention, 0);
  assert.deepEqual(payloadOf(extended).g, [...payloadOf(older).g, 0.75]);
  assert.equal(encodeCambiumDna(decodeCambiumDna(extended)), extended);
  assert.equal(encodeCambiumDna({ ...decodeCambiumDna(extended), crownSupportRetention: 0 }), older);
});

test("crown support pruning retains additional foliage and connected wood on anonymous oak DNA", () => {
  const oak = oakLegacy;
  const dna = {
    ...speciesToCambiumDna(oak), name: "Unnamed", scanSpecies: undefined,
    undersideLift: 0.67, basitony: 0.25,
    scaffoldForkRun: 0.173, scaffoldDaughterRatio: 0.747, scaffoldSideBranching: 0.72,
  };
  const grow = (input: CambiumDna) => simulateCambiumTree(input, 12, { computeShadows: false });
  const baseline = grow(dna);
  const supported = grow({ ...dna, crownSupportRetention: 0.75 });
  const liveCount = (tree: typeof baseline) => tree.nodeState.filter((state) => state === 1).length;
  assert.ok(liveCount(supported) > liveCount(baseline));
  assert.ok(supported.twigs.count > baseline.twigs.count);
  for (let i = 1; i < supported.skeleton.count; i++) {
    if (supported.nodeState[i] === 1) assert.equal(supported.nodeState[supported.skeleton.parent[i]], 1);
  }
  assert.deepEqual(grow({ ...dna, crownSupportRetention: 0 }).skeleton, baseline.skeleton);
  assert.deepEqual(grow({ ...dna, name: "Renamed", crownSupportRetention: 0.75 }).skeleton, supported.skeleton);
});

test("the early daughter rise locus preserves earlier DNA and clears reused growth state", () => {
  const oak = oakLegacy;
  const dna = {
    ...speciesToCambiumDna(oak), name: "Unnamed", scanSpecies: undefined,
    scaffoldForkRun: 0.16, scaffoldDaughterRatio: 0.747, scaffoldSideBranching: 0.64,
  };
  const older = encodeCambiumDna({ ...dna, scanSpecies: oak.name, crownSupportRetention: 0.32 });
  const extended = encodeCambiumDna({ ...decodeCambiumDna(older), scaffoldDaughterRise: 0.65 });
  assert.deepEqual(payloadOf(extended).g, [...payloadOf(older).g, 0.65]);
  assert.equal(decodeCambiumDna(older).scaffoldDaughterRise, 0);
  assert.equal(encodeCambiumDna(decodeCambiumDna(extended)), extended);
  assert.equal(encodeCambiumDna({ ...decodeCambiumDna(extended), scaffoldDaughterRise: 0 }), older);

  const grow = (input: CambiumDna, seed: number) => simulateCambiumTree(input, seed, { computeShadows: false });
  const angledWood = ({ height, skeleton, nodeState }: ReturnType<typeof grow>) => {
    let count = 0;
    for (let i = 1; i < skeleton.count; i++) {
      if (nodeState[i] !== 1 || skeleton.order[i] !== 2 || skeleton.radius[i] <= 0.04 || skeleton.y[i] >= height * 0.65) continue;
      const p = skeleton.parent[i];
      const run = Math.hypot(skeleton.x[i] - skeleton.x[p], skeleton.z[i] - skeleton.z[p]);
      if (skeleton.y[i] - skeleton.y[p] > 0.65 * run) count++;
    }
    return count;
  };
  const guided = { ...dna, scaffoldDaughterRise: 0.65 };
  const plain = grow(dna, 31);
  const raised = grow(guided, 31);
  assert.ok(angledWood(raised) > angledWood(plain), "more substantial lower daughter wood is ascending");
  assert.deepEqual(grow({ ...dna, scaffoldDaughterRise: 0 }, 31).skeleton, plain.skeleton);
  assert.deepEqual(grow({ ...guided, name: "Renamed" }, 31).skeleton, raised.skeleton);
});

test("planned scaffold loci append a fixed fork and primary-bough budget to CDNA1", () => {
  const dna = { ...decodeCambiumDna(legacyCode), scaffoldDaughterRise: 0.65 };
  const old = encodeCambiumDna(dna);
  const code = encodeCambiumDna({ ...dna, scaffoldPlanForks: 36, scaffoldPlanBoughs: 5 });
  assert.equal(decodeCambiumDna(old).scaffoldPlanForks, 0);
  assert.deepEqual(payloadOf(code).g, [...payloadOf(old).g, 36, 5]);
  assert.equal(encodeCambiumDna(decodeCambiumDna(code)), code);
  assert.equal(encodeCambiumDna({ ...decodeCambiumDna(code), scaffoldPlanForks: 0, scaffoldPlanBoughs: 0 }), old);
});

test("a seeded scaffold matures in stages and holds the woody fork count through fitting", () => {
  const oak = oakLegacy;
  const ordinary = { ...speciesToCambiumDna(oak), name: "Unlabelled", scanSpecies: undefined, basalStems: 1, basalShootRate: 0 };
  const dna = { ...ordinary, scaffoldPlanForks: 36, scaffoldPlanBoughs: 5, scaffoldForkRun: 0.158, scaffoldDaughterRatio: 0.8 };
  const grow = (input: CambiumDna, seed: number, years?: number) => simulateCambiumTree(input, seed, { years, computeShadows: false });
  const standard = grow(ordinary, 7);
  const immature = grow(dna, 7, 5);
  assert.equal(immature.scaffold?.plannedForks, 36);
  assert.ok(immature.scaffold.establishedForks < 36);
  for (const seed of [7, 17, 29]) {
    const mature = grow(dna, seed);
    const fitted = asGrown(oak, oak, seed, undefined, { dna });
    assert.deepEqual(mature.scaffold, { plannedForks: 36, establishedForks: 36 });
    assert.deepEqual(fitted.cambium?.scaffold, mature.scaffold);
    assert.equal(countBoughForks({ ...mature, size: { height: mature.height } }).substantialForks, 36);
    assert.equal(countBoughForks(fitted).substantialForks, 36);
    assert.ok(mature.twigs.count > 100, "fine growth populates the reserved scaffold");
  }
  assert.deepEqual(grow(ordinary, 7).skeleton, standard.skeleton);
  const named = grow({ ...dna, name: "Another name" }, 7);
  assert.deepEqual(named.skeleton, grow(dna, 7).skeleton);
});

test("planned sweep widens the low run without adding substantial forks", () => {
  const oak = oakLegacy;
  const dna = {
    ...speciesToCambiumDna(oak), name: "Anonymous", scanSpecies: "Anonymous", basalStems: 1, basalShootRate: 0,
    scaffoldPlanForks: 66, scaffoldPlanBoughs: 5, scaffoldForkRun: 0.188, scaffoldDaughterRatio: 0.8,
  };
  const previous = encodeCambiumDna(dna);
  const swept = encodeCambiumDna({ ...dna, scaffoldSweep: 0.85 });
  assert.equal(decodeCambiumDna(previous).scaffoldSweep, 0);
  assert.deepEqual(payloadOf(swept).g, [...payloadOf(previous).g, 0.85]);
  assert.equal(encodeCambiumDna(decodeCambiumDna(swept)), swept);
  assert.equal(encodeCambiumDna({ ...decodeCambiumDna(swept), scaffoldSweep: 0 }), previous);

  const grow = (code: string, seed: number) => asGrown(oak, oak, seed, undefined, { dna: decodeCambiumDna(code) });
  const run = (tree: ReturnType<typeof grow>) => {
    assert.deepEqual(tree.cambium?.scaffold, { plannedForks: 66, establishedForks: 66 });
    assert.equal(countBoughForks(tree).substantialForks, 66);
    const boughs = measureBoughSweep(tree);
    assert.equal(boughs.length, 3);
    assert.ok(boughs.every((b) => b.reached));
    return boughs.reduce((sum, b) => sum + b.run, 0) / boughs.length;
  };
  for (const seed of [7, 17, 29]) {
    assert.ok(run(grow(swept, seed)) > run(grow(previous, seed)) + 0.5);
  }
  const renamed = encodeCambiumDna({ ...decodeCambiumDna(swept), name: "Different label" });
  assert.deepEqual(grow(swept, 7).skeleton, grow(renamed, 7).skeleton);
});

test("planned laterals carry foliage above bare runs while the major forks stay fixed", () => {
  const oak = oakLegacy;
  const dna = {
    ...speciesToCambiumDna(oak), name: "Anonymous", scanSpecies: undefined, basalStems: 1, basalShootRate: 0,
    scaffoldPlanForks: 66, scaffoldPlanBoughs: 5, scaffoldForkRun: 0.188, scaffoldDaughterRatio: 0.8, scaffoldSweep: 0.85,
  };
  // (At its natural size: a tree given a crown radius plans its forks for that, and the two would differ in width.)
  const grow = (input: CambiumDna, seed: number) => asGrown(oak, oak, seed, undefined, { dna: input, naturalSize: true });
  const filled = { ...dna, scaffoldSideBranching: 1 };
  for (const seed of [7, 17, 29]) {
    const before = grow(dna, seed), after = grow(filled, seed);
    for (const tree of [before, after]) {
      assert.deepEqual(tree.cambium?.scaffold, { plannedForks: 66, establishedForks: 66 });
      assert.equal(countBoughForks(tree).substantialForks, 66);
    }
    const a = measureBoughLaterals(before), b = measureBoughLaterals(after);
    assert.ok(b.smaller > a.smaller + 10, "additional small branches rise to foliage in the crown");
    assert.ok(b.longestGap < a.longestGap, "the longest gap between crown-bearing branches shrinks");
    assert.deepEqual(grow({ ...filled, scaffoldSideBranching: 0 }, seed).skeleton, before.skeleton);
  }
  assert.deepEqual(grow(filled, 17).skeleton, grow({ ...filled, name: "Different label" }, 17).skeleton);
});

test("co-dominant leaders rise from one collar and share the planned forks", () => {
  const oak = oakLegacy;
  const ordinary = {
    ...speciesToCambiumDna(oak), name: "Anonymous", scanSpecies: "Anonymous", basalStems: 1, basalShootRate: 0,
    scaffoldPlanForks: 66, scaffoldForkRun: 0.188, scaffoldDaughterRatio: 0.8, scaffoldSideBranching: 1,
    clearStemFraction: 0.245, roofFlattening: 0.83, scaffoldSweep: 0.85,
  };
  const grow = (dna: CambiumDna, seed: number) => asGrown(oak, oak, seed, undefined, { dna });
  for (const n of [2, 3]) {
    const previous = encodeCambiumDna({ ...ordinary, scaffoldPlanBoughs: n });
    const code = encodeCambiumDna({ ...decodeCambiumDna(previous), scaffoldLeaderRise: 0.86 });
    const dna = decodeCambiumDna(code);
    assert.deepEqual(payloadOf(code).g, [...payloadOf(previous).g, 0.86]);
    assert.equal(encodeCambiumDna(dna), code);
    assert.equal(encodeCambiumDna({ ...dna, scaffoldLeaderRise: 0 }), previous);
    for (const seed of [7, 17, 29]) {
      const tree = grow(dna, seed), s = tree.skeleton;
      assert.deepEqual(tree.cambium?.scaffold, { plannedForks: 66, establishedForks: 66 });
      assert.equal(countBoughForks(tree).substantialForks, 66);
      const leaders = [];
      for (let i = 1; i < s.count; i++) {
        if (s.order[i] === 1 && s.order[s.parent[i]] === 0) leaders.push(i);
      }
      assert.equal(leaders.length, n);
      const stem = s.parent[leaders[0]];
      for (const i of leaders) {
        assert.equal(s.parent[i], stem);
        assert.ok(s.radius[i] > s.radius[stem] * 0.45);
        assert.ok(s.y[i] - s.y[stem] > Math.hypot(s.x[i] - s.x[stem], s.z[i] - s.z[stem]));
      }
    }
    assert.deepEqual(grow(dna, 7).skeleton, grow({ ...dna, name: "Different label" }, 7).skeleton);
  }
});

test("load response reinforces and bends the wood between fixed scaffold junctions", () => {
  const oak = oakLegacy;
  const base = {
    ...speciesToCambiumDna(oak), name: "Anonymous", scanSpecies: "Anonymous", basalStems: 1, basalShootRate: 0,
    scaffoldPlanForks: 66, scaffoldPlanBoughs: 2, scaffoldLeaderRise: 0.86, scaffoldForkRun: 0.188,
    scaffoldDaughterRatio: 0.8, clearStemFraction: 0.245, roofFlattening: 0.83, scaffoldSweep: 0.85,
    scaffoldSideBranching: 0, scaffoldLoadResponse: 0,
  };
  const previous = encodeCambiumDna(base);
  const code = encodeCambiumDna({ ...base, scaffoldLoadResponse: 1 });
  assert.deepEqual(payloadOf(code).g, [...payloadOf(previous).g, 1]);
  assert.equal(encodeCambiumDna(decodeCambiumDna(code)), code);
  assert.equal(encodeCambiumDna({ ...decodeCambiumDna(code), scaffoldLoadResponse: 0 }), previous);
  for (const rise of [0, 0.86]) {
    const input = { ...base, scaffoldLeaderRise: rise };
    const before = planScaffold(input, 17, 0, 0, 0);
    const after = planScaffold({ ...input, scaffoldLoadResponse: 1 }, 17, 0, 0, 0);
    assert.equal(after.length, before.length);
    const children = new Uint16Array(before.length);
    for (const n of before) if (n.parent >= 0) children[n.parent]++;
    let bent = 0, thicker = 0;
    for (const [i, n] of after.entries()) {
      const old = before[i];
      assert.equal(n.parent, old.parent);
      assert.equal(n.year, old.year);
      if (children[i] !== 1 || !n.order) assert.deepEqual(n.point, old.point);
      if (n.point[1] < old.point[1]) bent++;
      if (n.radius > 1.1 * old.radius) thicker++;
    }
    assert.ok(bent > 0 && thicker > 0);
  }
  const dna = { ...base, scaffoldSideBranching: 1, scaffoldLoadResponse: 1 };
  for (const seed of [7, 17, 29]) {
    const tree = asGrown(oak, oak, seed, undefined, { dna });
    assert.equal(tree.cambium?.scaffold?.establishedForks, 66);
    assert.equal(countBoughForks(tree).substantialForks, 66);
  }
});

test("a crown scale limit lifts the crown no further than the clear stem and preserves the reference tree", () => {
  const oak = oakLegacy;
  const ordinary = {
    ...speciesToCambiumDna(oak), name: "Anonymous", scanSpecies: "Anonymous", basalStems: 1, basalShootRate: 0,
    scaffoldPlanForks: 66, scaffoldPlanBoughs: 2, scaffoldLeaderRise: 0.86, scaffoldForkRun: 0.188,
    scaffoldDaughterRatio: 0.8, clearStemFraction: 0.245, roofFlattening: 0.73, scaffoldSweep: 0.85,
    scaffoldSideBranching: 1, scaffoldLoadResponse: 0.94,
  };
  const previous = encodeCambiumDna(ordinary);
  const limit = decodeCambiumDna(previous).matureHeight;
  const code = encodeCambiumDna({ ...ordinary, scaffoldCrownLimit: limit });
  const dna = decodeCambiumDna(code);
  assert.deepEqual(payloadOf(code).g, [...payloadOf(previous).g, limit]);
  assert.equal(encodeCambiumDna(dna), code);
  assert.equal(encodeCambiumDna({ ...dna, scaffoldCrownLimit: 0 }), previous);

  for (const seed of [7, 17, 29]) {
    const grow = (factor: number, dnaCode = code) => asGrown({ ...oak, dna: dnaCode }, {
      height: oak.height * factor, crownRadius: oak.crownRadius * factor,
      crownBase: oak.crownBase * factor, trunkRadius: oak.trunkRadius * factor,
    }, seed);
    assert.deepEqual(grow(1).skeleton, grow(1, previous).skeleton);
    let firstFork = 0;
    for (const factor of [1, 4 / 3, 5 / 3, 2]) {
      const tree = grow(factor), s = tree.skeleton;
      assert.equal(tree.cambium?.scaffold?.establishedForks, 66);
      assert.equal(countBoughForks(tree).substantialForks, 66);
      const leader = s.order.findIndex((order, i) => order === 1 && s.order[s.parent[i]] === 0);
      assert.ok(leader > 0);
      const fork = s.y[s.parent[leader]] / tree.size.height;
      const width = (Math.max(...s.x) - Math.min(...s.x)) / (2 * tree.size.crownRadius);
      firstFork ||= fork;
      assert.ok(fork >= firstFork && fork < firstFork + 0.1, `the first fork stays by the clear stem: ${fork}`);
      assert.ok(width > 0.8 && width < 1.05, `the crown is as wide as asked, short of its last sprays: ${width}`);
    }
  }
});

test("load response thickens and bends naturally grown primary limbs without a scaffold plan", () => {
  const dna = {
    ...speciesToCambiumDna(beech), name: "Unnamed", scanSpecies: "Unnamed", scaffoldPlanForks: 0,
    thigmoThickening: 0.85, gnarl: 0.95, reactionWood: 0.6, undersideLift: 0,
  };
  const baseline = decodeCambiumDna(encodeCambiumDna(dna));
  const trial = decodeCambiumDna(encodeCambiumDna({ ...dna, scaffoldLoadResponse: 1 }));
  assert.equal(baseline.scaffoldLoadResponse, 0);
  assert.equal(trial.scaffoldLoadResponse, 1);
  const grow = (d: CambiumDna) => simulateCambiumTree(d, 42, { computeShadows: false });
  const before = grow(baseline), after = grow(trial);
  assert.equal(after.scaffold, undefined);
  assert.deepEqual(after.skeleton, grow({ ...trial, name: "Another name" }).skeleton);
  assert.deepEqual(before.skeleton, grow({ ...trial, scaffoldLoadResponse: 0 }).skeleton);

  // Extraction can simplify a different number of internodes after bending.
  // Match the primary limbs by attachment, independent of the compacted indices.
  const primary = ({ skeleton: s, nodeState }: typeof before) => {
    const result = [];
    for (let i = 1; i < s.count; i++) {
      const p = s.parent[i];
      if (nodeState[i] === 1 && s.order[i] === 1 && s.order[p] === 0) {
        result.push({ stem: [s.x[p], s.y[p], s.z[p]], x: s.x[i], z: s.z[i], radius: s.radius[i] });
      }
    }
    return result;
  };
  const a = primary(before), b = primary(after);
  assert.deepEqual(a.map(v => v.stem), b.map(v => v.stem));
  assert.ok(b.some((v, i) => v.radius > 1.1 * a[i].radius && Math.hypot(v.x - a[i].x, v.z - a[i].z) > 0.02));
});

test("mature wood bends round-trip independently of planned scaffolds, and the trunk is as thick as asked", () => {
  const base = { ...speciesToCambiumDna(beech), name: "Anonymous", scanSpecies: "Anonymous",
    scaffoldPlanForks: 0, scaffoldPlanBoughs: 3, scaffoldSpacing: 0, scaffoldCrownLimit: 18,
    apicalDominance: 0.32, gnarl: 0.95, basalStems: 1, basalShootRate: 0 };
  const previous = encodeCambiumDna(base);
  const code = encodeCambiumDna({ ...base, stemDiameterRatio: 0.078, woodCrook: 0.85 });
  assert.deepEqual(payloadOf(code).g, [...payloadOf(previous).g, 0.078, 0.85]);
  const dna = decodeCambiumDna(code);
  assert.equal(encodeCambiumDna(dna), code);
  assert.equal(encodeCambiumDna({ ...dna, stemDiameterRatio: 0, woodCrook: 0 }), previous);
  const grow = (d: CambiumDna) => simulateCambiumTree(d, 42, { computeShadows: false }).skeleton;
  const crooked = grow(dna);
  assert.deepEqual(crooked, grow({ ...dna, name: "Another tree" }));
  assert.notDeepEqual(crooked.x, grow({ ...dna, woodCrook: 0 }).x);
  const leader = crooked.order.findLastIndex(order => order === 0);
  const successors = Array.from(crooked.parent).filter(p => p === leader);
  assert.equal(successors.length, 3);
  const size = { height: 18, crownBase: 2.5, crownRadius: 11, trunkRadius: 0.65 };
  const fitted = growCambiumTree({ ...beech, dna: code }, size, 42).skeleton;
  const cut = fitted.y.findIndex((y, i) => Math.abs(y - 1.3) < 1e-5 && !fitted.order[i]);
  assert.ok(cut > 0);
  assert.ok(Math.abs(fitted.radius[cut] - size.trunkRadius) < 0.001);
  const host = (stemDiameterRatio: number) => growCambiumTree(beech, size, 42, undefined, {
    singleStem: true, dna: { ...dna, stemDiameterRatio },
  }).skeleton;
  assert.deepEqual(host(0), host(0.078));
});

test("fine branching adds tapered terminal forks without moving existing wood", () => {
  const base = { ...speciesToCambiumDna(beech), name: "Anonymous", scanSpecies: "Anonymous",
    scaffoldPlanForks: 0, stemDiameterRatio: 0.062, woodCrook: 0.65 };
  const previous = encodeCambiumDna(base);
  const code = encodeCambiumDna({ ...base, fineBranching: 1 });
  assert.deepEqual(payloadOf(code).g, [...payloadOf(previous).g, 1]);
  const dna = decodeCambiumDna(code);
  assert.equal(encodeCambiumDna(dna), code);
  assert.equal(encodeCambiumDna({ ...dna, fineBranching: 0 }), previous);
  const grow = (d: CambiumDna) => simulateCambiumTree(d, 42, { computeShadows: false });
  const before = grow(decodeCambiumDna(previous)).skeleton;
  const { skeleton: after, nodeState } = grow(dna);
  assert.deepEqual(after, grow({ ...dna, name: "Another tree" }).skeleton);
  assert.deepEqual(before, grow({ ...dna, fineBranching: 0 }).skeleton);
  for (const k of ["parent", "order", "x", "y", "z"] as const) {
    assert.deepEqual(after[k].slice(0, before.count), before[k]);
  }
  const kids = new Uint8Array(after.count);
  for (let i = before.count; i < after.count; i++) {
    const p = after.parent[i];
    assert.ok(p >= 0 && p < i && nodeState[p] === 1);
    assert.ok(after.radius[i] > 0 && after.radius[i] <= after.radius[p]);
    assert.ok(Number.isFinite(after.x[i] + after.y[i] + after.z[i]));
    kids[p]++;
  }
  assert.ok(kids.filter(n => n === 2).length > 10);
  assert.ok(after.count <= before.count + 9000);
});

test("dorsal branches rise from low boughs and leave existing wood in place", () => {
  const base = { ...speciesToCambiumDna(beech), name: "Anonymous", scanSpecies: "Anonymous",
    scaffoldPlanForks: 0, apicalDominance: 0.33, lowerLimbAngleDeg: 76, crownBreakFrac: 0.20,
    clearStemFraction: 0.12, gnarl: 0.85, undersideLift: 0, fineBranching: 0 };
  const previous = encodeCambiumDna(base);
  const code = encodeCambiumDna({ ...base, dorsalBranching: 1 });
  const dna = decodeCambiumDna(code);
  assert.equal(encodeCambiumDna(dna), code);
  assert.equal(encodeCambiumDna({ ...dna, dorsalBranching: 0 }), previous);
  const withFine = encodeCambiumDna({ ...dna, fineBranching: 0.72 });
  assert.deepEqual(payloadOf(withFine).g, [...payloadOf(encodeCambiumDna({ ...base, fineBranching: 0.72 })).g, 1]);
  const grow = (d: CambiumDna) => simulateCambiumTree(d, 42, { computeShadows: false }).skeleton;
  const before = grow(decodeCambiumDna(previous));
  const after = grow(dna);
  assert.deepEqual(after, grow({ ...dna, name: "Another tree" }));
  assert.deepEqual(before, grow({ ...dna, dorsalBranching: 0 }));
  for (const k of ["parent", "order", "x", "y", "z", "radius"] as const) {
    assert.deepEqual(after[k].slice(0, before.count), before[k]);
  }
  const height = Math.max(...before.y);
  const roots = new Int32Array(after.count);
  let rising = 0;
  for (let i = before.count; i < after.count; i++) {
    const p = after.parent[i];
    assert.ok(p >= 0 && p < i && after.radius[i] > 0 && after.radius[i] <= after.radius[p]);
    const root = roots[i] = p < before.count ? p : roots[p];
    assert.ok(after.order[root] > 0 && after.y[root] < height * 0.39);
    if (after.y[i] > height * 0.42 && after.y[i] - after.y[root] > height * 0.12 && after.radius[i] >= 0.025) rising++;
  }
  assert.ok(rising > 0);
});
