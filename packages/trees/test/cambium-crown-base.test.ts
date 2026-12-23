import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumTree } from "../src/index.ts";
import { leafReachAndBase } from "../src/cambium.ts";
import { speciesToCambiumDna } from "../src/cambium/dna.ts";
import { planScaffold } from "../src/cambium/scaffold.ts";

const species = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;

/** Where each spray of a grown tree ends. */
function sprayEnds(tree: ReturnType<typeof growCambiumTree>): Float32Array {
  const t = tree.cambium!.twigs;
  const ends = new Float32Array(3 * t.count);
  for (let i = 0; i < t.count; i++) {
    const reach = 0.9 * t.scale[i];
    ends.set([t.x[i] + t.dx[i] * reach, t.y[i] + t.dy[i] * reach, t.z[i] + t.dz[i] * reach], 3 * i);
  }
  return ends;
}

test("a crown's lowest leaves are read at its rim where it has few of them, and one low tuft is not its base", () => {
  // A plate of sprays 6 m up, 10 m across, and a ring of 40 at its rim hanging to 3 m: 40 of 1040 are not a fiftieth of
  // all of them, and are well over a fiftieth of the outer third.
  const ends: number[] = [];
  for (let i = 0; i < 1000; i++) {
    const r = 10 * Math.sqrt((i + 0.5) / 1000), a = i * 2.399963;
    ends.push(r * Math.cos(a), 6 + (i % 7) * 0.3, r * Math.sin(a));
  }
  const plate = leafReachAndBase(Float32Array.from(ends));
  assert.ok(Math.abs(plate.base - 6) < 0.31, `a plate's lowest leaves at ${plate.base}`);
  assert.ok(Math.abs(plate.reach - 10) < 0.5, `a plate's reach ${plate.reach}`);
  const ring = [...ends];
  for (let i = 0; i < 40; i++) ring.push(9.8 * Math.cos(i * Math.PI / 20), 3, 9.8 * Math.sin(i * Math.PI / 20));
  const hung = leafReachAndBase(Float32Array.from(ring));
  assert.ok(Math.abs(hung.base - 3) < 0.31, `a hung rim's lowest leaves at ${hung.base}`);
  // Three sprays on one low twig near the stem: not a base.
  const tuft = [...ends, 1, 1, 0, 1.2, 1.1, 0, 1, 1.2, 0.2];
  assert.ok(leafReachAndBase(Float32Array.from(tuft)).base > 5.5);
});

// (A plan's axes are bent, and its side shoots recruited, after its rim is hung and on the hung plan: its nodes are
// not the same nodes one for one, and it is compared as a whole.)
test("hanging a plan's rim moves its underside at the rim, to no lower than its floor, and leaves the crown's top where it was", () => {
  for (const name of ["California sycamore", "Torrey pine", "Monterey cypress"]) {
    const dna = speciesToCambiumDna(species(name));
    const height = dna.matureHeight;
    const read = (nodes: ReturnType<typeof planScaffold>) => {
      let rim = 0, top = 0;
      for (const n of nodes) {
        rim = Math.max(rim, Math.hypot(n.point[0], n.point[2]));
        top = Math.max(top, n.point[1]);
      }
      const outer = nodes.filter((n) => Math.hypot(n.point[0], n.point[2]) > 0.6 * rim).map((n) => n.point[1]).sort((p, q) => p - q);
      return { top, lowest: outer[0], underside: outer[Math.floor(0.05 * outer.length)] };
    };
    const was = read(planScaffold(dna, 7, 0, 0, 0));
    const hung = read(planScaffold({ ...dna, rimHang: 0.5, rimFloor: 0.08 }, 7, 0, 0, 0));
    const stood = read(planScaffold({ ...dna, rimHang: -0.3, rimFloor: 0.08 }, 7, 0, 0, 0));
    assert.ok(hung.underside < was.underside - 0.03 * height, `${name}: hung, its underside went from ${was.underside} to ${hung.underside} m`);
    assert.ok(hung.lowest > 0.079 * height, `${name}: wood hung to ${hung.lowest / height} of the height, under its floor`);
    assert.ok(stood.underside > was.underside + 0.02 * height, `${name}: stood up, its underside went from ${was.underside} to ${stood.underside} m`);
    for (const now of [hung, stood]) {
      assert.ok(Math.abs(now.top - was.top) < 0.03 * height, `${name}: the crown's top moved by ${now.top - was.top} m`);
    }
  }
});

test("limbs that leave below the level hang their rim to the crown base asked for, lower and higher", () => {
  // Proportions of open-grown trees (tools/calibration/photo-targets.json), and the same crowns asked for higher up,
  // each with how near it comes. Before their rims were hung these came out, on these seeds, 0.24, 0.20 and 0.06 of
  // their height too high at the first, and the first two 0.15 and 0.11 too high at the second. A sycamore's limbs
  // bend no further than they may (`RIM_HANG_MOST`), and its lowest base is not quite met.
  const asked: [string, number, number, number][] = [
    ["California sycamore", 0.81, 0.19, 0.11],
    ["California sycamore", 0.81, 0.32, 0.05],
    ["Torrey pine", 0.88, 0.25, 0.05],
    ["Torrey pine", 0.88, 0.38, 0.05],
    ["Monterey cypress", 0.99, 0.32, 0.05],
    ["Monterey cypress", 0.99, 0.42, 0.05],
  ];
  for (const [name, wide, base, near] of asked) {
    const sp = species(name);
    {
      for (const seed of [4, 19]) {
        const size = { height: sp.height, crownRadius: wide * sp.height, crownBase: base * sp.height, trunkRadius: sp.trunkRadius };
        const tree = growCambiumTree(sp, size, seed);
        const got = leafReachAndBase(sprayEnds(tree));
        assert.ok(Math.abs(got.base / sp.height - base) < near, `${name} seed ${seed}: asked ${base}, its lowest leaves at ${got.base / sp.height}`);
        assert.ok(Math.abs(got.reach / size.crownRadius - 1) < 0.10, `${name} seed ${seed} at ${base}: reach ${got.reach / size.crownRadius} of the radius asked for`);
        // No limb lies on the ground for it: wood thicker than a wrist, away from the stem, stays well clear.
        const sk = tree.skeleton;
        for (let i = 0; i < sk.count; i++) {
          if (sk.radius[i] < 0.04 || Math.hypot(sk.x[i], sk.z[i]) < 0.3 * size.crownRadius) continue;
          assert.ok(sk.y[i] > 0.05 * sp.height, `${name} seed ${seed}: a limb ${(2 * sk.radius[i]).toFixed(2)} m thick lies ${sk.y[i].toFixed(2)} m over the ground`);
        }
      }
    }
  }
});

test("a tree whose limbs rise is planned as its genes say, whatever crown base is asked for", () => {
  // (An oak's, a plane's and a hornbeam's limbs, bent down to a low base, looked broken: docs/CAMBIUM_BENCHMARK.md.)
  for (const name of ["Oak", "Plane", "Hornbeam", "Monterey pine"]) {
    const sp = species(name);
    assert.ok(speciesToCambiumDna(sp).lowerLimbAngleDeg <= 97, `${name}'s lower limbs leave at ${speciesToCambiumDna(sp).lowerLimbAngleDeg} degrees`);
    const size = { height: sp.height, crownRadius: sp.crownRadius, crownBase: 0.1 * sp.height, trunkRadius: sp.trunkRadius };
    const sk = growCambiumTree(sp, size, 4).skeleton;
    // Its limbs still rise from their fork: at the rim, no wood thicker than a wrist under a tenth of its height.
    for (let i = 0; i < sk.count; i++) {
      if (sk.radius[i] < 0.04 || Math.hypot(sk.x[i], sk.z[i]) < 0.6 * size.crownRadius) continue;
      assert.ok(sk.y[i] > 0.1 * sp.height, `${name}: a limb ${(2 * sk.radius[i]).toFixed(2)} m thick ${sk.y[i].toFixed(2)} m over the ground at its rim`);
    }
  }
});
