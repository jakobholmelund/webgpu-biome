import assert from "node:assert/strict";
import test from "node:test";
import { foliageProfile } from "../lab/foliage.ts";
import { renderedCsv } from "../tools/calibration/coverage.mjs";

function image(width, height, luma) {
  const data = new Uint8ClampedArray(width*height*4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const v = luma(x,y);
    data.set(v == null ? [255,0,255,255] : [v,v,v,255], 4*(y*width+x));
  }
  return {width,height,data};
}

test("under-canopy measurements ignore magenta, including when foliage covers the corners", () => {
  assert.equal(foliageProfile(image(8,8,()=>null)),null);
  const result = foliageProfile(image(4,5,x=>[31,32,null,125][x]));
  assert.equal(result.median,32);
  assert.equal(result.dark,1/3);
});

test("vertical banding distinguishes stacked layers at equal cover regardless of brightness", () => {
  const dense = foliageProfile(image(80,160,x=>x < 40 ? 140 : null));
  const striped = value => foliageProfile(image(80,160,(x,y)=>x < (y%16 < 8 ? 70 : 10) ? value : null));
  assert.equal(dense.banding,0);
  assert.ok(striped(25).banding > .2);
  assert.equal(striped(25).banding,striped(230).banding);
});

test("calibration reports matched under-canopy light separately from clipped silhouettes", () => {
  const sample = median => ({shots:{underMask:{profile:median ? {median,dark:.2} : null}}});
  const pairs = [{before:sample(29),after:sample(55)},{before:sample(82),after:sample(null)}];
  const csv = renderedCsv([{name:"Test",before:{metrics:{}},after:{metrics:{}},review:{pairs}}]);
  assert.match(csv,/sprays,0,.*?,1,29\.0000,55\.0000,0\.2000,0\.2000/);
});
