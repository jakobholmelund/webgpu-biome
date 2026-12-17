import test from "node:test";
import assert from "node:assert/strict";
import { bounds,isolate } from "../tools/benchmark/masks.mjs";
import { compare,lighting,profile } from "../tools/benchmark/profile.mjs";
import { hierarchy } from "../tools/benchmark/structure.mjs";
import { overlap } from "../tools/benchmark/report.mjs";
import { ALL_SPECIES } from "../src/index.ts";
import { studyPlan } from "../tools/benchmark/capture.mjs";
import { variantFor } from "../tools/calibration/metrics.mjs";

function silhouette({s=1,x=12,width=96,cut=0,shade=96,flip=false}={}) {
  const w=240*s,h=200*s;
  const mask=new Uint8Array(w*h);
  for(let j=0;j<160*s;j++) for(let i=0;i<width*s;i++) {
    const stem=Math.abs(i+.5-width*s/2)<6*s;
    const leaf=j<120*s && (i>=14*s||j>=24*s) && !(j>=40*s && j<(40+cut)*s);
    if(leaf||stem) mask[(j+10*s)*w+x+(flip ? width*s-i-1:i)]=1;
  }
  const box=bounds(mask,w);
  const light=lighting({width:w,data:new Uint8Array(w*h*4).fill(shade)},mask);
  const view={width:w,height:h,profile:profile(mask,w,box),box,light};
  return {side:view,wood:view,up:view};
}

test("isolation rejects the key and crops the subterranean trunk only from centred views",()=>{
  const frame={width:4,height:8,data:Buffer.alloc(128),shot:{eye:[0,1,2],target:[0,1,0],fov:90}};
  frame.data.set([255,0,255,255]);
  const m=isolate(frame);
  assert.equal(m[0],0);
  assert.equal(bounds(m,4).y1,5);
  assert.equal(bounds(isolate(frame,null,true),4).y1,7);
  assert.equal(isolate(frame,"unreviewed.avif"),null);
  assert.equal(overlap(m,m),1);
  assert.equal(overlap(m,m.map(x=>1-x)),0);
});

test("the normalized profile preserves scale, placement and reflections",()=>{
  const source=silhouette();
  const p=source.side.profile;
  assert.equal(p.ratio,.3);
  assert.equal(p.base,.25);
  assert.equal(p.holes,0);
  for(const opts of [{x:61},{s:2},{flip:true}]) {
    const result=compare(silhouette(opts),source);
    for(const value of Object.values(result.scores)) assert.equal(value,100);
  }
});

test("known distortions lower the appropriate score and leave unrelated measurements alone",()=>{
  const a=silhouette(), scores=opt=>compare(silhouette(opt),a).scores;
  assert.ok(scores({width:156}).outline<scores({width:112}).outline);
  assert.ok(scores({cut:42}).gaps<scores({cut:12}).gaps);
  assert.ok(scores({cut:12}).foliage<100);
  assert.ok(scores({shade:35}).light<scores({shade:76}).light);
  assert.equal(scores({shade:35}).outline,100);
  assert.equal(scores({width:160}).light,100);
  assert.ok(scores({width:160}).wood<100);
});

test("clipped and small outlines, missing photos and missing bare views do not create a grade",()=>{
  assert.equal(silhouette({x:0}).side.profile,null);
  assert.equal(profile(new Uint8Array(16),4,{height:4,width:4}),null);
  assert.equal(bounds(new Uint8Array(20),5),null);
  const a=silhouette();
  assert.equal(compare(a,{side:a.side,up:a.up}).scores.wood,null);
  assert.equal(compare(a,{side:a.side}).scores.light,null);
  assert.ok(Object.values(compare(a,{}).scores).every(v=>v===null));
});

test("hierarchy ignores dead limbs and handles multiple collars",()=>{
  const skeleton={count:8,parent:[-1,0,0,1,1,2,2,-1],order:[0,1,1,2,2,2,2,0],
    y:[0,2,4,7,7,7,7,0],radius:Array(8).fill(.1)};
  const tree={skeleton,size:{height:10}};
  assert.equal(hierarchy(tree).order,3);
  assert.equal(hierarchy(tree).branchQ50,.2);
  tree.nodeState=[1,1,1,1,1,1,0,1];
  assert.equal(hierarchy(tree).order,2);
});

test("held-out placements are disjoint after variant selection and reproduce on rerun",()=>{
  const sp=ALL_SPECIES.find(s=>s.name==="Blackthorn");
  const plan=()=>studyPlan([sp],872343,2,{})[0];
  const p=plan();
  assert.deepEqual(p,plan());
  assert.equal(new Set([...p.reserved.map(n=>variantFor(sp,n).seed),...p.cases.map(c=>c.variant)]).size,14);
});

test("annual observations preserve branch identity and cannot change the fitted tree",async()=>{
  const {growCambiumTree}=await import("../src/index.ts");
  const sp=ALL_SPECIES.find(s=>s.name==="Oak"), v=variantFor(sp,9438489);
  const expected=growCambiumTree(sp,v.size,v.seed);
  const series=[];
  const observed=growCambiumTree(sp,v.size,v.seed,undefined,{onGrowthYear(frame){
    series.push(frame);
    frame.x.fill(NaN); // Deliberately damage the snapshots to test isolation.
  }});
  assert.ok(series.length>4);
  assert.equal(series.length,series[0].years);
  for(const [i,frame] of series.entries()){
    assert.equal(frame.year,i+1);
    if(!i) continue;
    const prev=series[i-1];
    assert.deepEqual(frame.parent.slice(0,prev.parent.length),prev.parent);
    assert.deepEqual(frame.birthYear.slice(0,prev.parent.length),prev.birthYear);
  }
  assert.deepEqual(observed.skeleton,expected.skeleton);
  assert.deepEqual(observed.clumps,expected.clumps);
});
