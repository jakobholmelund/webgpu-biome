import test from "node:test";
import assert from "node:assert/strict";
import { ALL_SPECIES, decodeCambiumDna as decode, encodeCambiumDna as encode, growCambiumTree } from "../src/index.ts";
import { crownCoverage } from "../lab/foliage.ts";
import { fillSprays } from "../src/cambium/sprayFill.ts";
import { variantFor } from "../tools/calibration/metrics.mjs";
import { LEGACY_HAWTHORN_DNA, LEGACY_WESTERN_HEMLOCK_DNA } from "./legacyFixture.ts";

test("empty bands between leafy layers count even when each occupied row is solid", () => {
  const full = new Uint8Array(100).fill(1);
  assert.deepEqual(crownCoverage(full,10),{cover:1,bridge:1,pixels:100});
  full.fill(0,40,60);
  assert.deepEqual(crownCoverage(full,10),{cover:.8,bridge:0,pixels:80});
  assert.deepEqual(crownCoverage(full.fill(0),10),{cover:0,bridge:0,pixels:0});
  const tapered = Uint8Array.from([0,1,0, 1,1,1, 1,1,1]);
  assert.equal(crownCoverage(tapered,3).cover,1);
});

test("sparse shoots have room to extend, stems and low hanging tips are protected", () => {
  const twigs = {count:5,x:[0,.1,3,6,9],y:[4,4,4,4,.3],z:[0,0,0,0,0],dx:[0,0,0,0,0],
    dy:[0,0,0,0,-1],dz:[1,1,1,1,0],nodeIndex:[0,1,2,3,4],scale:[1,1,1,1,1]};
  fillSprays(twigs,{order:[1,1,1,0,1]},15,1);
  assert.ok(twigs.scale[2]>twigs.scale[0] && twigs.scale[0]>1);
  assert.deepEqual(twigs.scale.slice(3),[1,1]);
});

test("spray fill is opt-in and can round-trip with or without dorsal branching", () => {
  const original = decode(LEGACY_HAWTHORN_DNA);
  for (const dorsalBranching of [0, .7]) {
    const old = encode({...original,dorsalBranching});
    assert.equal(decode(old).sprayFill,0);
    const next = decode(encode({...original,dorsalBranching,sprayFill:.75}));
    assert.equal(next.sprayFill,.75);
    assert.equal(next.dorsalBranching,dorsalBranching);
    assert.equal(encode({...next,sprayFill:0}),old);
  }
});

test("fill preserves all branches, anchors and shoot counts in renamed trees", () => {
  const sp = ALL_SPECIES.find(s=>s.name==="Western hemlock");
  const v = variantFor(sp,731);
  const grow = strength => growCambiumTree({...sp,name:"Trial",dna:encode({...decode(LEGACY_WESTERN_HEMLOCK_DNA),name:"Trial",sprayFill:strength})},v.size,v.seed);
  const before = grow(0), after = grow(.85);
  assert.deepEqual(before.skeleton,after.skeleton);
  assert.deepEqual(before.clumps,after.clumps);
  const {scale:first,...a} = before.cambium.twigs;
  const {scale:second,...b} = after.cambium.twigs;
  assert.deepEqual(a,b);
  assert.ok(second.some((s,i)=>s>first[i]));
  assert.ok(second.every((s,i)=>s>=first[i] && s<=first[i]*2.051));
  assert.deepEqual(after.cambium.twigs.scale,grow(.85).cambium.twigs.scale);
});

test("a cached sweep measures the same tree as independent DNA growth", async () => {
  const { specimen, sweepSprays } = await import("../tools/calibration/metrics.mjs");
  const sp = ALL_SPECIES.find(s=>s.name==="Hawthorn");
  const dna = decode(sp.dna);
  const steps = [0,.375,1];
  const rows = sweepSprays(sp,encode({...dna,sprayFill:0}),85731,steps);
  for (const [i,sprayFill] of steps.entries()) {
    const single = specimen(sp,encode({...dna,sprayFill}),85731);
    assert.equal(single.variant,rows[i].variant);
    assert.deepEqual(single.metrics,rows[i].metrics);
  }
});

test("the search protects visible foliage and costs and retains distinct trees", async () => {
  const { grade, distinctParents } = await import("../tools/calibration/search.mjs");
  const t = {ranges:{cover:[.6,.9]},protect:{}};
  const row = {ms:0,metrics:{nodes:50,clumps:80,cover:.8,bridge:.6,footprint:.8,shoots:300,sprayArea:1}};
  const trial = {ms:0,metrics:{...row.metrics,cover:.7,bridge:.5,footprint:.6,shoots:360,sprayArea:3}};
  assert.deepEqual(grade([trial],t,[row]).warnings,["shoots cost above budget","spray area above budget","lost projected foliage","lost shoot cover","weaker crown continuity"]);
  assert.deepEqual(distinctParents([row,{...row,code:"neutral"},trial],2),[row,trial]);
});

test("mask measurements ignore clear pixels and reject clipped or empty captures", async () => {
  const { foliageMask } = await import("../lab/foliage.ts");
  const image = {width:5,height:5,data:new Uint8Array(100)};
  assert.equal(foliageMask(image),null);
  image.data[12*4] = 255;
  assert.deepEqual(foliageMask(image),{cover:1,bridge:1,pixels:1});
  image.data[14*4] = 255;
  assert.equal(foliageMask(image),null);
});

test("a clipped trial removes the matching baseline from the image mean", async () => {
  const { renderedCsv } = await import("../tools/calibration/coverage.mjs");
  const side = cover => ({shots:{sprays:{coverage:cover?{cover,bridge:.4}:null}}});
  const pair = (a,b) => ({before:side(a),after:side(b)});
  const csv=renderedCsv([{name:"A",before:{code:"a",metrics:{}},after:{code:"b",metrics:{}},
    review:{pairs:[pair(.5,.7),pair(.1,null)]}}]);
  assert.match(csv,/sprays,1,0.5000,0.7000/);
  assert.match(csv,/distantSprays,0,,,,/);
});
