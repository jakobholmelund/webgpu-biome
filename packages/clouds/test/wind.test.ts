import assert from "node:assert/strict";
import test from "node:test";
import { PerspectiveCamera } from "three/webgpu";
import { createVolumetricSky } from "../src/index.ts";
import { card } from "./card.ts";

/** Where the clouds have been blown to, and which way and how far they lean, frame by frame. */
function flown(frames: { time: number; from: number }[], form: "domes" | "towers" = "domes") {
  const { device, frames: written } = card(), sky = createVolumetricSky({ form }), camera = new PerspectiveCamera(60, 16 / 9, 0.5, 40000);
  const renderer = { backend: { device }, getDrawingBufferSize: (v: { set(x: number, y: number): void }) => v.set(640, 360) };
  const out = frames.map(({ time, from }) => {
    written.length = 0;
    sky.update(renderer as never, camera, { time, windAngleDeg: from });
    const [uni, extra] = [written.find((f) => f.length === 64)!, written.find((f) => f.length === 60 || f.length === 128 || (f.length > 40 && f.length !== 64))!];
    return { x: uni[52], z: uni[53], leanX: extra[32], leanZ: extra[33], fibre: [extra[34], extra[35]] };
  });
  sky.dispose();
  return out;
}
const near = (a: number, b: number, by: number, what: string) => assert.ok(Math.abs(a - b) < by, `${what}: ${a} is not ${b}`);

test("under a steady wind a time is a sky, however one got there", () => {
  const [straight] = flown([{ time: 1800, from: 245 }]), stepped = flown([0, 10, 700, 1800].map((time) => ({ time, from: 245 }))).at(-1)!;
  for (const k of ["x", "z", "leanX", "leanZ"] as const) near(stepped[k], straight[k], 0.01, k);
  near(Math.hypot(straight.x, straight.z), 1800 * 14, 0.1, "way");
  const back = flown([{ time: 1800, from: 245 }, { time: 60, from: 245 }]).at(-1)!, there = flown([{ time: 60, from: 245 }])[0];
  for (const k of ["x", "z"] as const) near(back[k], there[k], 0.01, `back in time, ${k}`);
});

test("each kind leans at its own pace, and neither past the most", () => {
  for (const [form, minute] of [["domes", 0.042], ["towers", 0.056]] as const) {
    const [young, old] = [60, 7200].map((time) => flown([{ time, from: 245 }], form)[0]);
    near(Math.hypot(young.leanX, young.leanZ), minute, 0.001, form); near(Math.hypot(old.leanX, old.leanZ), 0.3, 1e-6, form);
  }
});

test("a wind that is no number leaves no mark, and time run back undoes what it did", () => {
  const steady = [10, 11, 12, 500].map((time) => ({ time, from: 245 })), holed = steady.map((f, i) => (i === 1 ? { ...f, from: Number.NaN } : f));
  assert.deepEqual(flown(holed).at(-1), flown(steady).at(-1));
  assert.deepEqual(flown([{ time: Number.NaN, from: 245 }, steady[3]]).at(-1), flown([steady[3]]).at(-1));
  const there = flown([{ time: 8 * 3600, from: 245 }, { time: 18 * 3600, from: 155 }, { time: 8 * 3600, from: 245 }]);
  near(there[2].x, there[0].x, 0.1, "x"); near(there[2].z, there[0].z, 0.1, "z");
});

test("a wind that turns takes the clouds along from where they are", () => {
  for (const form of ["domes", "towers"] as const) {
    const turn = flown(Array.from({ length: 91 }, (_, i) => ({ time: 3600 + i / 10, from: 200 + i })), form);
    for (let i = 1; i < turn.length; i++) near(Math.hypot(turn[i].x - turn[i - 1].x, turn[i].z - turn[i - 1].z), 1.4, 0.02, "a tenth of a second");
    const lean = turn.map((f) => Math.atan2(f.leanZ, f.leanX));
    assert.ok(Math.abs(lean.at(-1)! - lean[0]) < 0.05, "their tops turn slowly");
    assert.deepEqual(turn.at(-1)!.fibre, turn[0].fibre, "the high ice keeps its grain");
  }
});

test("clouds lean downwind at last, also when the wind goes right about", () => {
  const frames = flown([{ time: 0, from: 0 }, ...Array.from({ length: 41 }, (_, i) => ({ time: i * 60, from: 180 }))]), last = frames.at(-1)!;
  near(last.leanX, -0.3, 0.005, "downwind after forty minutes");
  near(Math.abs(last.leanZ), 0, 0.05, "across");
  for (const f of frames) assert.ok(Math.hypot(f.leanX, f.leanZ) <= 0.3001);
});
