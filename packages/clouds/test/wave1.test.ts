import assert from "node:assert/strict";
import test from "node:test";
import { DepthTexture, OrthographicCamera, PerspectiveCamera, type TextureNode, Vector3 } from "three/webgpu";
import { texture, vec4 } from "three/tsl";
import {
  AIRS, CLEAR_DAY, CloudsError, SKIES, WEATHERS, airAt, airBaseExtinction, createSky, createVolumetricSky,
  createWeather, extraHazePerKm, mixAir, sunDirection,
} from "../src/index.ts";
import { EXTRA_LONG } from "../src/forms/kind.ts";
import { card } from "./card.ts";

function asyncCard() {
  const base = card();
  const blocking: string[] = [];
  const asyncBuilt: string[] = [];
  const dev = base.device as unknown as Record<string, unknown>;
  const origRender = dev.createRenderPipeline as (d: { label?: string; fragment: { entryPoint: string } }) => unknown;
  const origCompute = dev.createComputePipeline as (d: { label?: string; compute: { entryPoint: string } }) => unknown;
  dev.createRenderPipeline = (d: { label?: string; fragment: { entryPoint: string } }) => {
    blocking.push(`render:${d.label ?? d.fragment.entryPoint}`);
    return origRender(d);
  };
  dev.createComputePipeline = (d: { label?: string; compute: { entryPoint: string } }) => {
    blocking.push(`compute:${d.label ?? d.compute.entryPoint}`);
    return origCompute(d);
  };
  dev.createRenderPipelineAsync = async (d: { label?: string; fragment: { entryPoint: string } }) => {
    asyncBuilt.push(`render:${d.label ?? d.fragment.entryPoint}`);
    await Promise.resolve();
    return origRender(d);
  };
  dev.createComputePipelineAsync = async (d: { label?: string; compute: { entryPoint: string } }) => {
    asyncBuilt.push(`compute:${d.label ?? d.compute.entryPoint}`);
    await Promise.resolve();
    return origCompute(d);
  };
  (dev.queue as Record<string, unknown>).onSubmittedWorkDone = async () => { await Promise.resolve(); };
  let width = 640, height = 360;
  const renderer = {
    ...base.renderer,
    init: async () => { await Promise.resolve(); },
    getDrawingBufferSize: (v: { set(x: number, y: number): void }) => v.set(width, height),
    setSize: (w: number, h: number) => { width = w; height = h; },
  };
  return { ...base, blocking, asyncBuilt, renderer };
}

test("Package 1: createSky builds zero blocking pipelines across start, weathers, prepare, depth, and 60 resizes", async () => {
  const { blocking, asyncBuilt, renderer, resources, frames } = asyncCard();
  const seenProgress: number[] = [];
  const weather = createWeather("fair");
  const sky = createSky(renderer as never, { weather, onProgress: (p) => seenProgress.push(p) });
  const camera = new PerspectiveCamera(60, 16 / 9, 0.5, 40000);

  // Calling update before ready is a safe no-op
  assert.doesNotThrow(() => sky.update(camera, { time: 0 }));
  await sky.ready;
  assert.equal(sky.failed, null);
  assert.ok(seenProgress.length >= 2 && seenProgress[0] === 0 && seenProgress.at(-1) === 1);
  assert.equal(blocking.length, 0, `expected 0 blocking pipelines at startup, got: ${blocking.join(", ")}`);
  assert.ok(asyncBuilt.length > 5, "used async pipeline compilation");

  // First frame settles, then drag window size for 60 consecutive frames: carry() keeps history without dropping frameIndex
  sky.update(camera, { time: 1 });
  const steadyResources = resources.size;
  for (let i = 1; i <= 60; i++) {
    renderer.setSize(640 + i * 8, 360 + i * 4);
    frames.length = 0;
    sky.update(camera, { time: 1 + i / 60 });
    const uni = frames.filter((f) => f.length === 64).at(-1)!;
    assert.equal(uni[15], 0, `resize frame ${i}: must not leap/reset history`);
    assert.equal(uni[3], i, `resize frame ${i}: frameIndex continues monotonically`);
    assert.equal(resources.size, steadyResources, `resize frame ${i}: zero leaked textures`);
  }

  // Prepare storm asynchronously and switch through every named weather without blocking
  await sky.prepare("storm");
  for (const name of Object.keys(WEATHERS) as (keyof typeof WEATHERS)[]) {
    sky.update(camera, { time: 100, weather: name });
  }
  assert.equal(blocking.length, 0, `expected 0 blocking pipelines across all weathers, got: ${blocking.join(", ")}`);

  sky.dispose();
  assert.equal(resources.size, 0, "all GPU resources released on dispose");
});

test("Package 1: createSky with anywhere: true builds zero blocking pipelines and carries across resize", async () => {
  const { blocking, renderer: baseRenderer, resources, frames } = asyncCard();
  const depth = new DepthTexture(640, 360);
  const depthGpu = { width: 640, height: 360, sampleCount: 1, createView: () => ({}) };
  const renderer = {
    ...baseRenderer,
    xr: { isPresenting: false },
    backend: { ...baseRenderer.backend, get: (t: object) => (t === depth ? { texture: depthGpu } : baseRenderer.backend.get(t)) },
  };
  const sky = createSky(renderer as never, { anywhere: true });
  await sky.ready;
  assert.equal(blocking.length, 0, `anywhere startup blocking: ${blocking.join(", ")}`);
  const camera = new PerspectiveCamera(60, 16 / 9, 0.5, 40000);
  const over = sky.over(vec4(0, 0, 0, 1) as never, texture(depth) as unknown as TextureNode, { camera });
  sky.update(camera, { time: 1 });
  over.updateBefore({ renderer } as never);
  const steady = resources.size;
  for (let i = 1; i <= 10; i++) {
    depthGpu.width = 640 + i * 16;
    depthGpu.height = 360 + i * 8;
    frames.length = 0;
    sky.update(camera, { time: 1 + i / 60 });
    over.updateBefore({ renderer } as never);
    const uni = frames.filter((f) => f.length === 64).at(-1)!;
    assert.equal(uni[15], 0, `anywhere resize ${i}: carry keeps history`);
    assert.equal(resources.size, steady, `anywhere resize ${i}: no leaked textures`);
  }
  assert.equal(blocking.length, 0, `anywhere resize blocking: ${blocking.join(", ")}`);
  sky.dispose();
  assert.equal(resources.size, 0);
});

test("Package 1: createSky rejects ready with CloudsError on missing WebGPU and handles mid-init dispose cleanly", async () => {
  const noGpuRenderer = { init: async () => {}, backend: {} };
  const badSky = createSky(noGpuRenderer as never);
  await assert.rejects(badSky.ready, (e: unknown) => e instanceof CloudsError && e.code === "no-webgpu");
  assert.ok(badSky.failed instanceof CloudsError && badSky.failed.code === "no-webgpu");
  badSky.dispose();

  // Dispose mid-init leaks zero resources
  const { renderer, resources } = asyncCard();
  const midSky = createSky(renderer as never);
  await Promise.resolve();
  midSky.dispose();
  await midSky.ready;
  assert.equal(resources.size, 0, "mid-init dispose destroys all allocated GPU resources");
});

test("Package 2: sun goes down to -18 deg, wind speed changes move clouds smoothly, visibility & airAt work cleanly", () => {
  // Sun down to -18 degrees
  const astro = sunDirection(-18, 180);
  assert.ok(Math.abs(Math.asin(astro[1]) * (180 / Math.PI) - (-18)) < 1e-6);
  const deeper = sunDirection(-30, 180);
  assert.ok(Math.abs(Math.asin(deeper[1]) * (180 / Math.PI) - (-18)) < 1e-6, "clamps at -18 deg");

  // Visibility in air
  assert.ok(Math.abs(airBaseExtinction(CLEAR_DAY) - 0.02265) < 1e-4);
  assert.equal(extraHazePerKm(CLEAR_DAY, 200_000), 0);
  assert.ok(Math.abs(extraHazePerKm(CLEAR_DAY, 10_000) - (0.3912 - airBaseExtinction(CLEAR_DAY))) < 1e-5);
  const hazyA = { ...CLEAR_DAY, visibility: 20_000 }, hazyB = { ...CLEAR_DAY, visibility: 5_000 };
  const mid = mixAir(hazyA, hazyB, 0.5);
  assert.ok(Math.abs(1 / mid.visibility! - 0.5 * (1 / 20_000 + 1 / 5_000)) < 1e-9, "visibility mixes as 1/visibility");

  // airAt stops at evening, never isNight
  assert.equal(airAt(40), AIRS.day);
  assert.equal(airAt(35), AIRS.day);
  assert.equal(airAt(-10), AIRS.evening);
  assert.equal(airAt(-18).isNight, false);

  // Hours are not weathers
  assert.throws(() => createWeather("dusk" as never), (e: unknown) => e instanceof CloudsError && e.code === "hour");
  assert.throws(() => createWeather("night" as never), (e: unknown) => e instanceof CloudsError && e.code === "hour");

  // Wind speed change 14 -> 5 m/s moves neither clouds nor lean by more than its way
  const { frames, renderer: known } = card();
  const renderer = { ...known, getDrawingBufferSize: (v: { set(x: number, y: number): void }) => v.set(640, 360) };
  const sky = createVolumetricSky();
  const camera = new PerspectiveCamera(60, 16 / 9, 0.5, 40000);
  const step = (time: number, speed: number) => {
    frames.length = 0;
    sky.update(renderer as never, camera, { time, wind: { from: 0, speed }, sun: { elevation: 30, azimuth: 180 } });
    const uni = frames.filter((f) => f.length === 64).at(-1)!;
    const extra = frames.filter((f) => f.length === EXTRA_LONG * 4).at(-1)!;
    return { bx: uni[52], bz: uni[53], leanX: extra[32], leanZ: extra[33] };
  };
  const a = step(100, 14);
  const b = step(101, 5);
  assert.ok(Math.abs(b.bx - a.bx - 5) < 1e-4, `cloud drift stepped by ${b.bx - a.bx}, expected 5 m`);
  assert.ok(Math.abs(b.leanX - a.leanX) <= 0.00005 * 5 + 1e-6, `lean jumped by ${b.leanX - a.leanX}`);

  // night + isNight air throws night-twice
  assert.throws(
    () => sky.update(renderer as never, camera, { time: 102, night: true, air: SKIES["moonlit-night"].air }),
    (e: unknown) => e instanceof CloudsError && e.code === "night-twice",
  );
  // invalid camera throws
  assert.throws(
    () => sky.update(renderer as never, new OrthographicCamera() as never, { time: 102 }),
    (e: unknown) => e instanceof CloudsError && e.code === "camera",
  );
  sky.dispose();
});

test("Regression: storm transition without prepare() uses zero blocking pipelines and explicit steps is respected", async () => {
  const cam = new PerspectiveCamera(60, 16 / 9, 0.5, 40000);
  cam.position.set(0, 14, 0);
  cam.lookAt(0, 14, -100);
  cam.updateMatrixWorld();

  // 1. Dynamic storm transition without calling sky.prepare("storm")
  const c = asyncCard();
  const sky = createSky(c.renderer as never);
  await sky.ready;
  sky.update(cam, { time: 0, weather: "fair" });
  sky.update(cam, { time: 1, weather: "storm" });
  // Let async Heaps.prepare resolve and run several frames so storm heaps bake incrementally
  for (let f = 2; f < 40; f++) {
    await Promise.resolve();
    sky.update(cam, { time: f * 0.1, weather: "storm" });
  }
  assert.deepEqual(c.blocking, [], `unprepared storm transition blocked on: ${c.blocking.join(", ")}`);
  sky.dispose();
  assert.equal(c.resources.size, 0, "no leaked GPU resources after dynamic storm");

  // 2. Explicit options.steps without options.quality defaults to "high" and preserves steps
  const c2 = asyncCard();
  const skySteps = createSky(c2.renderer as never, { steps: 96 });
  await skySteps.ready;
  assert.equal(skySteps.quality, "high");
  c2.frames.length = 0;
  skySteps.update(cam, { time: 0 });
  const uni = c2.frames.filter((f) => f.length === 64).at(-1)!;
  assert.equal(uni[59], 96, `expected explicit steps=96, got ${uni[59]}`);
  skySteps.dispose();
  assert.equal(c2.resources.size, 0);
});
