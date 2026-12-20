import assert from "node:assert/strict";
import test from "node:test";
import {
  ALL_SPECIES, decodeCambiumDna as decode, encodeCambiumDna as encode, simulateCambiumTree,
} from "../src/index.ts";
import { reduceInnerShoots, spreadShoots } from "../src/cambium/spread.ts";
import { LEGACY_HAWTHORN_DNA, LEGACY_WESTERN_HEMLOCK_DNA } from "./legacyFixture.ts";

const source = name => decode(name === "Hawthorn" ? LEGACY_HAWTHORN_DNA : name === "Western hemlock" ? LEGACY_WESTERN_HEMLOCK_DNA : ALL_SPECIES.find(sp => sp.name === name).dna);

test("gap response and inner shoot reduction preserve older CDNA1 layouts when inactive", () => {
  const original = source("Hawthorn");
  for (const extra of [{}, { sprayFill:.63 }, { crownRecruitment:.77, shootCohesion:.56 }]) {
    const code = encode({...original, ...extra});
    const d = decode(code);
    assert.equal(d.shootGapResponse, 0);
    assert.equal(d.innerShootReduction, 0);
    const trial = decode(encode({...d, shootGapResponse:.625, innerShootReduction:2}));
    assert.equal(trial.shootGapResponse, .625);
    assert.equal(trial.innerShootReduction, 1);
    assert.equal(encode({...trial, shootGapResponse:0, innerShootReduction:0}), code);
    assert.equal(encode({...d, shootGapResponse:NaN, innerShootReduction:-2}), code);
  }
});

function shoots(n) {
  const a = value => new Float32Array(n).fill(value);
  return {
    count:n, x:a(0), y:a(2), z:a(0), dx:a(0), dy:a(0), dz:a(1),
    ux:a(0), uy:a(1), uz:a(0), scale:a(1), sky:a(.5), seedVar:a(.5),
    nodeIndex:Int32Array.from({length:n}, (_,i)=>i),
  };
}

test("crowded shoots share gaps on both sides and avoid the clear stem, top and isolated tips", () => {
  const t = shoots(10);
  t.x[9] = 4;
  const order = new Uint8Array(t.count).fill(2);
  order[0] = 0;
  spreadShoots(t,order,1.25,2.75,4,1,.5);
  assert.ok(t.dy.some(y=>y > .25));
  assert.ok(t.dy.some(y=>y < -.25));
  assert.equal(t.dy[0], 0);
  assert.equal(t.dy[9], 0);
  assert.ok(t.dy.every(y=>Math.abs(y)<=.75));
});

test("inner reduction protects bright shoots, the edge, the top and the main axis", () => {
  const t = shoots(5);
  t.sky.fill(0);
  t.sky[1] = .8;
  t.x[2] = 3;
  t.y[3] = 4;
  reduceInnerShoots(t,new Uint8Array([0,1,1,1,1]),1,4,3,1);
  assert.deepEqual(Array.from(t.scale.slice(0,4)),[1,1,1,1]);
  assert.ok(t.scale[4] > 0 && t.scale[4] < .25);
});

test("crown response keeps attachments, woody forks, leader pose and valid frames across growth forms", () => {
  for (const name of ["Hawthorn","Western hemlock"]) {
    const base = {...source(name),crownRecruitment:.5};
    const grow = d => simulateCambiumTree(d,71157,{computeShadows:false});
    const before = grow(base);
    const active = {...base,shootGapResponse:1,innerShootReduction:.8};
    const after = grow(active);
    assert.deepEqual(after.skeleton,before.skeleton);
    assert.deepEqual(grow({...active,name:"Unnamed",scanSpecies:"Unnamed"}).twigs, after.twigs);
    const t = after.twigs, old = before.twigs;
    for (const key of ["x","y","z","nodeIndex","seedVar","count","sunVis4"]) {
      assert.deepEqual(t[key],old[key],key);
    }
    assert.ok(t.dy.some((y,i)=>Math.abs(y-old.dy[i]) > .1));
    assert.ok(t.scale.some((x,i)=>x < old.scale[i]));
    for (let i = 0; i < t.count; i++) {
      assert.ok(t.scale[i] > 0 && t.scale[i] <= old.scale[i]);
      assert.ok(Math.abs(Math.hypot(t.dx[i],t.dy[i],t.dz[i])-1)<1e-5);
      assert.ok(Math.abs(Math.hypot(t.ux[i],t.uy[i],t.uz[i])-1)<1e-5);
      assert.ok(Math.abs(t.ux[i]*t.dx[i]+t.uy[i]*t.dy[i]+t.uz[i]*t.dz[i])<1e-5);
      if (!after.skeleton.order[t.nodeIndex[i]]) {
        assert.equal(t.dy[i], old.dy[i]);
        assert.equal(t.scale[i], old.scale[i]);
      }
    }
  }
});
