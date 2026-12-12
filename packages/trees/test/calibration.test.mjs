import test from "node:test";
import assert from "node:assert/strict";
import { ALL_SPECIES, decodeCambiumDna } from "../src/index.ts";
import { Random } from "../src/random.ts";
import { targetFor, pilot } from "../tools/calibration/targets.mjs";
import { penalties, grade, seedSets, breed, stages, calibrate } from "../tools/calibration/search.mjs";
import { specimen, variantFor, measure } from "../tools/calibration/metrics.mjs";

const candidates = ALL_SPECIES.filter(s => s.architecture !== "palm");
const sp = candidates.find(s => s.name === "Beech");

test("every non-palm has a DNA baseline and bounded calibration targets", () => {
  for (const tree of candidates) {
    assert.ok(tree.dna);
    const t = targetFor(tree);
    assert.notEqual(t.group, "Unclassified", tree.name);
    assert.equal(t.provisional, !pilot[tree.name]);
    for (const [lo,hi] of Object.values(t.ranges)) assert.ok(hi > lo);
  }
  const palm = ALL_SPECIES.find(s => s.architecture === "palm");
  assert.throws(() => calibrate({name:palm.name}), /Not a Cambium candidate/);
  assert.throws(() => calibrate({name:"Oak",initial:sp.dna}), /mismatch/);
});

test("the fit, selection and proof sets have disjoint variant seeds", () => {
  const sets = seedSets(sp, 1901);
  assert.deepEqual(sets, seedSets(sp, 1901));
  const seeds = Object.values(sets).flat().map(s => variantFor(sp,s).seed);
  assert.equal(new Set(seeds).size, 24);
  const run = () => specimen(sp, sp.dna, sets.test[0]);
  assert.deepEqual(run().metrics, run().metrics);
});

test("recombination preserves the identity and planned topology", () => {
  const dna = decodeCambiumDna(sp.dna);
  const genes = stages(dna).structure;
  const mutate = () => breed(sp.dna, sp.dna, genes, new Random(158), 1);
  assert.equal(mutate(), mutate());
  const child = decodeCambiumDna(mutate());
  assert.ok(Object.keys(genes).some(k => child[k] !== dna[k]));
  for (const k of Object.keys(dna)) if (!(k in genes)) assert.deepEqual(child[k],dna[k],k);
  for (const stage of Object.values(stages({...dna,scaffoldPlanForks:66}))) {
    assert.ok(!("scaffoldPlanForks" in stage));
  }
});

test("interval loss and paired guards reject regressions even at equal mean forks", () => {
  const t = {ranges:{spread:[1,2]},protect:{tips:.9},fixedForks:true};
  const m = {spread:1.5,tips:100,nodes:200,clumps:100,outline:.02,forks:66};
  const row = patch => ({metrics:{...m,...patch},ms:1});
  const original = [row(),row()];
  assert.equal(penalties(m,t,m).spread,0);
  assert.equal(penalties(row({spread:.5}).metrics,t,m).spread,.5);
  assert.deepEqual(grade(original,t,original).warnings,[]);
  const result = grade([row({forks:65,tips:20}),row({forks:67,nodes:500,outline:.2})],t,original);
  assert.deepEqual(result.warnings,["tips below retention floor","nodes cost above budget","outline regression","fork count changed"]);
});

test("a second root collar is valid, a self-parented branch is not", () => {
  const tree = {size:{height:5}, skeleton:{count:4,parent:[-1,0,-1,2],order:[0,0,0,0],
    x:[0,0,1,1],y:[0,3,0,2],z:[0,0,0,0],radius:[.1,.08,.1,.07]},
    clumps:{count:1,x:[0],y:[3],z:[0],radius:[1]}};
  assert.ok(measure(tree).dbh > 0);
  tree.skeleton.parent[3] = 3;
  assert.throws(() => measure(tree),/Invalid branch/);
});

test("the review queue reports a failed check separately from average loss", async () => {
  const { summaryCsv } = await import("../tools/calibration/search.mjs");
  const csv = summaryCsv([{name:"Test",target:{group:"Open, irregular",provisional:true}, wonSelection:true,
    wins:8,seeds:{test:Array(12)},before:{loss:.15},after:{loss:.1,warnings:["outline regression"]},
    passes:false,changed:{angle:[25,30]},seed:11}]);
  assert.match(csv,/"Open, irregular","provisional",false,true,8,12,0.15,0.1,false,"outline regression",1,11/);
});

test("annual growth has an independent sweep and cannot be mixed with another sweep", () => {
  const d = decodeCambiumDna(sp.dna);
  assert.deepEqual(Object.keys(stages(d).boughs), ["boughCoordination","shadeResponse"]);
  for (const opt of [{competition:true}, {fillOnly:true}]) {
    assert.throws(() => calibrate({name:sp.name, boughs:true, ...opt}), /single DNA sweep/);
  }
});
