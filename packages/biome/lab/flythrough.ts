// Endless Multi-Biome Aerial Flythrough Lab (Phase 6).
// Imports `webgpu-biome` strictly through `../src/index.ts`.

import * as THREE from "three/webgpu";
import { initWebGpuRenderer } from "webgpu-stage";
import {
  CLOUD_FORMATIONS,
  type CloudFormationId,
  type EndlessWorld,
  type EndlessWorldTelemetry,
  PROVINCE_IDS,
  PROVINCES,
  type ProvinceId,
  SKY_PRESETS,
  type SkyPresetId,
  createBiomePostPipeline,
  createEndlessWorld,
} from "../src/index.ts";

function showFatal(msg: string): never {
  const el = document.getElementById("fail");
  const txt = document.getElementById("fail-text");
  if (el && txt) {
    txt.textContent = msg;
    el.classList.add("on");
  }
  throw new Error(msg);
}

async function bootFlythrough() {
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  if (!("gpu" in navigator)) {
    showFatal("WebGPU is required for the Endless World Flythrough.");
  }

  const boot = await initWebGpuRenderer(canvas, {
    antialias: true,
    alpha: false,
    timestamps: true,
  });
  if (!boot) showFatal("Failed to initialize WebGPU renderer.");

  const { renderer, device } = boot;
  const query = new URLSearchParams(location.search);
  const maxDpr = Number(query.get("dpr")) || 1.0;
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, maxDpr));

  const gpuErrors: string[] = [];
  const win = window as unknown as Record<string, unknown>;
  win.__gpuErrors = gpuErrors;
  device.addEventListener("uncapturederror", (ev) => {
    const msg = (ev as GPUUncapturedErrorEvent).error?.message ?? "Unknown WebGPU error";
    if (gpuErrors.length < 16) gpuErrors.push(msg);
    console.error("[flythrough WebGPU error]", msg);
  });

  let activeSeed = Number(query.get("seed")) || 202612;
  const startProvParam = query.get("province") as ProvinceId | null;
  const startProv: ProvinceId =
    startProvParam && PROVINCE_IDS.includes(startProvParam) ? startProvParam : "temperateBroadleafValley";

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, innerWidth / Math.max(1, innerHeight), 0.35, 11000);
  const defaultCloudSteps = Number(query.get("cloudSteps")) || 52;

  let world: EndlessWorld = createEndlessWorld({
    seed: activeSeed,
    startProvince: startProv,
    startAglM: 36,
    scans: query.get("scans") !== "0",
    cloudSteps: defaultCloudSteps,
  });
  scene.add(world.object);

  const post = createBiomePostPipeline(renderer, scene, camera, {
    enabled: query.get("post") !== "0",
    ao: true,
    aoStrength: 0.50,
    contactShadows: true,
    godRays: 0.58,
    bloom: 0.14,
    autoExposure: true,
    toneMapping: "agx",
  });
  window.addEventListener("pagehide", () => {
    post.dispose();
    world.dispose();
  });

  const renderWithPost = (dtS: number) => {
    const pp = world.getPostParams();
    post.update({
      sun: pp.sun,
      sunTint: pp.sunTint,
      sunElevDeg: pp.sunElevDeg,
      shelterAtCam: pp.shelterAtCam,
      snow: pp.snow,
      dt: dtS,
      shadows: pp.shadows,
      reversedDepth: Boolean((renderer as unknown as { reversedDepthBuffer?: boolean }).reversedDepthBuffer),
      haze: pp.haze,
    });
    post.render();
  };

  const rebuildWorld = (seed: number, provinceId?: ProvinceId) => {
    post.setShadows(null);
    scene.remove(world.object);
    world.dispose();
    activeSeed = seed;
    world = createEndlessWorld({
      seed: activeSeed,
      startProvince: provinceId ?? startProv,
      startAglM: 36,
      scans: query.get("scans") !== "0",
      cloudSteps: defaultCloudSteps,
    });
    scene.add(world.object);
  };

  // Handle ?cycle=N automated leak check
  const cycleParam = Number(query.get("cycle"));
  const runCycleCheck = async (cycles = 2) => {
    await world.scansReady;
    // Warm up several frames so lazily-built pipeline/post RenderTargets are counted in baseline
    for (let w = 0; w < 3; w++) {
      world.update(renderer, camera, 1 / 60);
      renderWithPost(1 / 60);
    }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const startMem = {
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
    };
    for (let i = 0; i < cycles; i++) {
      world.jumpToProvince(PROVINCE_IDS[i % PROVINCE_IDS.length], i % 2 === 0 ? 18 : 185);
      world.update(renderer, camera, 1 / 60);
      renderWithPost(1 / 60);
      rebuildWorld(activeSeed + i + 1, PROVINCE_IDS[(i + 1) % PROVINCE_IDS.length]);
      await world.scansReady;
    }
    world.update(renderer, camera, 1 / 60);
    renderWithPost(1 / 60);
    // Dispose temporary world and create one clean final world to measure exact delta
    const beforeDisposeCounts = world.getGpuResourceCounts();
    scene.remove(world.object);
    world.dispose();
    const afterDisposeCounts = world.getGpuResourceCounts();
    world = createEndlessWorld({
      seed: activeSeed,
      startProvince: startProv,
      startAglM: 36,
      scans: query.get("scans") !== "0",
      cloudSteps: defaultCloudSteps,
    });
    scene.add(world.object);
    await world.scansReady;
    world.update(renderer, camera, 1 / 60);
    renderWithPost(1 / 60);
    return {
      startMem,
      endMem: {
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
      },
      beforeDisposeCounts,
      afterDisposeCounts,
    };
  };

  // Wire HUD & controls
  const selProv = document.getElementById("sel-province") as HTMLSelectElement;
  const selSky = document.getElementById("sel-sky") as HTMLSelectElement;
  const selClouds = document.getElementById("sel-clouds") as HTMLSelectElement;
  const rngSpeed = document.getElementById("rng-speed") as HTMLInputElement;
  const rngAlt = document.getElementById("rng-alt") as HTMLInputElement;
  const btnAutoWeather = document.getElementById("btn-auto-weather") as HTMLButtonElement;
  const btnAutopilot = document.getElementById("btn-autopilot") as HTMLButtonElement;
  const btnPause = document.getElementById("btn-pause") as HTMLButtonElement;
  const btnSeed = document.getElementById("btn-seed") as HTMLButtonElement;
  const btnHud = document.getElementById("btn-hud") as HTMLButtonElement;

  for (const id of PROVINCE_IDS) {
    const opt = document.createElement("option");
    opt.value = id;
    opt.textContent = PROVINCES[id].label;
    selProv.appendChild(opt);
  }
  selProv.value = startProv;

  for (const id of Object.keys(SKY_PRESETS) as SkyPresetId[]) {
    const opt = document.createElement("option");
    opt.value = id;
    opt.textContent = SKY_PRESETS[id].label;
    selSky.appendChild(opt);
  }
  for (const id of Object.keys(CLOUD_FORMATIONS) as CloudFormationId[]) {
    const opt = document.createElement("option");
    opt.value = id;
    opt.textContent = CLOUD_FORMATIONS[id].label;
    selClouds.appendChild(opt);
  }

  let autoWeather = true;
  let paused = false;
  let hudVisible = query.get("hud") !== "0";
  const applyHudVis = () => {
    document.body.classList.toggle("hud-hidden", !hudVisible);
  };
  applyHudVis();

  selProv.addEventListener("change", () => {
    world.jumpToProvince(selProv.value as ProvinceId);
  });
  selSky.addEventListener("change", () => {
    autoWeather = false;
    btnAutoWeather.setAttribute("aria-pressed", "false");
    world.setAutoWeather(false);
    world.setSkyPreset(selSky.value as SkyPresetId);
  });
  selClouds.addEventListener("change", () => {
    autoWeather = false;
    btnAutoWeather.setAttribute("aria-pressed", "false");
    world.setAutoWeather(false);
    world.setFormation(selClouds.value as CloudFormationId);
  });
  rngSpeed.addEventListener("input", () => world.setSpeed(Number(rngSpeed.value)));
  rngAlt.addEventListener("input", () => world.setAltitudeBias(Number(rngAlt.value)));
  btnAutoWeather.addEventListener("click", () => {
    autoWeather = !autoWeather;
    btnAutoWeather.setAttribute("aria-pressed", String(autoWeather));
    world.setAutoWeather(autoWeather);
  });
  btnAutopilot.addEventListener("click", () => {
    const next = !world.flight.autopilotEnabled;
    world.setAutopilot(next);
    btnAutopilot.setAttribute("aria-pressed", String(next));
  });
  btnPause.addEventListener("click", () => {
    paused = !paused;
    world.setPaused(paused);
    btnPause.setAttribute("aria-pressed", String(paused));
  });
  btnSeed.addEventListener("click", () => {
    rebuildWorld((activeSeed + 7919) % 1000000, selProv.value as ProvinceId);
  });
  btnHud.addEventListener("click", () => {
    hudVisible = !hudVisible;
    applyHudVis();
  });

  // Keyboard & drag manual control
  const keysDown = new Set<string>();
  let dragLook = false;
  let dragAccumX = 0;
  let dragAccumY = 0;

  window.addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    keysDown.add(k);
    if (k === "h") {
      hudVisible = !hudVisible;
      applyHudVis();
    } else if (k === "p") {
      paused = !paused;
      world.setPaused(paused);
      btnPause.setAttribute("aria-pressed", String(paused));
    } else if (k === "c") {
      const next = !world.flight.autopilotEnabled;
      world.setAutopilot(next);
      btnAutopilot.setAttribute("aria-pressed", String(next));
    }
  });
  window.addEventListener("keyup", (e) => keysDown.delete(e.key.toLowerCase()));
  canvas.addEventListener("pointerdown", () => {
    dragLook = true;
  });
  window.addEventListener("pointerup", () => {
    dragLook = false;
    dragAccumX = 0;
    dragAccumY = 0;
  });
  window.addEventListener("pointermove", (e) => {
    if (!dragLook) return;
    dragAccumX += e.movementX;
    dragAccumY += e.movementY;
  });

  window.addEventListener("resize", () => {
    camera.aspect = innerWidth / Math.max(1, innerHeight);
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, maxDpr));
    renderer.setSize(innerWidth, innerHeight, false);
  });
  renderer.setSize(innerWidth, innerHeight, false);

  const hudProvince = document.getElementById("hud-province")!;
  const hudAgl = document.getElementById("hud-agl")!;
  const hudSpeed = document.getElementById("hud-speed")!;
  const hudFps = document.getElementById("hud-fps")!;
  const hudPos = document.getElementById("hud-pos")!;
  const hudDist = document.getElementById("hud-dist")!;
  const hudMode = document.getElementById("hud-mode")!;

  const rafWindowMs = new Float64Array(90);
  let rafWinCount = 0;
  let rafWinIdx = 0;
  let lastHudFpsUpdateMs = 0;
  const statsRafDeltas: number[] = [];
  const statsEvenDeltas: number[] = [];
  const statsOddDeltas: number[] = [];
  const statsEncodeMs: number[] = [];
  let statsFrameIdx = 0;
  let prevRafMs = 0;
  let lastTel: EndlessWorldTelemetry = world.getTelemetry();

  const percentileOf = (arr: number[], p: number): number => {
    if (arr.length === 0) return 0;
    const sorted = [...arr].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
  };

  const resetFrameStats = () => {
    statsRafDeltas.length = 0;
    statsEvenDeltas.length = 0;
    statsOddDeltas.length = 0;
    statsEncodeMs.length = 0;
    statsFrameIdx = 0;
    prevRafMs = 0;
  };

  const getFrameStats = () => {
    const n = statsRafDeltas.length;
    const meanMs = n > 0 ? statsRafDeltas.reduce((a, b) => a + b, 0) / n : 0;
    const encodeMeanMs = statsEncodeMs.length > 0 ? statsEncodeMs.reduce((a, b) => a + b, 0) / statsEncodeMs.length : 0;
    const evenMeanMs = statsEvenDeltas.length > 0 ? statsEvenDeltas.reduce((a, b) => a + b, 0) / statsEvenDeltas.length : 0;
    const oddMeanMs = statsOddDeltas.length > 0 ? statsOddDeltas.reduce((a, b) => a + b, 0) / statsOddDeltas.length : 0;
    const sorted = [...statsRafDeltas].sort((a, b) => a - b);
    const p50Ms = sorted.length > 0 ? sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * 0.5))] : 0;
    const p95Ms = sorted.length > 0 ? sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * 0.95))] : 0;
    const maxMs = sorted.length > 0 ? sorted[sorted.length - 1] : 0;
    let framesOver22Ms = 0;
    let framesOver36Ms = 0;
    for (let i = 0; i < n; i++) {
      if (statsRafDeltas[i] > 22) framesOver22Ms++;
      if (statsRafDeltas[i] > 36) framesOver36Ms++;
    }
    return {
      realRafFps: meanMs > 0 ? Number((1000 / meanMs).toFixed(1)) : 0,
      realMeanMs: Number(meanMs.toFixed(2)),
      realP50Ms: Number(p50Ms.toFixed(2)),
      realP95Ms: Number(p95Ms.toFixed(2)),
      realMaxMs: Number(maxMs.toFixed(2)),
      evenMeanMs: Number(evenMeanMs.toFixed(2)),
      oddMeanMs: Number(oddMeanMs.toFixed(2)),
      framesOver22Ms,
      framesOver36Ms,
      sampleCount: n,
      encodeMeanMs: Number(encodeMeanMs.toFixed(2)),
    };
  };

  const applyManualFromInputs = (dtS: number) => {
    const safeDt = Math.max(0.008, dtS);
    const mouseYaw = Math.max(-1.8, Math.min(1.8, (-dragAccumX * 0.0024) / safeDt));
    const mousePitch = Math.max(-1.8, Math.min(1.8, (-dragAccumY * 0.0018) / safeDt));
    dragAccumX = 0;
    dragAccumY = 0;
    let yawRate = mouseYaw;
    let pitchRate = mousePitch;
    let forwardDelta = 0;
    let verticalDelta = 0;
    if (keysDown.has("a") || keysDown.has("arrowleft")) yawRate += 0.9;
    if (keysDown.has("d") || keysDown.has("arrowright")) yawRate -= 0.9;
    if (keysDown.has("w") || keysDown.has("arrowup")) forwardDelta += 0.8;
    if (keysDown.has("s") || keysDown.has("arrowdown")) forwardDelta -= 0.6;
    if (keysDown.has(" ")) verticalDelta += 26;
    if (keysDown.has("shift")) verticalDelta -= 26;
    world.setManualInput({ yawRate, pitchRate, forwardDelta, verticalDelta, active: dragLook });
  };

  const stepOneFrame = (dtS = 1 / 60, recordRafMs?: number): EndlessWorldTelemetry => {
    const t0 = performance.now();
    applyManualFromInputs(dtS);
    lastTel = world.update(renderer, camera, dtS);
    renderWithPost(dtS);
    const encodeMs = performance.now() - t0;

    if (recordRafMs !== undefined && recordRafMs > 0 && recordRafMs < 500) {
      rafWindowMs[rafWinIdx] = recordRafMs;
      rafWinIdx = (rafWinIdx + 1) % rafWindowMs.length;
      if (rafWinCount < rafWindowMs.length) rafWinCount++;
      statsRafDeltas.push(recordRafMs);
      statsEncodeMs.push(encodeMs);
      if ((statsFrameIdx & 1) === 0) statsEvenDeltas.push(recordRafMs);
      else statsOddDeltas.push(recordRafMs);
      statsFrameIdx++;
    }

    const nowUi = performance.now();
    if (nowUi - lastHudFpsUpdateMs >= 250 && rafWinCount > 0) {
      lastHudFpsUpdateMs = nowUi;
      const winSlice: number[] = [];
      let sum = 0;
      for (let i = 0; i < rafWinCount; i++) {
        sum += rafWindowMs[i];
        winSlice.push(rafWindowMs[i]);
      }
      const meanRaf = sum / rafWinCount;
      const p95Raf = percentileOf(winSlice, 0.95);
      hudFps.textContent = `${Math.round(1000 / Math.max(1, meanRaf))} fps (${meanRaf.toFixed(1)} ms | p95 ${p95Raf.toFixed(1)} ms)`;
    }

    hudProvince.textContent = lastTel.provinceLabel;
    hudAgl.textContent = lastTel.aglM.toFixed(1);
    hudSpeed.textContent = lastTel.speedMps.toFixed(1);
    hudPos.textContent = `${(lastTel.worldX / 1000).toFixed(2)}, ${(lastTel.worldZ / 1000).toFixed(2)}`;
    hudDist.textContent = (lastTel.distanceFlownM / 1000).toFixed(2);
    hudMode.textContent = lastTel.autopilotWeight > 0.5 ? "Autopilot" : "Manual";
    if (selSky.value !== lastTel.skyPreset) selSky.value = lastTel.skyPreset;
    if (selClouds.value !== lastTel.cloudFormation) selClouds.value = lastTel.cloudFormation;
    return lastTel;
  };

  // Expose automation API for Playwright/CDP soak tests & multi-province captures
  const labApi = {
    ready: false,
    getTelemetry: () => lastTel,
    getGpuCounts: () => ({
      world: world.getGpuResourceCounts(),
      three: {
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
      },
      gpuErrors: gpuErrors.slice(),
    }),
    getFrameStats,
    resetFrameStats,
    awaitPrewarm: async () => {
      await world.prewarmCurrentLocation(renderer, camera);
      for (let i = 0; i < 8; i++) {
        stepOneFrame(1 / 60);
        await new Promise((r) => requestAnimationFrame(r));
      }
      prevRafMs = 0;
    },
    jumpToProvince: (id: ProvinceId, aglM?: number) => {
      const a = world.jumpToProvince(id, aglM);
      selProv.value = id;
      for (let i = 0; i < 4; i++) stepOneFrame(1 / 60);
      return a;
    },
    setCameraPose: (wx: number, wz: number, aglM: number, headingRad?: number, pitchRad?: number) => {
      world.setCameraPose(wx, wz, aglM, headingRad, pitchRad);
      for (let i = 0; i < 4; i++) stepOneFrame(1 / 60);
    },
    setHudVisible: (v: boolean) => {
      hudVisible = v;
      applyHudVis();
    },
    setSkyPreset: (id: SkyPresetId) => world.setSkyPreset(id),
    setFormation: (id: CloudFormationId) => world.setFormation(id),
    setPaused: (p: boolean) => {
      paused = p;
      world.setPaused(p);
    },
    setAutoWeather: (a: boolean) => {
      autoWeather = a;
      world.setAutoWeather(a);
    },
    stepFrames: (n: number, dtS = 1 / 30) => {
      for (let i = 0; i < n; i++) stepOneFrame(dtS);
      return lastTel;
    },
    runCycleCheck,
  };
  win.__flythroughLab = labApi;

  await world.prewarmCurrentLocation(renderer, camera);
  if (Number.isFinite(cycleParam) && cycleParam > 0) {
    win.__cycleResult = await runCycleCheck(cycleParam);
    await world.prewarmCurrentLocation(renderer, camera);
  }

  for (let i = 0; i < 8; i++) {
    stepOneFrame(1 / 60);
    await new Promise((r) => requestAnimationFrame(r));
  }
  prevRafMs = 0;
  const loop = (nowMs: number) => {
    const rawRafMs = prevRafMs > 0 ? nowMs - prevRafMs : 0;
    prevRafMs = nowMs;
    const dtS = rawRafMs > 0 ? Math.min(0.05, Math.max(0.001, rawRafMs * 0.001)) : 1 / 60;
    stepOneFrame(dtS, rawRafMs > 0 ? rawRafMs : undefined);
    requestAnimationFrame(loop);
  };
  resetFrameStats();
  labApi.ready = true;
  requestAnimationFrame(loop);
}

bootFlythrough().catch((err) => {
  console.error("[flythrough fatal]", err);
});
