// Pass 5 (UE 5.9-inspired Hero Arena): Closed C2-continuous uniform cubic B-spline
// wingsuit flight loop (~3.6-4.4 km) threading all 5 Pacific Cathedral River Gorge chapters.
//
// Features:
//   - Arc-length parameterized periodic uniform cubic B-spline (1,024 stations): uniform
//     ground speed with continuous position, velocity, and curvature across the loop seam.
//   - Smooth look-ahead terrain/water clearance anticipation (+1.0 s & +2.2 s ahead) keeping
//     AGL strictly within [6.5 m, 44.0 m] in autopilot without pitch jerks.
//   - Curvature-driven wingsuit roll banking clamped to ±0.30 rad (~±17°), exponentially damped.
//   - Persistent manual override: any manual input cleanly disables autopilot and never
//     auto-snaps back until setAutopilot(true) (`C` key / Autopilot button) is called.

import {
  HERO_GORGE_ARCH_CENTER,
  HERO_GORGE_CHAPTERS,
  HERO_GORGE_HALF_M,
  type HeroGorgeChapterId,
  type HeroGorgeChapterSpec,
  type HeroGorgeDem,
  getHeroGorgeRiverNetwork,
} from "./heroGorgeTerrain.ts";

export interface HeroGorgeFlightState {
  autopilotEnabled: boolean;
  worldX: number;
  worldY: number;
  worldZ: number;
  aglM: number;
  headingRad: number;
  pitchRad: number;
  rollRad: number;
  speedMps: number;
  distanceFlownM: number;
  applyLookDelta(deltaYaw: number, deltaPitch: number): void;
}

export interface HeroGorgeManualInput {
  yawRate?: number;
  pitchRate?: number;
  verticalDelta?: number;
  active?: boolean;
}

export interface HeroGorgeLoopStation {
  readonly s: number;
  readonly x: number;
  readonly z: number;
  readonly tx: number;
  readonly tz: number;
  readonly curvature: number;
  readonly targetAglLow: number;
  readonly targetAglHigh: number;
}

export interface HeroGorgeFlightController {
  readonly state: HeroGorgeFlightState;
  readonly totalLengthM: number;
  readonly stations: readonly HeroGorgeLoopStation[];
  readonly chapterArcS: Readonly<Record<HeroGorgeChapterId, number>>;
  getArcS(): number;
  setAltitudeBias(bias: number): void;
  setSpeed(mps: number): void;
  setAutopilot(enabled: boolean): void;
  setManualInput(input: HeroGorgeManualInput): void;
  jumpToChapter(chapterId: HeroGorgeChapterId, aglOverride?: number): HeroGorgeChapterSpec;
  setCameraPose(worldX: number, worldZ: number, aglM: number, headingRad?: number, pitchRad?: number): void;
  step(dtS: number, paused: boolean): void;
  sampleLoop(s: number): HeroGorgeLoopStation;
}

interface LoopCtrlPoint {
  x: number;
  z: number;
  aglLow: number;
  aglHigh: number;
}

// Dense river-locked + subalpine-glade control loop:
//   - Chapters 1 -> 2 -> 3 -> 4 track `net.main` centerline dead-on (passing smoothly under
//     `t2_basalt_rock_arch` at s ~ 965 m with lowered ceiling).
//   - Return leg climbs smoothly along a grassy ridge glade through Chapter 5 `gorgeRimOverlook`
//     (95, 525) and descends gently back into s = 650 (-613, -582).
function buildLoopControlPoints(): LoopCtrlPoint[] {
  const net = getHeroGorgeRiverNetwork();
  const pts: LoopCtrlPoint[] = [];
  const sStart = 650;
  const sEnd = 3380;
  const stepM = 44;
  const archDist = (wx: number, wz: number) =>
    Math.hypot(wx - HERO_GORGE_ARCH_CENTER.x, wz - HERO_GORGE_ARCH_CENTER.z);

  const sampleMainAtS = (targetS: number) => {
    let best = net.main[0];
    let bestD = Infinity;
    for (const p of net.main) {
      const d = Math.abs(p.s - targetS);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  };

  for (let s = sStart; s <= sEnd; s += stepM) {
    const p = sampleMainAtS(s);
    // Duck cleanly under the 22 m basalt rock arch vault regardless of altitudeBias.
    const inArchZone = s >= 875 && s <= 1055;
    const nearArch = archDist(p.x, p.z) < 95 || inArchZone;
    const archFactor = nearArch ? Math.max(0, 1 - Math.abs(s - 965) / 100) : 0;
    const aglLow = nearArch ? 9.2 + (1 - archFactor) * 1.3 : 10.5;
    const aglHigh = nearArch ? 14.5 + (1 - archFactor) * 11.5 : 27.0;
    pts.push({ x: p.x, z: p.z, aglLow, aglHigh });
  }

  // Smooth overland ridge/glade return leg from (791, -269) -> Ch 5 (95, 525) -> (-613, -582).
  const returnLeg: readonly LoopCtrlPoint[] = [
    { x: 865, z: -105, aglLow: 14.5, aglHigh: 32 },
    { x: 875, z: 95, aglLow: 18.0, aglHigh: 35 },
    { x: 785, z: 290, aglLow: 19.5, aglHigh: 36 },
    { x: 615, z: 455, aglLow: 20.0, aglHigh: 37 },
    { x: 385, z: 535, aglLow: 19.0, aglHigh: 37 },
    { x: 95, z: 525, aglLow: 16.0, aglHigh: 36 }, // Ch 5: Gorge Rim Overlook
    { x: -145, z: 475, aglLow: 18.0, aglHigh: 36 },
    { x: -375, z: 355, aglLow: 19.5, aglHigh: 37 },
    { x: -565, z: 165, aglLow: 19.5, aglHigh: 37 },
    { x: -695, z: -65, aglLow: 18.5, aglHigh: 36 },
    { x: -740, z: -295, aglLow: 16.5, aglHigh: 34 },
    { x: -730, z: -505, aglLow: 14.0, aglHigh: 31 },
    { x: -685, z: -600, aglLow: 12.0, aglHigh: 29 },
  ];
  pts.push(...returnLeg);
  return pts;
}

const getArenaBoundM = () => HERO_GORGE_HALF_M - 140; // 1,060 m inside ±1,200 m arena
const MIN_AUTO_AGL_M = 6.5;
const MAX_AUTO_AGL_M = 44.0;
const MIN_MANUAL_AGL_M = 5.5;
const MAX_ROLL_RAD = 0.30; // ~±17.2 deg
const STATION_COUNT = 1024;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapAngleRad(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

function lerpAngleRad(a: number, b: number, t: number): number {
  return a + wrapAngleRad(b - a) * t;
}

function uniformCubicBSpline(p0: number, p1: number, p2: number, p3: number, u: number): number {
  const u2 = u * u;
  const u3 = u2 * u;
  const b0 = ((1 - u) * (1 - u) * (1 - u)) / 6;
  const b1 = (3 * u3 - 6 * u2 + 4) / 6;
  const b2 = (-3 * u3 + 3 * u2 + 3 * u + 1) / 6;
  const b3 = u3 / 6;
  return b0 * p0 + b1 * p1 + b2 * p2 + b3 * p3;
}

interface CachedLoopData {
  stations: HeroGorgeLoopStation[];
  totalLengthM: number;
  chapterArcS: Record<HeroGorgeChapterId, number>;
}
let cachedLoopData: CachedLoopData | null = null;

function buildClosedLoopStations(): CachedLoopData {
  if (cachedLoopData) return cachedLoopData;
  const ctrl = buildLoopControlPoints();
  const n = ctrl.length;
  const rawPts: Array<{ x: number; z: number; aglLow: number; aglHigh: number; s: number }> = [];
  const oversample = STATION_COUNT * 4;
  let arc = 0;

  for (let i = 0; i < oversample; i++) {
    const f = (i / oversample) * n;
    const seg = Math.floor(f) % n;
    const u = f - Math.floor(f);
    const p0 = ctrl[(seg - 1 + n) % n];
    const p1 = ctrl[seg];
    const p2 = ctrl[(seg + 1) % n];
    const p3 = ctrl[(seg + 2) % n];
    const x = clamp(uniformCubicBSpline(p0.x, p1.x, p2.x, p3.x, u), -getArenaBoundM(), getArenaBoundM());
    const z = clamp(uniformCubicBSpline(p0.z, p1.z, p2.z, p3.z, u), -getArenaBoundM(), getArenaBoundM());
    const aglLow = uniformCubicBSpline(p0.aglLow, p1.aglLow, p2.aglLow, p3.aglLow, u);
    const aglHigh = uniformCubicBSpline(p0.aglHigh, p1.aglHigh, p2.aglHigh, p3.aglHigh, u);
    if (i > 0) {
      arc += Math.hypot(x - rawPts[i - 1].x, z - rawPts[i - 1].z);
    }
    rawPts.push({ x, z, aglLow, aglHigh, s: arc });
  }
  const totalLengthM = arc + Math.hypot(rawPts[0].x - rawPts[rawPts.length - 1].x, rawPts[0].z - rawPts[rawPts.length - 1].z);

  // Resample to STATION_COUNT uniform arc-length stations.
  const sampled: Array<{ s: number; x: number; z: number; targetAglLow: number; targetAglHigh: number }> = [];
  let cursor = 0;
  for (let i = 0; i < STATION_COUNT; i++) {
    const targetS = (i / STATION_COUNT) * totalLengthM;
    while (cursor < rawPts.length - 1 && rawPts[cursor + 1].s < targetS) {
      cursor++;
    }
    const a = rawPts[cursor];
    const b = rawPts[(cursor + 1) % rawPts.length];
    const segLen = cursor === rawPts.length - 1 ? totalLengthM - a.s : b.s - a.s;
    const t = segLen > 1e-6 ? clamp((targetS - a.s) / segLen, 0, 1) : 0;
    sampled.push({
      s: targetS,
      x: a.x + (b.x - a.x) * t,
      z: a.z + (b.z - a.z) * t,
      targetAglLow: a.aglLow + (b.aglLow - a.aglLow) * t,
      targetAglHigh: a.aglHigh + (b.aglHigh - a.aglHigh) * t,
    });
  }

  // Tangents and signed horizontal curvature (for wingsuit roll banking).
  const stations: HeroGorgeLoopStation[] = [];
  for (let i = 0; i < STATION_COUNT; i++) {
    const prev = sampled[(i - 2 + STATION_COUNT) % STATION_COUNT];
    const next = sampled[(i + 2) % STATION_COUNT];
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const dl = Math.max(1e-6, Math.hypot(dx, dz));
    const tx = dx / dl;
    const tz = dz / dl;

    const prev2 = sampled[(i - 4 + STATION_COUNT) % STATION_COUNT];
    const cur = sampled[i];
    const next2 = sampled[(i + 4) % STATION_COUNT];
    const hPrev = Math.atan2(-(cur.x - prev2.x), -(cur.z - prev2.z));
    const hNext = Math.atan2(-(next2.x - cur.x), -(next2.z - cur.z));
    const ds = (totalLengthM / STATION_COUNT) * 8;
    const curvature = wrapAngleRad(hNext - hPrev) / Math.max(1e-4, ds);

    stations.push({
      s: cur.s,
      x: cur.x,
      z: cur.z,
      tx,
      tz,
      curvature,
      targetAglLow: cur.targetAglLow,
      targetAglHigh: cur.targetAglHigh,
    });
  }

  // Locate closest arc-length station for each chapter anchor.
  const chapterArcS = {} as Record<HeroGorgeChapterId, number>;
  for (const ch of HERO_GORGE_CHAPTERS) {
    let bestS = 0;
    let bestD = Infinity;
    for (const st of stations) {
      const d = Math.hypot(st.x - ch.anchorX, st.z - ch.anchorZ);
      if (d < bestD) {
        bestD = d;
        bestS = st.s;
      }
    }
    chapterArcS[ch.id] = bestS;
  }

  cachedLoopData = { stations, totalLengthM, chapterArcS };
  return cachedLoopData;
}

/** Fast distance query from `(wx, wz)` to the cached 1,024-station flight loop corridor. */
export function queryHeroGorgeFlightCorridor(
  wx: number,
  wz: number,
): { dist: number; stationIndex: number } {
  const { stations } = buildClosedLoopStations();
  let bestD2 = Infinity;
  let bestIdx = 0;
  // Coarse stride-8 scan, then refine ±12 stations locally.
  for (let i = 0; i < stations.length; i += 8) {
    const dx = wx - stations[i].x;
    const dz = wz - stations[i].z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestIdx = i;
    }
  }
  const n = stations.length;
  for (let k = -12; k <= 12; k++) {
    const idx = (bestIdx + k + n) % n;
    const dx = wx - stations[idx].x;
    const dz = wz - stations[idx].z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestIdx = idx;
    }
  }
  return { dist: Math.sqrt(bestD2), stationIndex: bestIdx };
}

function groundFloorY(dem: HeroGorgeDem, x: number, z: number): number {
  const gY = dem.sampleHeight(x, z);
  const wY = dem.sampleWaterY(x, z);
  return wY > -500 ? Math.max(gY, wY) : gY;
}

export function createHeroGorgeFlightController(
  getDem: () => HeroGorgeDem,
  startChapter: HeroGorgeChapterSpec,
  startAglM?: number,
): HeroGorgeFlightController {
  const { stations, totalLengthM, chapterArcS } = buildClosedLoopStations();
  let arcS = chapterArcS[startChapter.id] ?? 0;
  let altitudeBias = 0.25; // [0..1]
  let manualYawRate = 0;
  let manualPitchRate = 0;
  let manualVertDelta = 0;
  let manualActive = false;
  let anchoredChapter = false;

  const sampleLoop = (sRaw: number): HeroGorgeLoopStation => {
    const s = ((sRaw % totalLengthM) + totalLengthM) % totalLengthM;
    const f = (s / totalLengthM) * STATION_COUNT;
    const i0 = Math.floor(f) % STATION_COUNT;
    const i1 = (i0 + 1) % STATION_COUNT;
    const t = f - Math.floor(f);
    const a = stations[i0];
    const b = stations[i1];
    const tx = a.tx + (b.tx - a.tx) * t;
    const tz = a.tz + (b.tz - a.tz) * t;
    const tl = Math.max(1e-6, Math.hypot(tx, tz));
    return {
      s,
      x: a.x + (b.x - a.x) * t,
      z: a.z + (b.z - a.z) * t,
      tx: tx / tl,
      tz: tz / tl,
      curvature: a.curvature + (b.curvature - a.curvature) * t,
      targetAglLow: a.targetAglLow + (b.targetAglLow - a.targetAglLow) * t,
      targetAglHigh: a.targetAglHigh + (b.targetAglHigh - a.targetAglHigh) * t,
    };
  };

  const findNearestArcS = (x: number, z: number): number => {
    let bestS = 0;
    let bestD = Infinity;
    for (const st of stations) {
      const d = Math.hypot(st.x - x, st.z - z);
      if (d < bestD) {
        bestD = d;
        bestS = st.s;
      }
    }
    return bestS;
  };

  const computeDesiredWorldY = (s: number, speedMps: number): number => {
    const dem = getDem();
    const st = sampleLoop(s);
    const targetAgl = clamp(
      st.targetAglLow + (st.targetAglHigh - st.targetAglLow) * altitudeBias,
      MIN_AUTO_AGL_M,
      MAX_AUTO_AGL_M,
    );
    const curFloor = groundFloorY(dem, st.x, st.z);
    // Look ahead (+1.0 s & +2.2 s) so climbs begin smoothly before ridges/bends.
    const st1 = sampleLoop(s + speedMps * 1.0);
    const st2 = sampleLoop(s + speedMps * 2.2);
    const f1 = groundFloorY(dem, st1.x, st1.z);
    const f2 = groundFloorY(dem, st2.x, st2.z);
    const smoothFloor = Math.max(curFloor, curFloor * 0.45 + f1 * 0.35 + f2 * 0.20);
    return clamp(smoothFloor + targetAgl, curFloor + MIN_AUTO_AGL_M, curFloor + MAX_AUTO_AGL_M);
  };

  const initFloor = groundFloorY(getDem(), startChapter.anchorX, startChapter.anchorZ);
  const initAgl = clamp(startAglM ?? startChapter.lowAglM, MIN_MANUAL_AGL_M, MAX_AUTO_AGL_M);

  const state: HeroGorgeFlightState = {
    autopilotEnabled: true,
    worldX: startChapter.anchorX,
    worldY: initFloor + initAgl,
    worldZ: startChapter.anchorZ,
    aglM: initAgl,
    headingRad: startChapter.headingRad,
    pitchRad: startChapter.id === "gorgeRimOverlook" ? -0.18 : -0.06,
    rollRad: 0,
    speedMps: 11,
    distanceFlownM: 0,
    applyLookDelta(deltaYaw: number, deltaPitch: number) {
      state.autopilotEnabled = false;
      anchoredChapter = false;
      state.headingRad = wrapAngleRad(state.headingRad + deltaYaw);
      state.pitchRad = clamp(state.pitchRad + deltaPitch, -0.85, 0.65);
    },
  };

  const jumpToChapter = (chapterId: HeroGorgeChapterId, aglOverride?: number): HeroGorgeChapterSpec => {
    const ch = HERO_GORGE_CHAPTERS.find((c) => c.id === chapterId) ?? HERO_GORGE_CHAPTERS[0];
    arcS = chapterArcS[ch.id] ?? 0;
    const floorY = groundFloorY(getDem(), ch.anchorX, ch.anchorZ);
    const agl = Math.max(MIN_MANUAL_AGL_M, aglOverride ?? ch.lowAglM);
    state.worldX = ch.anchorX;
    state.worldZ = ch.anchorZ;
    state.aglM = agl;
    state.worldY = floorY + agl;
    state.headingRad = ch.headingRad;
    state.pitchRad = ch.id === "gorgeRimOverlook" ? -0.18 : -0.06;
    state.rollRad = 0;
    anchoredChapter = true;
    return ch;
  };

  const stepSingle = (dt: number) => {
    const dem = getDem();
    const hasManualInput =
      manualActive ||
      Math.abs(manualYawRate) > 1e-3 ||
      Math.abs(manualPitchRate) > 1e-3 ||
      Math.abs(manualVertDelta) > 1e-3;

    if (hasManualInput) {
      state.autopilotEnabled = false;
      anchoredChapter = false;
    }

    if (!state.autopilotEnabled) {
      state.headingRad = wrapAngleRad(state.headingRad + manualYawRate * dt);
      state.pitchRad = clamp(state.pitchRad + manualPitchRate * dt, -0.85, 0.65);
      const targetRoll = clamp(manualYawRate * 0.22, -MAX_ROLL_RAD, MAX_ROLL_RAD);
      state.rollRad += (targetRoll - state.rollRad) * (1 - Math.exp(-dt * 7.5));
      const cp = Math.cos(state.pitchRad);
      const vx = -Math.sin(state.headingRad) * cp * state.speedMps;
      const vz = -Math.cos(state.headingRad) * cp * state.speedMps;
      const vy = Math.sin(state.pitchRad) * state.speedMps + manualVertDelta;
      state.worldX = clamp(state.worldX + vx * dt, -getArenaBoundM(), getArenaBoundM());
      state.worldZ = clamp(state.worldZ + vz * dt, -getArenaBoundM(), getArenaBoundM());
      state.worldY += vy * dt;
      state.distanceFlownM += Math.hypot(vx, vz) * dt;
      const floorY = groundFloorY(dem, state.worldX, state.worldZ);
      if (state.worldY < floorY + MIN_MANUAL_AGL_M) state.worldY = floorY + MIN_MANUAL_AGL_M;
      state.aglM = state.worldY - floorY;
      return;
    }

    // Autopilot: smoothly blend off an exact chapter anchor onto the C2 closed spline.
    const prevX = state.worldX;
    const prevZ = state.worldZ;
    arcS = (arcS + state.speedMps * dt) % totalLengthM;
    const st = sampleLoop(arcS);
    const blendAlpha = anchoredChapter ? 1 - Math.exp(-dt * 3.2) : 1 - Math.exp(-dt * 12.0);
    state.worldX += (st.x - state.worldX) * blendAlpha;
    state.worldZ += (st.z - state.worldZ) * blendAlpha;
    if (anchoredChapter && Math.hypot(st.x - state.worldX, st.z - state.worldZ) < 1.2) {
      anchoredChapter = false;
    }

    const desiredY = computeDesiredWorldY(arcS, state.speedMps);
    const yAlpha = 1 - Math.exp(-dt * 2.0);
    state.worldY += (desiredY - state.worldY) * yAlpha;

    const floorY = groundFloorY(dem, state.worldX, state.worldZ);
    state.worldY = clamp(state.worldY, floorY + MIN_AUTO_AGL_M, floorY + MAX_AUTO_AGL_M);
    state.aglM = state.worldY - floorY;

    // Look ahead along the loop for silky tangent heading & horizon-framing pitch.
    const lookAheadM = Math.max(24, state.speedMps * 2.0);
    const lookSt = sampleLoop(arcS + lookAheadM);
    const lookY = computeDesiredWorldY(arcS + lookAheadM, state.speedMps);
    const dx = lookSt.x - state.worldX;
    const dz = lookSt.z - state.worldZ;
    const dHoriz = Math.max(1.0, Math.hypot(dx, dz));
    const targetHeading = Math.atan2(-dx, -dz);
    const targetPitch = clamp(Math.atan2(lookY - state.worldY, dHoriz) - 0.045, -0.34, 0.24);
    const targetRoll = clamp(st.curvature * state.speedMps * 0.95, -MAX_ROLL_RAD, MAX_ROLL_RAD);

    const rotAlpha = 1 - Math.exp(-dt * 3.4);
    state.headingRad = wrapAngleRad(lerpAngleRad(state.headingRad, targetHeading, rotAlpha));
    state.pitchRad += (targetPitch - state.pitchRad) * rotAlpha;
    state.rollRad += (targetRoll - state.rollRad) * (1 - Math.exp(-dt * 4.2));

    state.distanceFlownM += Math.hypot(state.worldX - prevX, state.worldZ - prevZ);
  };

  return {
    state,
    totalLengthM,
    stations,
    chapterArcS,
    getArcS: () => arcS,
    setAltitudeBias(bias: number) {
      altitudeBias = clamp(bias, 0, 1);
    },
    setSpeed(mps: number) {
      state.speedMps = clamp(mps, 4, 48);
    },
    setAutopilot(enabled: boolean) {
      const next = Boolean(enabled);
      if (next && !state.autopilotEnabled) {
        arcS = findNearestArcS(state.worldX, state.worldZ);
        anchoredChapter = true;
      }
      state.autopilotEnabled = next;
    },
    setManualInput(input: HeroGorgeManualInput) {
      manualYawRate = input.yawRate ?? 0;
      manualPitchRate = input.pitchRate ?? 0;
      manualVertDelta = input.verticalDelta ?? 0;
      manualActive = Boolean(input.active);
    },
    jumpToChapter,
    setCameraPose(worldX: number, worldZ: number, aglM: number, headingRad?: number, pitchRad?: number) {
      const floorY = groundFloorY(getDem(), worldX, worldZ);
      state.worldX = clamp(worldX, -getArenaBoundM(), getArenaBoundM());
      state.worldZ = clamp(worldZ, -getArenaBoundM(), getArenaBoundM());
      state.aglM = Math.max(4, aglM);
      state.worldY = floorY + state.aglM;
      if (headingRad !== undefined) state.headingRad = wrapAngleRad(headingRad);
      if (pitchRad !== undefined) state.pitchRad = clamp(pitchRad, -0.85, 0.65);
      state.rollRad = 0;
      arcS = findNearestArcS(state.worldX, state.worldZ);
      anchoredChapter = true;
    },
    step(dtS: number, paused: boolean) {
      if (paused) return;
      const clampedDt = Math.max(0.0005, Math.min(0.25, dtS));
      const subSteps = clampedDt > 0.04 ? Math.ceil(clampedDt / 0.025) : 1;
      const subDt = clampedDt / subSteps;
      for (let i = 0; i < subSteps; i++) {
        stepSingle(subDt);
      }
    },
    sampleLoop,
  };
}
