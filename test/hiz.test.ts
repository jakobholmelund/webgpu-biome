import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HIZ_BASE_H,
  HIZ_BASE_W,
  HIZ_MAX_UINT,
  type HiZCamera,
  canopyDepthMetric,
  downsampleHiZCpu,
  hizLayout,
  isSphereOccludedHiZ,
  ndcDepth,
  splatCanopyHiZCpu,
} from "../src/hiz.ts";

test("hizLayout builds complete mip chain down to 1x1 without overlapping slices", () => {
  const layout = hizLayout(HIZ_BASE_W, HIZ_BASE_H);
  assert.equal(layout.levels[0].width, 256);
  assert.equal(layout.levels[0].height, 128);
  const last = layout.levels[layout.levels.length - 1];
  assert.equal(last.width, 1);
  assert.equal(last.height, 1);
  let sum = 0;
  for (const lv of layout.levels) {
    assert.equal(lv.offset, sum);
    sum += lv.width * lv.height;
  }
  assert.equal(sum, layout.total);
});

test("ndcDepth satisfies reversed-Z and standard-Z endpoints monotonically", () => {
  const near = 0.1;
  const far = 3000;
  assert.ok(Math.abs(ndcDepth(near, near, far, true) - 1) < 1e-6);
  assert.ok(Math.abs(ndcDepth(far, near, far, true) - 0) < 1e-6);
  assert.ok(Math.abs(ndcDepth(near, near, far, false) - 0) < 1e-6);
  assert.ok(Math.abs(ndcDepth(far, near, far, false) - 1) < 1e-6);
  assert.ok(ndcDepth(10, near, far, true) > ndcDepth(100, near, far, true));
  assert.ok(ndcDepth(10, near, far, false) < ndcDepth(100, near, far, false));
});

test("downsampleHiZCpu propagates trailing odd-dimension clear-sky gaps conservatively to root", () => {
  const layout = hizLayout(7, 5);
  const buf = new Uint32Array(layout.total).fill(HIZ_MAX_UINT);
  // Leave a single clear-sky texel (0) in the trailing odd column/row at (6, 4).
  buf[4 * 7 + 6] = 0;
  downsampleHiZCpu(buf, layout);
  const root = layout.levels[layout.levels.length - 1];
  assert.equal(buf[root.offset], 0, "conservative min must preserve odd-boundary sky gap");
});

test("splatCanopyHiZCpu and isSphereOccludedHiZ cull occluded trees without false positives", () => {
  const layout = hizLayout(HIZ_BASE_W, HIZ_BASE_H);
  const buf = new Uint32Array(layout.total);
  const cam: HiZCamera = {
    x: 0,
    y: 5,
    z: 0,
    right: [1, 0, 0],
    up: [0, 1, 0],
    forward: [0, 0, -1],
    near: 0.1,
    tanHalfFovY: Math.tan((25 * Math.PI) / 180),
    aspect: 16 / 9,
  };
  // Dense foreground occluder wall of overlapping canopy cores at z = -60 m.
  const wall = [];
  for (let i = -3; i <= 3; i++) {
    for (let j = 0; j <= 2; j++) {
      wall.push({ cx: i * 3.5, cy: 3 + j * 3.5, cz: -60, radius: 3.5 });
    }
  }
  splatCanopyHiZCpu(buf, layout, wall, cam);
  assert.ok(canopyDepthMetric(60, cam.near) > canopyDepthMetric(200, cam.near));

  // Small tree directly behind the foreground wall at z = -200 m -> occluded.
  assert.equal(isSphereOccludedHiZ(buf, layout, 0, 5, -200, 3, cam), true);
  // Tree well off to the side where sky is clear -> visible.
  assert.equal(isSphereOccludedHiZ(buf, layout, 45, 5, -200, 3, cam), false);
  // Tree in front of the wall at z = -30 m -> visible.
  assert.equal(isSphereOccludedHiZ(buf, layout, 0, 5, -30, 3, cam), false);
  // Tall tree rising above the wall's line-of-sight horizon (33.3 m at z=-200) -> visible.
  assert.equal(isSphereOccludedHiZ(buf, layout, 0, 40, -200, 5, cam), false);
  // Tree overlapping camera near plane -> never culled.
  assert.equal(isSphereOccludedHiZ(buf, layout, 0, 5, -1, 3, cam), false);
});
