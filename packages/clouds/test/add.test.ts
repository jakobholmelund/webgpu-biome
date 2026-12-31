import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three/webgpu";
import {
  AIRS,
  CloudsError,
  addSky,
  createCloudLayer,
  createSky,
  createWeather,
  lightOf,
  says,
  skyOf,
  sunDirection,
} from "../src/index.ts";
import { cameraOf } from "../src/sky/over.ts";
import { card } from "./card.ts";

function fakeRenderer(overrides: Partial<{ device: GPUDevice | null; toneMapping: THREE.ToneMapping; frameId: number }> = {}) {
  const c = card();
  const frameObj = { frameId: overrides.frameId ?? 1 };
  const renderer = {
    ...c.renderer,
    backend: { ...c.renderer.backend, device: overrides.device === undefined ? c.device : overrides.device },
    toneMapping: overrides.toneMapping ?? THREE.AgXToneMapping,
    init: async () => {},
    getDrawingBufferSize: (v: THREE.Vector2) => v.set(640, 360),
    getPixelRatio: () => 1,
    _nodes: { nodeFrame: frameObj },
  } as unknown as THREE.WebGPURenderer;
  return { ...c, renderer, frameObj };
}

test("addSky adds mesh + shaded sunLight + environmentNode, no HemisphereLight, and detaches cleanly on dispose", async () => {
  const { renderer, resources, frameObj } = fakeRenderer();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.5, 40000);
  camera.position.set(0, 12, 0);

  let prevCalls = 0;
  scene.onBeforeRender = () => { prevCalls++; };
  const prevHook = scene.onBeforeRender;
  const prevEnv = scene.environmentNode;

  const sky = addSky(renderer, scene, camera, {
    weather: "fair",
    hour: 17.5,
    place: { latitude: 51.5, longitude: 0 },
  });
  assert.ok(scene.children.includes(sky.mesh));
  assert.ok(scene.children.includes(sky.sunLight));
  assert.equal(scene.children.filter((c) => c instanceof THREE.HemisphereLight).length, 0);
  assert.equal(scene.environmentNode, sky.environment);

  await sky.ready;

  // Verify light matches lightOf for the resolved sun
  const p = skyOf({ day: 172, hour: 17.5, latitude: 51.5 });
  const expected = lightOf({ sun: p.sun, moon: p.moon, height: 12 });
  assert.ok(Math.abs(sky.sunLight.intensity - 3 * expected.strength * expected.eye) < 1e-4);

  // Calling onBeforeRender with another camera (shadow/mirror) ignores sky update but calls previous hook
  const shadowCam = new THREE.PerspectiveCamera(58, 1, 0.5, 1000);
  scene.onBeforeRender(renderer, scene, shadowCam, new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), {} as THREE.Group);
  assert.equal(prevCalls, 1);
  assert.equal(sky.picture().active, false);

  // Calling with the real camera updates once per frameId
  frameObj.frameId = 10;
  scene.onBeforeRender(renderer, scene, camera, new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), {} as THREE.Group);
  scene.onBeforeRender(renderer, scene, camera, new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), {} as THREE.Group);
  assert.equal(prevCalls, 3);

  // Calling update() manually permanently turns off auto onBeforeRender updates
  sky.update(camera, { time: 80, sun: sunDirection(20, 180) });
  const afterManual = sky.light.toward.slice();
  frameObj.frameId = 11;
  scene.onBeforeRender(renderer, scene, camera, new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), {} as THREE.Group);
  assert.deepEqual(sky.light.toward, afterManual);

  // Dispose removes everything from scene, restores previous hook & env, and frees GPU resources
  sky.dispose();
  assert.ok(!scene.children.includes(sky.mesh));
  assert.ok(!scene.children.includes(sky.sunLight));
  assert.equal(scene.onBeforeRender, prevHook);
  assert.equal(scene.environmentNode, prevEnv);
  assert.equal(resources.size, 0);
});

test("addSky warns once when renderer has NoToneMapping", async () => {
  const { renderer } = fakeRenderer({ toneMapping: THREE.NoToneMapping });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.5, 40000);
  const warnings: string[] = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  let sky;
  try {
    sky = addSky(renderer, scene, camera, { sun: { elevation: 35, azimuth: 140 } });
    await sky.ready;
  } finally {
    console.warn = origWarn;
  }
  assert.ok(warnings.some((w) => /NoToneMapping/.test(w)));
  sky.dispose();
});

test("all documented user mistakes throw or warn with helpful CloudsError sentences", async () => {
  // 1. no-webgpu
  {
    const { renderer } = fakeRenderer({ device: null });
    const s = createSky(renderer);
    await assert.rejects(() => s.ready, (e: unknown) => e instanceof CloudsError && e.code === "no-webgpu");
    s.dispose();
  }
  // 2. compatibility mode (maxStorageBuffersPerShaderStage < 4)
  {
    const c = card();
    Object.assign(c.device, { limits: { maxStorageBuffersPerShaderStage: 2 } });
    const { renderer } = fakeRenderer({ device: c.device });
    const s = createSky(renderer);
    await assert.rejects(() => s.ready, (e: unknown) => e instanceof CloudsError && e.code === "compatibility");
    s.dispose();
  }
  // 3. weather typo & hour-as-weather
  assert.throws(() => createWeather("stormy" as never), (e: unknown) => e instanceof CloudsError && e.code === "weather" && /storm/.test(e.message));
  assert.throws(() => createWeather("dusk" as never), (e: unknown) => e instanceof CloudsError && e.code === "hour" && /hour/.test(e.message));
  // 4. budget & visibility
  {
    const { renderer } = fakeRenderer();
    assert.throws(() => createSky(renderer, { budget: -1 }), (e: unknown) => e instanceof CloudsError && e.code === "budget");
  }
  // 5. over without anywhere, camera orthographic, time missing, visibility, night-twice, shadeTwice, disposed, noScene
  {
    const { renderer } = fakeRenderer();
    const s = createSky(renderer);
    await s.ready;
    const cam = new THREE.PerspectiveCamera(58, 16 / 9, 0.5, 40000);
    const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    assert.throws(() => s.over({} as never, {} as never), (e: unknown) => e instanceof CloudsError && e.code === "over");
    assert.throws(() => cameraOf(ortho), (e: unknown) => e instanceof CloudsError && e.code === "camera");
    assert.throws(() => s.update(ortho as unknown as THREE.PerspectiveCamera, { time: 1 }), (e: unknown) => e instanceof CloudsError && e.code === "camera");
    assert.throws(() => s.update(cam, { time: Number.NaN }), (e: unknown) => e instanceof CloudsError && e.code === "time");
    assert.throws(() => s.update(cam, { time: 1, visibility: 0 }), (e: unknown) => e instanceof CloudsError && e.code === "visibility");
    assert.throws(() => s.update(cam, { time: 1, night: true, air: { ...AIRS.day, isNight: true } }), (e: unknown) => e instanceof CloudsError && e.code === "night-twice");

    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args) => warnings.push(args.join(" "));
    try {
      // noScene after 120 updates
      for (let i = 0; i < 120; i++) s.update(cam, { time: 10 + i / 60 });
      assert.ok(warnings.some((w) => w.includes(says.noScene().message)), "expected noScene warning after 120 updates");

      // shadeTwice
      const s2 = createSky(renderer);
      await s2.ready;
      const light = new THREE.DirectionalLight();
      s.shade(light);
      s2.shade(light);
      assert.ok(warnings.some((w) => w.includes(says.shadeTwice().message)), "expected shadeTwice warning");

      // disposed
      s.dispose();
      s.update(cam, { time: 20 });
      assert.ok(warnings.some((w) => w.includes(says.disposed().message)), "expected disposed warning");
      light.dispose();
      s2.dispose();
    } finally {
      console.warn = origWarn;
    }
  }
  // 6. milliseconds warning
  {
    const { renderer } = fakeRenderer();
    const s = createSky(renderer);
    await s.ready;
    const cam = new THREE.PerspectiveCamera(58, 16 / 9, 0.5, 40000);
    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args) => warnings.push(args.join(" "));
    try {
      const t0 = performance.now();
      s.update(cam, { time: 100 });
      await new Promise((r) => setTimeout(r, 20));
      const dtMs = performance.now() - t0;
      s.update(cam, { time: 100 + dtMs });
      assert.ok(warnings.some((w) => w.includes(says.milliseconds().message)), `expected milliseconds warning (dtMs=${dtMs.toFixed(2)})`);
    } finally {
      console.warn = origWarn;
      s.dispose();
    }
  }
});

test("createCloudLayer accepts renderer, form 'banks', and object frame overload with matching wind sign", () => {
  const { renderer, frames, resources } = fakeRenderer();
  const layer = createCloudLayer({ renderer, origin: [0, 2, 0], form: "banks", compact: true });
  // wind from 0 deg (+x) at 10 m/s blows to (-1, 0) * 10
  layer.update({ time: 1, sun: { elevation: 35, azimuth: 140 }, wind: { from: 0, speed: 10 }, coverage: 0.45 });
  layer.update({ time: 1.1, sun: { elevation: 35, azimuth: 140 }, wind: { from: 0, speed: 10 }, coverage: 0.45 });
  assert.ok(Math.abs(frames[1][12] - (-1.0)) < 1e-5, `expected dx = -1.0 (from +x -> blowing -x), got ${frames[1][12]}`);
  assert.ok(Math.abs(frames[1][13]) < 1e-5);
  layer.dispose();
  assert.equal(resources.size, 0);

  // Without device or renderer -> throws no-webgpu CloudsError
  assert.throws(() => createCloudLayer({ origin: [0, 2, 0] }), (e: unknown) => e instanceof CloudsError && e.code === "no-webgpu");
});
