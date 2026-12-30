// The wood of a bush: many thin stems, each drawn close to as finely as a great trunk's foot, and twigs that further off were
// tubes where close to they are ribbons, cost more than the trees around it. Held here: a thin stem has the sides and rings
// its thickness asks for and strays no further from its shape than a trunk does; a trunk's foot is as it was; nothing opens
// where a foot meets the wood over it; no piece costs more further off than close to; and wood too thin to show is not drawn.
//
//   node --test test/bush-wood.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { createTrees } from "../src/engine.ts";
import { FITTED_SHAPES, LEAN_THIN, type Pieces, SLIM_STEM, SLIM_STRAY, TIER_SHAPES, TWIG, drawnSize, footSides, splitNearWoodPieces, tierShapesOf, woodLines, woodPieces } from "../src/geometry.ts";
import { scansSigOf } from "../src/cooked.ts";
import { ALL_SPECIES, type TreesOptions, checkCooked, cookTrees, growCambiumTree, packCookedTrees, unpackCookedTrees } from "../src/index.ts";
import { growTree } from "../src/grow.ts";
import { type GrownTree } from "../src/tree.ts";

const [NEAR, MID] = TIER_SHAPES;
const named = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;
const sized = (name: string, height: number) => {
  const sp = named(name), f = height / sp.height;
  return { height, crownRadius: sp.crownRadius * f, crownBase: sp.crownBase * f, trunkRadius: sp.trunkRadius * f };
};
const grown = new Map<string, GrownTree>();
const grow = (name: string, height: number) => {
  const key = `${name} ${height}`;
  if (!grown.has(key)) grown.set(key, growCambiumTree(named(name), sized(name, height), 7));
  return grown.get(key)!;
};
const BUSHES: [string, number][] = [["Hawthorn", 1.5], ["Shrub", 1.8], ["Gorse", 1.5], ["Elder", 1.9], ["Sea buckthorn", 2.8]];

/** The rings of a foot: runs of corners round one place on the centre line, each once round it. The caps that close its ends are left out. */
function ringsOf(p: Pieces): { at: number[]; r: number; sides: number; first: number }[] {
  const P = p.attributes.position.array, R = p.attributes.aRadial.array, A = p.attributes.aAxis.array, out: { at: number[]; r: number; sides: number; first: number }[] = [];
  let on = false;
  for (let i = 0; i < P.length / 3; i++) {
    const at = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], way = [R[i * 4], R[i * 4 + 1], R[i * 4 + 2]], last = out[out.length - 1];
    const cap = Math.abs(way[0] * A[i * 3] + way[1] * A[i * 3 + 1] + way[2] * A[i * 3 + 2]) > 0.7 * Math.hypot(...way);
    // (Where a tube is broken and goes on, two rings lie in one place.)
    if (!cap && on && String(last.at) === String(at) && way.some((x, k) => Math.abs(x - R[last.first * 4 + k]) > 1e-6)) last.sides++;
    else if (!cap) out.push({ at, r: R[i * 4 + 3], sides: 1, first: i });
    on = !cap;
  }
  return out;
}
/** Where a corner is drawn. */
const corner = (p: Pieces, i: number) => [0, 1, 2].map((x) => p.attributes.position.array[i * 3 + x] + p.attributes.aRadial.array[i * 4 + x] * p.attributes.aRadial.array[i * 4 + 3]);
const thickAt = (p: Pieces, tri: number) => Math.max(...[0, 1, 2].map((k) => p.attributes.aRadial.array[p.index[tri + k] * 4 + 3]));

test("a ring has the fewest sides that keep its outline, ridges and all, as near as a great trunk's is", () => {
  /** How far a ring of `n` straight sides lies from the outline it stands for, at most, whichever way it is turned. */
  const astray = (out: (a: number) => number, n: number) => {
    let worst = 0;
    for (let turn = 0; turn < 5; turn++) for (let k = 0; k < n; k++) {
      const [a, b] = [k, k + 1].map((q) => ((q + turn / 5) / n) * 2 * Math.PI), [p, q] = [a, b].map((t) => [out(t) * Math.cos(t), out(t) * Math.sin(t)]);
      const [dx, dy] = [q[0] - p[0], q[1] - p[1]], l = Math.hypot(dx, dy);
      for (let f = 0.1; f < 1; f += 0.1) { const t = a + (b - a) * f; worst = Math.max(worst, Math.abs((out(t) * Math.cos(t) - p[0]) * dy - (out(t) * Math.sin(t) - p[1]) * dx) / l); }
    }
    return worst;
  };
  // (A trunk half a metre in radius has 80 sides over its flare.)
  assert.ok(astray(() => 0.5, 80) < SLIM_STRAY && astray(() => 0.55, 80) > SLIM_STRAY);
  for (const r of [0.004, 0.01, 0.03, 0.08]) {
    const n = footSides(() => r);
    assert.ok(astray(() => r, n) <= SLIM_STRAY, `${n} sides round ${r} m`);
    assert.ok(n === 6 || astray(() => r, n - 1) > SLIM_STRAY, `${n} sides round ${r} m, and one fewer would do`);
    const ridged = (a: number) => r * (1 + 0.15 * Math.exp(-0.5 * ((a % (2 * Math.PI)) - 2) ** 2 / 0.25 ** 2));
    assert.ok(footSides(ridged) > n);
    assert.ok(astray(ridged, footSides(ridged)) <= 1.1 * SLIM_STRAY, `${footSides(ridged)} sides round a ridge on ${r} m`);
  }
});

for (const [name, height] of BUSHES) {
  test(`${name}, ${height} m: its feet are drawn as finely as its stems are thick, where all their rings put them`, () => {
    const tree = grow(name, height);
    for (const real of [false, true]) {
      const { footClose, footFar } = splitNearWoodPieces([tree], tierShapesOf(real)[0], false);
      const triangles = footClose.index.length / 3;
      assert.ok(triangles < 6000, `${triangles} triangles in its close feet`);
      assert.ok(footFar.index.length < footClose.index.length);
      for (const { at, r, sides } of ringsOf(footClose)) if (r < SLIM_STEM && at[1] > 0.6) assert.ok(sides <= footSides(() => r) + 1, `${sides} sides round ${r} m, ${at[1]} m up`);
      // (The same feet with every ring: none left out is further from the rest than a millimetre.)
      const kept = ringsOf(footClose), all = woodPieces([tree], tierShapesOf(real)[0], false, true);
      let worst = 0;
      for (const { at, sides } of ringsOf(all)) {
        if (sides < 6 || at[1] > 2.4) continue;
        let best = Infinity;
        for (let k = 0; k + 1 < kept.length; k++) {
          const [a, b] = [kept[k].at, kept[k + 1].at], d = b.map((x, j) => x - a[j]), l2 = Math.max(1e-12, d[0] ** 2 + d[1] ** 2 + d[2] ** 2), t = Math.min(1, Math.max(0, d.reduce((s, x, j) => s + x * (at[j] - a[j]), 0) / l2));
          best = Math.min(best, Math.hypot(...d.map((x, j) => at[j] - a[j] - x * t)));
        }
        // (Not a limb's rings, which are no foot's: those lie off every stem.)
        if (best < 0.004) worst = Math.max(worst, best);
      }
      assert.ok(worst <= 0.001 + 1e-6, `a ring ${worst} m from the stem as drawn`);
    }
  });
}

test("a trunk's foot is as it was, its rings and their sides, and a thin top over a thick foot has fewer", () => {
  const oak = grow("Oak", 9);
  const { footClose } = splitNearWoodPieces([oak], NEAR, false);
  const y0 = oak.skeleton.y[0], thick = ringsOf(footClose).filter(({ r }) => r >= SLIM_STEM);
  assert.ok(thick.length > 20);
  const top = Math.max(...thick.map((q) => q.at[1]));
  for (const { at, sides } of thick) if (at[1] < top) assert.equal(sides, at[1] - y0 <= 1.65 ? 128 : 80, `${at[1]} m up`);
  const birch = splitNearWoodPieces([grow("Silver birch", 4.5)], NEAR, false).footClose;
  const sides = ringsOf(birch);
  assert.equal(Math.max(...sides.map((q) => q.sides)), 128);
  const thin = sides.filter((q) => q.r < SLIM_STEM);
  assert.ok(thin.length > 5);
  for (const q of thin) assert.ok(q.sides < 80, `${q.sides} sides round ${q.r} m, ${q.at[1]} m up`);
});

/** The edges of wood as it is drawn, each by where its two ends are and which way they face, with how many triangles have it. */
function edgesOf(p: Pieces): Map<string, { n: number; low: number; high: number }> {
  const out = new Map<string, { n: number; low: number; high: number }>(), N = p.attributes.aNormal.array;
  const told = (i: number) => [...corner(p, i), N[i * 3], N[i * 3 + 1], N[i * 3 + 2]].map((x) => x.toFixed(5)).join();
  for (let i = 0; i < p.index.length; i += 3) for (let k = 0; k < 3; k++) {
    const [a, b] = [p.index[i + k], p.index[i + ((k + 1) % 3)]], ends = [told(a), told(b)].sort();
    if (ends[0] === ends[1]) continue;
    const key = ends.join("|"), y = [corner(p, a)[1], corner(p, b)[1]], had = out.get(key);
    if (had) had.n++;
    else out.set(key, { n: 1, low: Math.min(...y), high: Math.max(...y) });
  }
  return out;
}

test("a thin stem taller than its foot goes on from it corner for corner, close and further off", () => {
  let seams = 0;
  const trees = [grow("Sea buckthorn", 5), grow("Hawthorn", 4.5), grow("Silver birch", 4.5), growTree(named("Elder"), sized("Elder", 4.5), 3)];
  for (const tree of trees) for (const real of [false, true]) {
    const { upper, footClose, footFar } = splitNearWoodPieces([tree], tierShapesOf(real)[0], false), over = edgesOf(upper);
    for (const foot of [footClose, footFar]) {
      // (An edge one triangle has is open: at the top of a foot, the wood over it must have the same.)
      const open = [...edgesOf(foot)].filter(([, e]) => e.n === 1 && e.low > 2.3 && e.high < 3);
      assert.ok(open.length >= 5, `${open.length} open edges`);
      for (const [key, e] of open) assert.ok(over.has(key), `an edge ${e.low} m up is met by nothing`);
      seams++;
    }
  }
  assert.equal(seams, 16);
});

/** Triangles by the tube they are of: its first node, told by the node each corner is tied to. */
function byTube(tree: GrownTree, parts: Pieces[], main: Int32Array): Map<number, number> {
  const sk = tree.skeleton, out = new Map<number, number>();
  const tube = (i: number) => { while (sk.parent[i] >= 0 && main[sk.parent[i]] === i) i = sk.parent[i]; return i; };
  for (const p of parts) for (let i = 0; i < p.index.length; i += 3) {
    const n = p.vertexNodes![p.index[i]];
    if (n >= 0) out.set(tube(n), (out.get(tube(n)) ?? 0) + 1);
  }
  return out;
}

test("no piece of a bush's or a tree's wood costs more at middle distance than close to, and a ribbon there stays one", () => {
  for (const [name, height] of [...BUSHES, ["Hawthorn", 4.5], ["Silver birch", 9], ["Oak", 9]] as [string, number][]) for (const [near, mid] of [[NEAR, MID], [FITTED_SHAPES[0], FITTED_SHAPES[1]]]) {
    const tree = grow(name, height), { main } = woodLines(tree, near), split = splitNearWoodPieces([tree], near, false), further = woodPieces([tree], mid, false, false);
    const close = byTube(tree, [split.upper, split.footClose], main);
    let own = 0;
    for (const [tube, n] of byTube(tree, [further], main)) {
      // (One joined to its fork close to is counted with the fork.)
      if (!close.has(tube)) continue;
      own++;
      assert.ok(n <= close.get(tube)!, `${name}: ${n} triangles where it has ${close.get(tube)} close to`);
    }
    assert.ok(own > 5);
    const N = further.attributes.aNormal.array;
    let flat = 0;
    for (let i = 0; i < further.index.length; i += 3) {
      const ribbon = [0, 1, 2].every((k) => [0, 1, 2].every((x) => N[further.index[i + k] * 3 + x] === 0));
      if (!ribbon) {
        assert.ok(thickAt(further, i) >= TWIG - 1e-6, `${name}: a tube of ${thickAt(further, i)} m`);
        const [a, b, c] = [0, 1, 2].map((k) => corner(further, further.index[i + k])), u = b.map((x, j) => x - a[j]), w = c.map((x, j) => x - a[j]);
        if (Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) < 1e-10) flat++;
      }
    }
    assert.equal(flat, 0, `${name}: triangles without area`);
  }
});

test("a stem is as wide where the middle tier takes over: a ribbon stands for the round foot it has close to", () => {
  const tree = grow("Elder", 1.9), { attributes: { position: { array: P }, aRadial: { array: R } }, vertexNodes } = woodPieces([tree], MID, false, false);
  const sk = tree.skeleton, stems = new Set<number>(), { main } = woodLines(tree, MID);
  for (let j = 0; j < sk.count; j++) if (sk.parent[j] < 0) for (let i = main[j]; i >= 0; i = main[i]) stems.add(i);
  let seen = 0;
  for (let i = 0; i < P.length / 3; i++) if (stems.has(vertexNodes![i]) && P[i * 3 + 1] < 1) { seen++; assert.ok(Math.abs(Math.abs(R[i * 4]) - 0.97) < 1e-6); }
  assert.ok(seen > 50);
});

test("wood too thin to show at middle distance is laid last, and drawn only for the trees near enough for it", () => {
  for (const name of ["Elder", "Oak"]) {
    const tree = grow(name, name === "Elder" ? 1.9 : 9), mid = woodPieces([tree], MID, false, false), range = mid.ranges[0], edge = LEAN_THIN * drawnSize(tree.size), stout = range.bands![0].indexCount;
    assert.ok(stout > 0 && stout < 0.9 * range.indexCount, `${stout} of ${range.indexCount}`);
    assert.equal(range.bands!.at(-1)!.indexCount, range.indexCount);
    for (let i = stout; i < range.indexCount; i += 3) assert.ok(thickAt(mid, i) < edge + 1e-7);
  }
  const trees = createTrees({ trees: [{ x: 0, y: 0, z: 0, species: 0, ...sized("Elder", 1.9) }, { x: 9, y: 0, z: 0, species: 1, ...sized("Oak", 5) }], species: [named("Elder"), named("Oak")], variants: { mostShapes: 1 }, scans: false, growthModel: "cambium" });
  const drawn = new Map<string, [first: number, count: number][]>(), materials = new Set<THREE.Material>();
  trees.object.traverse((o) => {
    if (!o.name.startsWith("trees-wood-1")) return;
    const { geometry, material } = o as THREE.Mesh, args = (geometry as unknown as { indirect: THREE.BufferAttribute; indirectOffset: number[] });
    materials.add(material as THREE.Material);
    drawn.set(o.name, args.indirectOffset.map((at) => [args.indirect.array[at / 4 + 2], args.indirect.array[at / 4]]));
  });
  const [stout, thin] = [drawn.get("trees-wood-1")!, drawn.get("trees-wood-1-thin")!];
  assert.equal(materials.size, 1, "one pipeline for both");
  assert.equal(stout.length, 2);
  assert.equal(thin.length, 2);
  // (Together they are all of it, each triangle once.)
  const pieces = woodPieces(trees.grown, MID, true, false);
  stout.forEach(([first, count], v) => {
    assert.equal(first, pieces.ranges[v].firstIndex);
    assert.equal(thin[v][0], first + count);
    assert.equal(count + thin[v][1], pieces.ranges[v].indexCount);
  });
  trees.dispose();
});

test("a pack that holds meshes of the old kind has them built again, whatever grew its trees", () => {
  for (const model of ["classic", "seasonal", "cambium"] as const) {
    for (const look of ["stylized", "painterly", "sculpted"] as const) for (const old of [look, `${look}:wood-3`]) assert.notEqual(scansSigOf({}, look, model), old);
    assert.ok(JSON.parse(scansSigOf({}, "real", model)).wood > 4);
    for (const old of ["real:none", "real:none:twigs-6"]) assert.notEqual(scansSigOf(false, "real", model), old);
  }
});

test("a set made of such a pack has the new wood on the pack's own trees, and one baked now is drawn as it is", () => {
  const options = { trees: [{ x: 0, y: 0, z: 0, species: 0, ...sized("Elder", 1.9) }], species: [named("Elder")], look: "painterly", growthModel: "cambium", cambium: { targetWoodNodes: 300 } } as const satisfies TreesOptions;
  const now = unpackCookedTrees(packCookedTrees(cookTrees(options))), geometry = now.geometry!;
  // (As one of the wood recipe before this: its feet and its middle wood are here one triangle, to tell them if they are drawn.)
  const stub = (p: Pieces): Pieces => ({ ...p, ranges: p.ranges.map((r) => ({ ...r, indexCount: 3, bands: undefined })) });
  const old = { ...now, geometry: { ...geometry, scansSig: "painterly:wood-3", instances: undefined, footClose: stub(geometry.footClose), woodSets: geometry.woodSets.map(stub) } };
  assert.deepEqual(checkCooked({ ...options, cooked: now }), { use: "meshes", grows: 0, why: [], missing: [] });
  const told = checkCooked({ ...options, cooked: old });
  assert.deepEqual([told.use, told.grows], ["shapes", 0]);
  assert.match(told.why.join(), /wood-3/);
  /** The triangles each mesh of the wood draws of a tree. */
  const drawn = (cooked: typeof old | typeof now) => {
    const set = createTrees({ ...options, cooked }), out: Record<string, number> = {};
    assert.equal(set.grown[0].skeleton, cooked.variants[0].grown.skeleton, "the pack's tree, not one grown again");
    set.object.traverse((o) => {
      if (!/^trees-(wood|foot)/.test(o.name)) return;
      const { indirect, indirectOffset } = (o as THREE.Mesh).geometry as unknown as { indirect: THREE.BufferAttribute; indirectOffset: number | number[] };
      for (const at of [indirectOffset].flat()) out[o.name] = (out[o.name] ?? 0) + indirect.array[at / 4] / 3;
    });
    set.dispose();
    return out;
  };
  const [fresh, again] = [drawn(now), drawn(old)];
  assert.ok(fresh["trees-foot-close"] > 100 && fresh["trees-foot-close"] < 6000 && fresh["trees-wood-1"] > 50 && fresh["trees-wood-1-thin"] > 50, JSON.stringify(fresh));
  assert.deepEqual(again, fresh);
});
