import test from "node:test";
import assert from "node:assert/strict";
import {
  ALL_SPECIES, decodeCambiumDna as decode, encodeCambiumDna as encode, growCambiumTree, simulateCambiumTree,
} from "../src/index.ts";
import { cambiumTreeAsGrown } from "../src/cambium.ts";
import { MAX_RECRUITS, competeForLight, recruitCrown } from "../src/cambium/recruit.ts";
import { countBoughForks } from "../tools/boughs.mjs";
import { variantFor } from "../tools/calibration/metrics.mjs";
import { LEGACY_HAWTHORN_DNA, LEGACY_STONE_PINE_DNA } from "./legacyFixture.ts";

const species = name => ALL_SPECIES.find(s => s.name === name);
const base = decode(LEGACY_HAWTHORN_DNA);

test("recruitment round-trips independently of the previous CDNA1 tail", () => {
  for (const sprayFill of [0, .875]) {
    const old = encode({...base,sprayFill});
    assert.equal(decode(old).crownRecruitment, 0);
    const active = decode(encode({...base,sprayFill,crownRecruitment:.8}));
    assert.equal(active.crownRecruitment,.8);
    assert.equal(active.sprayFill,sprayFill);
    assert.equal(encode({...active,crownRecruitment:0}),old);
  }
  assert.equal(decode(encode({...base,crownRecruitment:2})).crownRecruitment,1);
});

test("recruitment adds supported wood and clustered daughters without moving established axes", () => {
  const grow = (crownRecruitment,name) => simulateCambiumTree({...base,name,scanSpecies:name,crownRecruitment},
    92107,{computeShadows:false});
  const original = grow(0,"A"), trial = grow(1,"A"), repeat = grow(1,"B");
  const s = trial.skeleton, start = original.skeleton.count;
  assert.deepEqual(repeat.skeleton,s);
  assert.deepEqual(repeat.twigs,trial.twigs);
  assert.ok(s.count > start && s.count <= start + Math.min(MAX_RECRUITS,start*.12));
  for (const key of ["x","y","z","radius","parent","order"]) {
    assert.deepEqual(s[key].subarray(0,start),original.skeleton[key],key);
  }
  const children = new Uint16Array(s.count);
  for (let i = start; i < s.count; i++) {
    const p = s.parent[i];
    assert.ok(p >= 0 && p < i && trial.nodeState[p] === 1);
    assert.ok(s.radius[i] > 0 && s.radius[i] <= s.radius[p]);
    assert.ok(Math.hypot(s.x[i]-s.x[p],s.y[i]-s.y[p],s.z[i]-s.z[p]) > 0);
    assert.ok(s.limb[i] > 0 && s.limb[i] <= i);
    children[p]++;
  }
  assert.ok(children.subarray(start).some(n => n >= 2));
  assert.ok(trial.twigs.nodeIndex.some(i => i >= start));
  assert.ok(trial.twigs.count <= original.twigs.count * 1.15);
});

test("the shared sky uses world coordinates and a blocked or dark crown releases no buds", () => {
  const {skeleton:s,nodeState} = simulateCambiumTree(base,92107,{computeShadows:false});
  function flush(light,blocked) {
    const count = s.count, capacity = count + MAX_RECRUITS;
    const copy = a => { const b = new a.constructor(capacity); b.set(a); return b; };
    const kids = new Int32Array(capacity);
    for (const p of s.parent) if (p >= 0) kids[p]++;
    const wood = {x:copy(s.x),y:copy(s.y),z:copy(s.z),state:copy(nodeState),kids,
      radius:copy(s.radius),order:copy(s.order),stress:new Float32Array(capacity),azimuth:new Float32Array(capacity)};
    const grid = {hasObstacles:true,sampleSky:(x,y,z) => {
      assert.ok(x>80 && y>=200 && z>280);
      return light;
    }, obstacleForce:() => ({blocked})};
    let n = count;
    recruitCrown({...base,crownRecruitment:1},77,[100,200,300],grid,wood,count,Math.max(...s.y),
      Math.max(...s.x.map((x,i) => Math.hypot(x,s.z[i]))),(p,x,y,z,r,order) => {
        wood.x[n]=x; wood.y[n]=y; wood.z[n]=z; wood.radius[n]=r; wood.order[n]=order;
        return n++;
      });
    return n-count;
  }
  assert.ok(flush(1,false) > 0);
  assert.equal(flush(0,false),0);
  assert.equal(flush(1,true),0);
});

test("the far subset keeps shaded lower shoots and primary tips survive a tight budget", () => {
  const n = 68, zero = new Float32Array(n);
  const s = {x:zero,y:Float32Array.from({length:n},(_,i)=>i),z:zero,dx:zero,dy:zero,dz:zero,
    scale:new Float32Array(n).fill(1),sky:Float32Array.from({length:n},(_,i)=>i<32?.1:1),
    priority:Uint8Array.from({length:n},(_,i)=>i%2?0:2)};
  const all = competeForLight(s,n,n,n);
  assert.equal(new Set(all).size,n);
  assert.equal(all.filter((i,k) => k%8===0 && i<32).length,4);
  const kept = competeForLight(s,n,32,n);
  assert.equal(kept.length,35);
  for (let i=0;i<n;i+=2) assert.ok(kept.includes(i));
});

test("fine recruitment preserves all 66 substantial forks in a planned crown", () => {
  const sp = species("Stone pine");
  const dna = encode({...decode(LEGACY_STONE_PINE_DNA),scaffoldPlanForks:66,scaffoldPlanBoughs:2,scaffoldLeaderRise:.86,
    scaffoldForkRun:.188,scaffoldDaughterRatio:.8,clearStemFraction:.245,scaffoldSweep:.85,
    scaffoldSideBranching:1,scaffoldLoadResponse:.94,crownRecruitment:1});
  for (const seed of [96137,242117,559411]) {
    const v = variantFor(sp,seed);
    // (As grown: the wood laid after it, src/cambium/ramify.ts, thins a limb to what it bears.)
    const {tree} = cambiumTreeAsGrown({...sp,dna},v.size,v.seed);
    assert.equal(countBoughForks(tree).substantialForks,66);
  }
});

test("cohesion alone turns neighbouring sprays without moving the wood or changing shoot count", () => {
  const dna = decode(encode({...base,shootCohesion:.75}));
  assert.equal(dna.shootCohesion,.75);
  assert.equal(dna.crownRecruitment,0);
  assert.equal(encode({...dna,shootCohesion:0}),encode(base));
  const grow = d => simulateCambiumTree(d,10711,{computeShadows:false});
  const before = grow(base), after = grow(dna);
  assert.deepEqual(after.skeleton,before.skeleton);
  const t = after.twigs;
  for (const k of ["x","y","z","nodeIndex","count"]) assert.deepEqual(t[k],before.twigs[k]);
  assert.ok(t.dy.some((y,i) => Math.abs(y-before.twigs.dy[i]) > .02));
  for (let i=0;i<t.count;i++) {
    assert.ok(Math.abs(Math.hypot(t.dx[i],t.dy[i],t.dz[i])-1) < 1e-5);
    assert.ok(Math.abs(t.ux[i]*t.dx[i]+t.uy[i]*t.dy[i]+t.uz[i]*t.dz[i]) < 1e-5);
    if (!after.skeleton.order[t.nodeIndex[i]]) assert.equal(t.dy[i],before.twigs.dy[i]);
  }
});

test("a competition sweep changes only its two loci and scores the untouched variant seeds", async () => {
  const { calibrate } = await import("../tools/calibration/search.mjs");
  const report = calibrate({name:"Hawthorn",initial:encode({...base,sprayFill:.71}),competition:true,seed:98231});
  assert.equal(report.history.length,1);
  assert.equal(report.history[0].trials,8);
  const initial = decode(report.before.code);
  for (const c of report.shortlist) {
    const dna = decode(c.code);
    for (const key of Object.keys(initial)) {
      if (!["crownRecruitment","shootCohesion"].includes(key)) assert.deepEqual(dna[key],initial[key],key);
    }
  }
  assert.equal(report.after.rows.length,12);
  assert.deepEqual(report.after.rows.map(r=>r.variant),report.before.rows.map(r=>r.variant));
  assert.deepEqual(report.after.rows.map(r=>r.seed),report.seeds.test);
});
