import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as THREE from "three/webgpu";
import {
  EARLY_LIGHT,
  LOOK_GRADES,
  PARK_DEFAULT_LOOK,
  PLEIN_AIR,
  REVERSED_DEPTH,
  SceneAdopter,
  TreeShade,
  VisibilityGuard,
  bakeGroundHeightsAndCanopy,
  buildWebGpuDeviceDescriptor,
  colour,
  createTslAtmosphere,
  createWebGpuPipeline,
  gpuSettled,
  graded,
  installPaperGrain,
  makeClassicLook,
  makeCloudTexture,
  makeDummyRgbaTex,
  makePipelinesAsync,
  makeRidgeTexture,
  noiseTexture,
  pipelinesOf,
  relightCloudTexture,
  resolveLook,
  resolveVenueLooks,
  seeded,
  smoothMask,
  snapOrthoShadowCamera,
  textureKind,
  tileNoise,
} from "../src/index.ts";

describe("webgpu-stage look & procedural textures", () => {
  it("resolves looks, grades greens without shifting sand, and exposes LOOK_GRADES", () => {
    const looks = resolveVenueLooks(PARK_DEFAULT_LOOK);
    assert.equal(looks.length, 3);
    assert.equal(looks[0].id, "light");
    assert.equal(looks[1].id, "pleinair");
    assert.equal(looks[2].id, "classic");
    assert.ok(LOOK_GRADES.light && LOOK_GRADES.pleinair);

    const unchanged = graded("#7fb363", { warmth: 0, saturation: 1, lift: 0 });
    assert.equal(unchanged, "#7fb363");
    const warmed = graded("#567f47", PLEIN_AIR.grade);
    assert.notEqual(warmed, "#567f47");
    assert.equal(colour("#ff0000").r, 1);

    const classic = makeClassicLook(PARK_DEFAULT_LOOK);
    assert.equal(classic.styled, false);
    const plein = resolveLook(PARK_DEFAULT_LOOK, PLEIN_AIR);
    assert.equal(plein.trees.dabKind, "brush");
    const light = resolveLook(PARK_DEFAULT_LOOK, EARLY_LIGHT);
    assert.equal(light.trees.dabKind, "leaves");
  });

  it("produces deterministic tileNoise, cached noiseTexture, and cloud textures with relighting", () => {
    const r0 = seeded(42);
    const r1 = seeded(42);
    assert.equal(r0(), r1());
    assert.equal(r0(), r1());

    const a = tileNoise(16, 4, 11);
    const b = tileNoise(16, 4, 11);
    assert.deepEqual(a, b);
    assert.equal(noiseTexture(), noiseTexture());

    const cloud = makeCloudTexture(0.5, 0.5, 64);
    assert.equal(cloud.image.width, 64);
    const gBefore = (cloud.image.data as Uint8Array).slice();
    relightCloudTexture(cloud, -0.8, 0.3);
    const gAfter = cloud.image.data as Uint8Array;
    let diffs = 0;
    for (let i = 1; i < gAfter.length; i += 4) {
      if (gAfter[i] !== gBefore[i]) diffs++;
    }
    assert.ok(diffs > 100, "relightCloudTexture should update green channel for new sun bearing");
    cloud.dispose();
  });

  it("builds procedural and measured ridge textures from look.sky.ridge", () => {
    const proceduralLook = resolveLook(PARK_DEFAULT_LOOK, EARLY_LIGHT);
    const procTex = makeRidgeTexture(proceduralLook);
    assert.equal(procTex.image.width, 1024);
    assert.equal(procTex.image.height, 1);

    const flatMeasured = resolveLook(
      {
        ...PARK_DEFAULT_LOOK,
        horizon: 0.1,
        ridge: {
          far: Array.from({ length: 16 }, () => 0.15),
          near: Array.from({ length: 16 }, () => 0.05),
        },
      },
      EARLY_LIGHT,
    );
    const measTex = makeRidgeTexture(flatMeasured);
    const data = measTex.image.data as Uint8Array;
    assert.equal(data[0], 255, "far slope 0.15 / horizon 0.1 / 1.5 -> 255");
    assert.equal(data[1], Math.round((0.5 / 1.5) * 255), "near slope 0.05 / horizon 0.1 / 1.5");
    procTex.dispose();
    measTex.dispose();
  });

  it("bakes ground concavity & canopy and handles installPaperGrain safely in Node", () => {
    const heights = new Float32Array(17 * 17).fill(1);
    heights[8 * 17 + 8] = 0.2;
    const tex = bakeGroundHeightsAndCanopy(heights, 17, 17, 1, [{ x: 8, z: 8, crownRadius: 4 }], 0, 0);
    const data = tex.image.data as Uint8Array;
    assert.ok(data[(8 * 17 + 8) * 4 + 1] > 200);
    tex.dispose();

    const cleanup = installPaperGrain(0.5);
    cleanup(); // no-op in headless Node without document
  });
});

describe("webgpu-stage shadow camera, visibility guard, tsl, and async pipelines", () => {
  it("snaps orthographic shadow camera to texel grid and preserves reversedDepth", () => {
    const cam = new THREE.OrthographicCamera(-24, 24, 24, -24, 2, 172);
    const sun = new THREE.Vector3(0.45, 0.52, 0.72).normalize();
    const vp = new THREE.Matrix4();
    const snapped = new THREE.Vector3();
    snapOrthoShadowCamera({
      camera: cam,
      sunDir: sun,
      focus: new THREE.Vector3(10.123, 2.5, -4.789),
      halfExtent: 24,
      resolution: 1024,
      distance: 85,
      reversedDepth: true,
      outViewProj: vp,
      outSnappedFocus: snapped,
    });
    assert.equal((cam as unknown as { _reversedDepth?: boolean })._reversedDepth, true);
    assert.equal(cam.coordinateSystem, THREE.WebGPUCoordinateSystem);
    assert.ok(vp.elements.every((n) => Number.isFinite(n)));
    assert.ok(snapped.distanceTo(new THREE.Vector3(10.123, 2.5, -4.789)) < 0.1);
  });

  it("hides only currently visible objects and restores them unconditionally", () => {
    const a = new THREE.Object3D();
    const b = new THREE.Object3D();
    b.visible = false;
    const guard = new VisibilityGuard();
    guard.hideAll([a, b, null, undefined]);
    assert.equal(a.visible, false);
    assert.equal(b.visible, false);
    guard.restore();
    assert.equal(a.visible, true);
    assert.equal(b.visible, false);
  });

  it("identifies textureKind and makeDummyRgbaTex", () => {
    assert.equal(textureKind(null), "none");
    const dummy = makeDummyRgbaTex();
    assert.ok(textureKind(dummy).startsWith("2d:"));
    dummy.dispose();
  });

  it("tracks async render/compute pipelines cleanly on a mock WebGPURenderer", async () => {
    let resolveCompile!: () => void;
    const compilePromise = new Promise<void>((r) => {
      resolveCompile = r;
    });
    let ready = false;
    const pipelineObj = {};
    const backendData = new WeakMap<object, { pipeline?: unknown }>();
    backendData.set(pipelineObj, {});
    let computeDispatched = 0;

    const fakeRenderer = {
      _pipelines: {
        getForRender: (_ro: unknown, promises?: Promise<void>[] | null) => {
          if (promises) promises.push(compilePromise);
          return pipelineObj;
        },
        getForCompute: (_node: unknown, _b: unknown, promises?: Promise<void>[] | null) => {
          if (promises) promises.push(compilePromise);
          return pipelineObj;
        },
        isReady: () => ready,
      },
      backend: {
        get: (o: object) => backendData.get(o) ?? {},
        compute: () => {
          computeDispatched++;
        },
      },
      compute: () => {
        computeDispatched++;
      },
    } as unknown as THREE.WebGPURenderer;

    assert.equal(pipelinesOf(fakeRenderer), null);
    const hooks = makePipelinesAsync(fakeRenderer);
    assert.ok(hooks);
    if (!hooks) throw new Error("expected hooks");
    assert.equal(pipelinesOf(fakeRenderer), hooks);

    const watchObj = { id: "quad" };
    const r = fakeRenderer as unknown as {
      _pipelines: {
        getForRender(ro: unknown): unknown;
        isReady(ro: unknown): boolean;
      };
    };
    const skipped = hooks.async(() => {
      r._pipelines.getForRender({ object: watchObj });
      assert.equal(r._pipelines.isReady({ object: watchObj }), false);
    }, watchObj);
    assert.equal(skipped, 1);
    assert.equal(hooks.pending(), 1);
    assert.equal(await hooks.settled(10), false);

    ready = true;
    backendData.set(pipelineObj, { pipeline: {} });
    resolveCompile();
    assert.equal(await hooks.settled(200), true);
    assert.equal(hooks.pending(), 0);
    assert.equal(computeDispatched, 0);
  });

  it("sets reversedDepth on sunShadowCam before first render and disposes atmosphere and pipeline cleanly", () => {
    const atmo = createTslAtmosphere({ look: resolveLook(PARK_DEFAULT_LOOK, EARLY_LIGHT) });
    assert.equal(atmo.sunShadowRT.textures.length, 0);
    atmo.updateSunShadowCamera(0, 0, 0);
    const cam = atmo.sunShadowCam;
    assert.equal((cam as unknown as { _reversedDepth?: boolean })._reversedDepth, REVERSED_DEPTH);
    const nearPt = new THREE.Vector4(
      cam.position.x - atmo.uSun.value.x * 10,
      cam.position.y - atmo.uSun.value.y * 10,
      cam.position.z - atmo.uSun.value.z * 10,
      1,
    ).applyMatrix4(atmo.uSunViewProj.value);
    const farPt = new THREE.Vector4(
      cam.position.x - atmo.uSun.value.x * 150,
      cam.position.y - atmo.uSun.value.y * 150,
      cam.position.z - atmo.uSun.value.z * 150,
      1,
    ).applyMatrix4(atmo.uSunViewProj.value);
    if (REVERSED_DEPTH) {
      assert.ok(nearPt.z > farPt.z, `expected reversed depth nearZ (${nearPt.z}) > farZ (${farPt.z})`);
    } else {
      assert.ok(nearPt.z < farPt.z, `expected forward depth nearZ (${nearPt.z}) < farZ (${farPt.z})`);
    }

    const fakeRenderer = {} as unknown as THREE.WebGPURenderer;
    const pipe = createWebGpuPipeline(fakeRenderer, new THREE.Scene(), new THREE.PerspectiveCamera(), atmo);
    pipe.dispose();
    atmo.dispose();
  });

  it("resolves gpuSettled immediately without device queue, respects timeout, and resolves true when settled", async () => {
    const noDeviceRenderer = {} as unknown as THREE.WebGPURenderer;
    assert.equal(await gpuSettled(noDeviceRenderer, 50), true);

    const hangingRenderer = {
      backend: {
        device: {
          queue: {
            onSubmittedWorkDone: () => new Promise<void>(() => {}),
          },
        },
      },
    } as unknown as THREE.WebGPURenderer;
    assert.equal(await gpuSettled(hangingRenderer, 20), false);

    const settledRenderer = {
      backend: {
        device: {
          queue: {
            onSubmittedWorkDone: () => Promise.resolve(),
          },
        },
      },
    } as unknown as THREE.WebGPURenderer;
    assert.equal(await gpuSettled(settledRenderer, 50), true);
  });

  it("smoothMask blurs RGBA masks, TreeShade updates region uniforms, and external sky textures are preserved", () => {
    const mask = new Uint8Array(4 * 4 * 4);
    mask[(1 * 4 + 1) * 4] = 255;
    mask[(1 * 4 + 1) * 4 + 3] = 255;
    const smoothed = smoothMask(mask, 4, 4);
    assert.equal(smoothed.length, mask.length);
    assert.ok(smoothed[(1 * 4 + 1) * 4] < 255 && smoothed[(1 * 4 + 2) * 4] > 0);

    const shade = new TreeShade();
    assert.equal(shade.ready, false);
    const dummy = makeDummyRgbaTex();
    shade.setHole(dummy, { x0: 10, z0: 20, width: 100, depth: 50 });
    assert.equal(shade.ready, true);
    assert.equal(shade.map.value, dummy);
    assert.deepEqual(shade.region.value.toArray(), [10, 20, 0.01, 0.02]);
    shade.dispose();
    dummy.dispose();

    const cloud = makeCloudTexture(0.5, 0.5, 32);
    const ridge = makeRidgeTexture(resolveLook(PARK_DEFAULT_LOOK, EARLY_LIGHT));
    const extAtmo = createTslAtmosphere({
      look: resolveLook(PARK_DEFAULT_LOOK, EARLY_LIGHT),
      cloudTex: cloud,
      ridgeTex: ridge,
      camNear: 0.25,
      camFar: 4500,
    });
    assert.equal(extAtmo.uCloudTex, cloud);
    assert.equal(extAtmo.uRidgeTex, ridge);
    assert.equal(extAtmo.uCamNear.value, 0.25);
    assert.equal(extAtmo.uCamFar.value, 4500);
    let disposedCloud = false;
    let disposedRidge = false;
    cloud.dispose = () => {
      disposedCloud = true;
    };
    ridge.dispose = () => {
      disposedRidge = true;
    };
    extAtmo.dispose();
    assert.equal(disposedCloud, false);
    assert.equal(disposedRidge, false);
    THREE.DataTexture.prototype.dispose.call(cloud);
    THREE.DataTexture.prototype.dispose.call(ridge);
  });

  it("SceneAdopter upgrades Points objects with Sprite twins and UV attributes", () => {
    const root = new THREE.Group();
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 1, 2, 3, 4, 5]), 3));
    const mat = new THREE.PointsMaterial({ size: 6, color: 0xffaa00 });
    const pts = new THREE.Points(geom, mat);
    root.add(pts);

    new SceneAdopter(root);
    assert.ok(geom.getAttribute("uv"), "ensurePointUvs adds missing uv attribute");
    assert.equal(mat.visible, false);
    assert.equal(pts.children.length, 1);
    assert.ok((pts.children[0] as THREE.Sprite).isSprite);
    geom.dispose();
    mat.dispose();
  });

  it("buildWebGpuDeviceDescriptor selects supported features and clamps high-memory limits", () => {
    const m3Adapter = {
      features: new Set([
        "core-features-and-limits",
        "atomic-vec2u-min-max",
        "subgroups",
        "indirect-first-instance",
        "shader-f16",
        "timestamp-query",
        "texture-compression-bc",
        "texture-compression-astc",
        "chromium-experimental-unknown",
      ]),
      limits: {
        maxSampledTexturesPerShaderStage: 48,
        maxSamplersPerShaderStage: 16,
        maxStorageBuffersPerShaderStage: 16,
        maxStorageBufferBindingSize: 4294967292,
        maxBufferSize: 4294967292,
      },
    } as unknown as GPUAdapter;

    const desc = buildWebGpuDeviceDescriptor(m3Adapter);
    const req = new Set(desc.requiredFeatures as string[]);
    assert.equal(req.has("atomic-vec2u-min-max"), true);
    assert.equal(req.has("subgroups"), true);
    assert.equal(req.has("indirect-first-instance"), true);
    assert.equal(req.has("shader-f16"), true);
    assert.equal(req.has("timestamp-query"), true);
    assert.equal(req.has("texture-compression-bc"), true);
    assert.equal(req.has("texture-compression-astc"), true);
    assert.equal(req.has("core-features-and-limits"), true);
    assert.equal(req.has("chromium-experimental-unknown"), false);
    assert.equal(req.has("texture-compression-etc2"), false);

    assert.equal(desc.requiredLimits?.maxSampledTexturesPerShaderStage, 48);
    assert.equal(desc.requiredLimits?.maxSamplersPerShaderStage, 16);
    assert.equal(desc.requiredLimits?.maxStorageBuffersPerShaderStage, 10);
    assert.equal(desc.requiredLimits?.maxStorageBufferBindingSize, 1024 * 1024 * 1024);
    assert.equal(desc.requiredLimits?.maxBufferSize, 2 * 1024 * 1024 * 1024);

    // Lower-tier adapter (e.g., Apple7/M1 without atomic-vec2u-min-max and smaller buffer cap)
    const m1Adapter = {
      features: new Set(["core-features-and-limits", "shader-f16", "texture-compression-etc2"]),
      limits: {
        maxSampledTexturesPerShaderStage: 16,
        maxSamplersPerShaderStage: 16,
        maxStorageBuffersPerShaderStage: 8,
        maxStorageBufferBindingSize: 256 * 1024 * 1024,
        maxBufferSize: 256 * 1024 * 1024,
      },
    } as unknown as GPUAdapter;
    const m1Desc = buildWebGpuDeviceDescriptor(m1Adapter);
    const m1Req = new Set(m1Desc.requiredFeatures as string[]);
    assert.equal(m1Req.has("atomic-vec2u-min-max"), false);
    assert.equal(m1Req.has("subgroups"), false);
    assert.equal(m1Req.has("texture-compression-etc2"), true);
    assert.equal(m1Desc.requiredLimits?.maxStorageBufferBindingSize, 256 * 1024 * 1024);
    assert.equal(m1Desc.requiredLimits?.maxBufferSize, 256 * 1024 * 1024);

    // Defensive 4-byte alignment when maxBufferSize caps maxStorageBufferBindingSize
    const oddAdapter = {
      features: new Set(["core-features-and-limits"]),
      limits: {
        maxStorageBufferBindingSize: 512 * 1024 * 1024,
        maxBufferSize: 256 * 1024 * 1024 - 1,
      },
    } as unknown as GPUAdapter;
    const oddDesc = buildWebGpuDeviceDescriptor(oddAdapter);
    assert.equal(oddDesc.requiredLimits?.maxStorageBufferBindingSize, 256 * 1024 * 1024 - 4);
  });
});
