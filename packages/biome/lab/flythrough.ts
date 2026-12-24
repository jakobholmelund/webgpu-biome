// Endless Multi-Biome Aerial Flythrough Lab (Phase 6).
// Imports `webgpu-biome` strictly through `../src/index.ts`.

import * as THREE from "three/webgpu";
import { initWebGpuRenderer } from "webgpu-stage";
import {
  CLOUD_FORMATIONS,
  type CloudFormationId,
  type EndlessWorld,
  type EndlessWorldTelemetry,
  HERO_GORGE_CHAPTERS,
  type HeroGorgeChapterId,
  HERO_GORGE_MOODS,
  type HeroGorgeMoodId,
  type HeroGorgeTelemetry,
  type HeroGorgeWorld,
  PROVINCE_IDS,
  PROVINCES,
  type ProvinceId,
  SKY_PRESETS,
  type SkyPresetId,
  createBiomePostPipeline,
  createEndlessWorld,
  createHeroGorgeWorld,
} from "../src/index.ts";

type ActiveWorld = EndlessWorld | HeroGorgeWorld;
type ActiveTelemetry = EndlessWorldTelemetry | HeroGorgeTelemetry;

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
    antialias: false,
    alpha: false,
    timestamps: true,
  });
  if (!boot) showFatal("Failed to initialize WebGPU renderer.");

  const { renderer, device } = boot;
  const query = new URLSearchParams(location.search);
  const maxDpr = Number(query.get("dpr")) || 0.76;
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, maxDpr));

  const gpuErrors: string[] = [];
  const win = window as unknown as Record<string, unknown>;
  win.__gpuErrors = gpuErrors;
  device.addEventListener("uncapturederror", (ev) => {
    const msg = (ev as GPUUncapturedErrorEvent).error?.message ?? "Unknown WebGPU error";
    if (gpuErrors.length < 16) gpuErrors.push(msg);
    console.error("[flythrough WebGPU error]", msg);
  });

  const isEndlessMode = query.get("mode") === "endless";
  let activeSeed = Number(query.get("seed")) || 202612;
  const startProvParam = query.get("province") as ProvinceId | null;
  const startProv: ProvinceId =
    startProvParam && PROVINCE_IDS.includes(startProvParam) ? startProvParam : "temperateBroadleafValley";
  const startChapterParam = query.get("chapter") as HeroGorgeChapterId | null;
  const startChapter: HeroGorgeChapterId =
    startChapterParam && HERO_GORGE_CHAPTERS.some((c) => c.id === startChapterParam)
      ? startChapterParam
      : HERO_GORGE_CHAPTERS[0].id;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, innerWidth / Math.max(1, innerHeight), 0.35, 11000);
  const defaultCloudSteps = Number(query.get("cloudSteps")) || 16;

  const makeWorld = (seed: number, targetId?: string): ActiveWorld => {
    if (isEndlessMode) {
      return createEndlessWorld({
        seed,
        startProvince: (targetId as ProvinceId) ?? startProv,
        startAglM: 18,
        scans: query.get("scans") !== "0",
        cloudSteps: defaultCloudSteps,
      });
    }
    return createHeroGorgeWorld({
      seed,
      startChapter: (targetId as HeroGorgeChapterId) ?? startChapter,
      scans: query.get("scans") !== "0",
      cloudSteps: defaultCloudSteps,
      enableCbt: query.get("cbt") === "1",
      mood: (query.get("mood") as HeroGorgeMoodId) in HERO_GORGE_MOODS ? (query.get("mood") as HeroGorgeMoodId) : undefined,
    });
  };

  let world: ActiveWorld = makeWorld(activeSeed);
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
    taa: !isEndlessMode && query.get("taa") !== "0",
  });
  window.addEventListener("pagehide", () => {
    post.dispose();
    world.dispose();
  });

  const renderWithPost = (dtS: number) => {
    const pp = world.getPostParams();
    const lowGladeBoost = 0.28 + Math.min(0.24, pp.shelterAtCam * 0.30);
    post.setSettings({ godRays: lowGladeBoost });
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

  const rebuildWorld = (seed: number, targetId?: string) => {
    post.setShadows(null);
    scene.remove(world.object);
    world.dispose();
    activeSeed = seed;
    world = makeWorld(activeSeed, targetId);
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
    const jumpTargets = isEndlessMode ? PROVINCE_IDS : HERO_GORGE_CHAPTERS.map((c) => c.id);
    for (let i = 0; i < cycles; i++) {
      world.jumpToProvince(jumpTargets[i % jumpTargets.length] as ProvinceId, i % 2 === 0 ? 12 : 34);
      world.update(renderer, camera, 1 / 60);
      renderWithPost(1 / 60);
      rebuildWorld(activeSeed + i + 1, jumpTargets[(i + 1) % jumpTargets.length]);
      await world.scansReady;
    }
    world.update(renderer, camera, 1 / 60);
    renderWithPost(1 / 60);
    // Dispose temporary world and create one clean final world to measure exact delta
    const beforeDisposeCounts = world.getGpuResourceCounts();
    scene.remove(world.object);
    world.dispose();
    const afterDisposeCounts = world.getGpuResourceCounts();
    world = makeWorld(activeSeed);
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
  const btnMood = document.getElementById("btn-mood") as HTMLButtonElement | null;
  const lblLocation = document.getElementById("lbl-location");
  const btnAutopilot = document.getElementById("btn-autopilot") as HTMLButtonElement;
  const btnPause = document.getElementById("btn-pause") as HTMLButtonElement;
  const btnSeed = document.getElementById("btn-seed") as HTMLButtonElement;
  const btnHud = document.getElementById("btn-hud") as HTMLButtonElement;

  const syncMoodButton = () => {
    if (!btnMood) return;
    if (isEndlessMode || !("mood" in lastTel)) {
      btnMood.style.display = "none";
      return;
    }
    const spec = HERO_GORGE_MOODS[lastTel.mood as HeroGorgeMoodId];
    btnMood.textContent = `Mood: ${spec ? spec.label.split(" ").pop() : lastTel.mood} (M)`;
  };

  if (isEndlessMode) {
    document.title = "Endless Biome World — Aerial Flythrough";
    if (lblLocation) lblLocation.textContent = "Province";
    for (const id of PROVINCE_IDS) {
      const opt = document.createElement("option");
      opt.value = id;
      opt.textContent = PROVINCES[id].label;
      selProv.appendChild(opt);
    }
    selProv.value = startProv;
  } else {
    for (const ch of HERO_GORGE_CHAPTERS) {
      const opt = document.createElement("option");
      opt.value = ch.id;
      opt.textContent = ch.shortLabel;
      selProv.appendChild(opt);
    }
    selProv.value = startChapter;
  }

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
    void labApi.awaitPrewarm();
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
  btnMood?.addEventListener("click", () => {
    if ("cycleMood" in world) {
      const next = labApi.cycleMood();
      if (next) {
        lastTel = world.getTelemetry();
        syncMoodButton();
      }
    }
  });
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

  // Curated 1-5 low-altitude moving scenic flights
  const SCENIC_FLIGHTS: ReadonlyArray<{ id: string; aglM: number }> = isEndlessMode
    ? [
        { id: "temperateBroadleafValley", aglM: 18 },
        { id: "pacificCathedralGorge", aglM: 22 },
        { id: "montaneLarchAlpine", aglM: 14 },
        { id: "mediterraneanLimestoneKarst", aglM: 12 },
        { id: "redRockSandstoneCanyon", aglM: 12 },
      ]
    : HERO_GORGE_CHAPTERS.map((ch) => ({ id: ch.id, aglM: ch.lowAglM }));

  // Keyboard & angle-space pointer-drag manual control (never snaps back to autopilot)
  const keysDown = new Set<string>();
  let dragLook = false;
  let pendingLookYaw = 0;
  let pendingLookPitch = 0;

  const syncAutopilotButton = () => {
    btnAutopilot.setAttribute("aria-pressed", String(world.flight.autopilotEnabled));
  };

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
      syncAutopilotButton();
    } else if (k === "m" && "cycleMood" in world) {
      labApi.cycleMood();
      lastTel = world.getTelemetry();
      syncMoodButton();
    } else if (k >= "1" && k <= "5") {
      const slot = SCENIC_FLIGHTS[Number(k) - 1];
      if (slot) {
        world.jumpToProvince(slot.id as ProvinceId, slot.aglM);
        world.setAutopilot(true);
        selProv.value = slot.id;
        syncAutopilotButton();
        void labApi.awaitPrewarm();
      }
    }
  });
  window.addEventListener("keyup", (e) => keysDown.delete(e.key.toLowerCase()));
  canvas.addEventListener("pointerdown", () => {
    dragLook = true;
  });
  window.addEventListener("pointerup", () => {
    dragLook = false;
  });
  window.addEventListener("pointermove", (e) => {
    if (!dragLook) return;
    pendingLookYaw += -e.movementX * 0.0026;
    pendingLookPitch += -e.movementY * 0.0020;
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
  let lastTel: ActiveTelemetry = world.getTelemetry();
  syncMoodButton();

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
    // Persistent throttle speed trim (W/S works in both Autopilot and Manual without disengaging Autopilot)
    if (keysDown.has("w")) {
      const nextSpd = Math.min(48, Number(rngSpeed.value) + 16 * dtS);
      rngSpeed.value = String(nextSpd);
      world.setSpeed(nextSpd);
    }
    if (keysDown.has("s")) {
      const nextSpd = Math.max(4, Number(rngSpeed.value) - 16 * dtS);
      rngSpeed.value = String(nextSpd);
      world.setSpeed(nextSpd);
    }

    // Smooth exponential angle-space mouse look (zero /dt velocity spikes)
    if (Math.abs(pendingLookYaw) > 1e-5 || Math.abs(pendingLookPitch) > 1e-5) {
      const alpha = 1 - Math.exp(-dtS * 18);
      const dy = pendingLookYaw * alpha;
      const dp = pendingLookPitch * alpha;
      pendingLookYaw -= dy;
      pendingLookPitch -= dp;
      world.flight.applyLookDelta(dy, dp);
      syncAutopilotButton();
    }

    let yawRate = 0;
    let pitchRate = 0;
    let verticalDelta = 0;
    if (keysDown.has("a") || keysDown.has("arrowleft")) yawRate += 0.95;
    if (keysDown.has("d") || keysDown.has("arrowright")) yawRate -= 0.95;
    if (keysDown.has("r") || keysDown.has("arrowup")) pitchRate += 0.55;
    if (keysDown.has("f") || keysDown.has("arrowdown")) pitchRate -= 0.55;
    if (keysDown.has(" ")) verticalDelta += 22;
    if (keysDown.has("shift")) verticalDelta -= 22;
    world.setManualInput({ yawRate, pitchRate, verticalDelta, active: dragLook });
    if (dragLook || Math.abs(yawRate) > 1e-3 || Math.abs(pitchRate) > 1e-3 || Math.abs(verticalDelta) > 1e-3) {
      syncAutopilotButton();
    }
  };

  const stepOneFrame = (dtS = 1 / 60, recordRafMs?: number): ActiveTelemetry => {
    const t0 = performance.now();
    applyManualFromInputs(dtS);
    try {
      if (isEndlessMode) {
        lastTel = world.update(renderer, camera, dtS);
        post.applyCameraJitter();
      } else {
        lastTel = (world as HeroGorgeWorld).update(renderer, camera, dtS, () => {
          post.applyCameraJitter();
        });
      }
      renderWithPost(dtS);
    } finally {
      post.clearCameraJitter();
    }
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
  let inPrewarm = false;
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
      inPrewarm = true;
      const wasPaused = paused;
      paused = true;
      world.setPaused(true);
      try {
        await world.prewarmCurrentLocation(renderer, camera);
        for (let i = 0; i < 32; i++) {
          stepOneFrame(1 / 60);
          await new Promise((r) => requestAnimationFrame(r));
        }
      } finally {
        paused = wasPaused;
        world.setPaused(wasPaused);
        prevRafMs = 0;
        inPrewarm = false;
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    },
    jumpToProvince: (id: string, aglM?: number) => {
      const a = world.jumpToProvince(id as ProvinceId, aglM);
      selProv.value = id;
      post.resetTaaHistory();
      for (let i = 0; i < 4; i++) stepOneFrame(1 / 60);
      return a;
    },
    cycleMood: () => {
      const next = "cycleMood" in world ? world.cycleMood() : null;
      post.resetTaaHistory();
      if (next) syncMoodButton();
      return next;
    },
    setMood: (moodId: HeroGorgeMoodId) => {
      if ("setMood" in world) {
        world.setMood(moodId);
        post.resetTaaHistory();
        for (let i = 0; i < 4; i++) stepOneFrame(1 / 60);
        syncMoodButton();
      }
    },
    setCameraPose: (wx: number, wz: number, aglM: number, headingRad?: number, pitchRad?: number) => {
      world.setCameraPose(wx, wz, aglM, headingRad, pitchRad);
      post.resetTaaHistory();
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
    setSpeed: (mps: number) => {
      rngSpeed.value = String(mps);
      world.setSpeed(mps);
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

  for (let i = 0; i < 28; i++) {
    stepOneFrame(1 / 60);
    await new Promise((r) => requestAnimationFrame(r));
  }
  prevRafMs = 0;
  const loop = (nowMs: number) => {
    if (inPrewarm) {
      prevRafMs = 0;
      requestAnimationFrame(loop);
      return;
    }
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
