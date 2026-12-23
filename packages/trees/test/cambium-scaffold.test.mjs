import assert from "node:assert/strict";
import test from "node:test";
import {
  ALL_SPECIES, cookTrees, decodeCambiumDna as decode, encodeCambiumDna as encode,
  growCambiumTree, packCookedTrees, unpackCookedTrees,
} from "../src/index.ts";
import { planScaffold } from "../src/cambium/scaffold.ts";
import { TIER_SHAPES, woodLines, woodPieces } from "../src/geometry.ts";
import { LEGACY_OAK_DNA } from "./legacyFixture.ts";

const oak = { ...ALL_SPECIES.find(s => s.name === "Oak"), dna: LEGACY_OAK_DNA };
const parent = {
  ...decode(oak.dna), basalStems: 1, scaffoldPlanForks: 66, scaffoldPlanBoughs: 2,
  scaffoldLeaderRise: .81, scaffoldSweep: .59, crownBreakFrac: .26, clearStemFraction: .22,
  leaderReleaseHeight: 6, terminalFan: .8, sprayCompactness: .9, crownLayerDepth: .82,
  scaffoldSideBranching: .78, scaffoldCrownLimit: 18, stemDiameterRatio: .072,
};
const genes = { stemDrift: .85, stemMaturation: .89, crownLobing: .74, lowerBoughRetention: .96 };
const specimen = { ...oak, dna: encode({ ...parent, ...genes }) };

test("scaffold controls append to the developmental genome without changing old DNA", () => {
  const code = encode(parent);
  const old = decode(code);
  assert.equal(encode(old), code);
  for (const [name, value] of Object.entries(genes)) {
    assert.equal(old[name], 0);
    assert.equal(encode({ ...old, [name]: NaN }), code);
    assert.equal(decode(encode({ ...old, [name]: value }))[name], value);
    assert.equal(decode(encode({ ...old, [name]: 3 }))[name], 1);
  }
});

test("coordinated arms keep distinct supports, a grounded root and the same mature fork budget", () => {
  for (const seed of [213,321,1178,96626]) {
    const dna = { ...parent, ...genes, matureHeight: 19 };
    const plan = (settings, clear = 0) => planScaffold(settings, seed, clear, 0, 0);
    const ns = plan(dna);
    assert.deepEqual(ns,plan(dna));
    assert.deepEqual(ns[0].point,[0,0,0]);
    const fork = nodes => nodes.filter(n=>n.order===0).at(-1).point;
    assert.ok(Math.hypot(fork(ns)[0],fork(ns)[2]) > 0.25);
    assert.deepEqual(fork(plan(dna, 3)),fork(plan({...dna,stemDrift:0}, 3)));
    assert.deepEqual(fork(ns),fork(plan({...dna,crownLobing:0,lowerBoughRetention:0})));
    const kids = new Uint8Array(ns.length);
    for (let i=1;i<ns.length;i++) {
      const node = ns[i];
      assert.ok(node.point.every(Number.isFinite) && node.radius > 0);
      assert.ok(node.parent>=0 && node.parent<i);
      assert.ok(node.year>=ns[node.parent].year);
      if (!node.sideShoot && ns[node.parent].order>0) kids[node.parent]++;
    }
    assert.equal(kids.filter(n=>n===2).length,66);
    assert.ok(kids.every(n=>n<=2));
  }
});

test("no diameter gene moves the trunk off the size asked for, with a host collar or without", () => {
  const size = {height:5,crownRadius:2.4,crownBase:1.1,trunkRadius:.1};
  const grow = (stemMaturation,options) => growCambiumTree(
    {...oak,dna:encode({...parent,...genes,stemMaturation})},size,276,undefined,options,
  ).skeleton;
  assert.deepEqual(grow(1),grow(0));
  assert.deepEqual(grow(1,{footStems:1}),grow(0,{footStems:1}));
});

test("middle wood retains long supports in a planned crown and survives a cooked round trip", () => {
  const pack = cookTrees({species:[specimen],trees:[{x:0,z:0,species:0}],growthModel:"cambium",look:"real",
    scans:false,variants:{mostShapes:1,seed:991}}, {includeGeometry:true});
  const g = pack.variants[0].grown;
  const loaded = unpackCookedTrees(packCookedTrees(pack)).variants[0].grown;
  assert.equal(g.cambium.scaffold.establishedForks,66);
  assert.deepEqual(loaded.cambium.scaffold,g.cambium.scaffold);
  const mid = TIER_SHAPES[1], sk = g.skeleton;
  const lines = woodLines(g,mid).line;
  const without = {...g,cambium:{...g.cambium,scaffold:undefined}};
  const old = woodLines(without,mid).line;
  const kept = lines.filter((line,i)=>line && !old[i]);
  assert.ok(kept.length>0);
  assert.deepEqual(woodLines(loaded,mid).line.map(Boolean),lines.map(Boolean));
  assert.deepEqual(woodLines(g,TIER_SHAPES[0]).line.map(Boolean),woodLines(without,TIER_SHAPES[0]).line.map(Boolean));
  assert.ok(woodLines(g,TIER_SHAPES[2]).line.every(line=>!line));
  for (let i=1;i<sk.count;i++) {
    if (lines[i] && sk.parent[i]>0) assert.ok(lines[sk.parent[i]],"retained wood must be connected");
    if (old[i]) assert.ok(lines[i]);
  }
  // No omitted path may exceed the terminal allowance, even if a
  // single internode crosses the threshold.
  for (let i = 1; i < sk.count; i++) {
    let p = i;
    while (p > 0 && !lines[p]) p = sk.parent[p];
    assert.ok(sk.along[i] - sk.along[p] <= 0.05 * g.size.height + 1e-5);
  }
  const mesh = woodPieces([g],mid);
  const normals = mesh.attributes.aNormal.array;
  assert.ok(normals.every(Number.isFinite));
  assert.ok(normals.some((x,i)=>i%3===0 && x===0 && normals[i+1]===0 && normals[i+2]===0));
  const radial = mesh.attributes.aRadial.array;
  const minRadius = Math.min(sk.radius[0] * mid.woodFrom, g.size.height * 0.0012);
  for (let i = 0; i < normals.length / 3; i++) {
    if (normals[3*i] || normals[3*i+1] || normals[3*i+2]) continue;
    assert.ok(radial[4*i+3] >= minRadius - 1e-6, "middle ribbons survive the subpixel fade");
  }
  assert.ok(mesh.index.every(i=>i<normals.length/3));
});
