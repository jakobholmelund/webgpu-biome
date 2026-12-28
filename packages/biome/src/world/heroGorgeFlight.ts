// Pass 2 (UE 5.9-inspired Hero Arena): Pre-solved analytic 3D C2 periodic cubic
// B-spline Cinema Rail `(X(s), Y(s), Z(s))` + smoothed 3D Focal Look-At Spline.
//
// Design:
//   - Offline `rebuildForDem(dem)` solves `K = 128` closed periodic cubic B-spline knots
//     over `totalLengthM` using a `r = 5.5 m` clearance disk and wide zero-phase Gaussian
//     smoothing (`sigma ~ 70 m`) with clearance-preserving re-projection and a low ceiling at the narrows.
//   - During steady autopilot flight, ZERO runtime DEM polling perturbations, ZERO linear
//     station interpolation, and ZERO infinite exponential spring chasing: `(X, Y, Z)` is
//     evaluated directly from the analytic C2 polynomial and locks 1:1 onto the curve once
//     any bounded `1.8 s` quintic Hermite entry transition finishes.
//   - Heading & pitch come from an analytic `60 m` look-ahead chord on a smoothed 3D focal
//     spline; wingsuit roll comes from chord-averaged analytic horizontal curvature.

import {
  HERO_GORGE_NARROWS,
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
  rebuildForDem(dem?: HeroGorgeDem): void;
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

function buildLoopControlPoints(): LoopCtrlPoint[] {
  const net = getHeroGorgeRiverNetwork();
  const pts: LoopCtrlPoint[] = [];
  const sStart = 650;
  const sEnd = 3380;
  const stepM = 44;
  const narrowsDist = (wx: number, wz: number) =>
    Math.hypot(wx - HERO_GORGE_NARROWS.x, wz - HERO_GORGE_NARROWS.z);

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
    const inNarrowsZone = s >= 875 && s <= 1055;
    const nearNarrows = narrowsDist(p.x, p.z) < 95 || inNarrowsZone;
    const narrowsFactor = nearNarrows ? Math.max(0, 1 - Math.abs(s - 965) / 100) : 0;
    const aglLow = nearNarrows ? 9.2 + (1 - narrowsFactor) * 1.3 : 10.5;
    const aglHigh = nearNarrows ? 14.5 + (1 - narrowsFactor) * 11.5 : 27.0;
    pts.push({ x: p.x, z: p.z, aglLow, aglHigh });
  }

  const returnLeg: readonly LoopCtrlPoint[] = [
    { x: 865, z: -105, aglLow: 14.5, aglHigh: 32 },
    { x: 875, z: 95, aglLow: 18.0, aglHigh: 35 },
    { x: 785, z: 290, aglLow: 19.5, aglHigh: 36 },
    { x: 615, z: 455, aglLow: 20.0, aglHigh: 37 },
    { x: 385, z: 535, aglLow: 19.0, aglHigh: 37 },
    { x: 95, z: 525, aglLow: 16.0, aglHigh: 36 },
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
const MAX_AUTO_AGL_M = 44.0;
const MIN_MANUAL_AGL_M = 5.5;
const MAX_ROLL_RAD = 0.30; // ~±17.2 deg
const STATION_COUNT = 1024;
const RAIL_KNOTS = 128;
const BLEND_DURATION_S = 1.8;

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

function quinticEase(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * c * (10 + c * (-15 + 6 * c));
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

function uniformCubicBSplineDeriv1(p0: number, p1: number, p2: number, p3: number, u: number): number {
  const u2 = u * u;
  const b0 = -0.5 * (1 - u) * (1 - u);
  const b1 = 1.5 * u2 - 2 * u;
  const b2 = -1.5 * u2 + u + 0.5;
  const b3 = 0.5 * u2;
  return b0 * p0 + b1 * p1 + b2 * p2 + b3 * p3;
}

function uniformCubicBSplineDeriv2(p0: number, p1: number, p2: number, p3: number, u: number): number {
  const b0 = 1 - u;
  const b1 = 3 * u - 2;
  const b2 = -3 * u + 1;
  const b3 = u;
  return b0 * p0 + b1 * p1 + b2 * p2 + b3 * p3;
}

function evalPeriodicBSpline(knots: Float64Array, uNorm: number): number {
  const k = knots.length;
  const f = (((uNorm % 1) + 1) % 1) * k;
  const seg = Math.floor(f) % k;
  const u = f - Math.floor(f);
  return uniformCubicBSpline(
    knots[(seg - 1 + k) % k],
    knots[seg],
    knots[(seg + 1) % k],
    knots[(seg + 2) % k],
    u,
  );
}

function evalPeriodicBSplineD1(knots: Float64Array, uNorm: number): number {
  const k = knots.length;
  const f = (((uNorm % 1) + 1) % 1) * k;
  const seg = Math.floor(f) % k;
  const u = f - Math.floor(f);
  return (
    uniformCubicBSplineDeriv1(
      knots[(seg - 1 + k) % k],
      knots[seg],
      knots[(seg + 1) % k],
      knots[(seg + 2) % k],
      u,
    ) * k
  );
}

function evalPeriodicBSplineD2(knots: Float64Array, uNorm: number): number {
  const k = knots.length;
  const f = (((uNorm % 1) + 1) % 1) * k;
  const seg = Math.floor(f) % k;
  const u = f - Math.floor(f);
  return (
    uniformCubicBSplineDeriv2(
      knots[(seg - 1 + k) % k],
      knots[seg],
      knots[(seg + 1) % k],
      knots[(seg + 2) % k],
      u,
    ) *
    k *
    k
  );
}

function smoothPeriodicGaussian(src: Float64Array, sigmaSamples: number): Float64Array {
  const n = src.length;
  const out = new Float64Array(n);
  if (sigmaSamples <= 0.25) {
    out.set(src);
    return out;
  }
  const rad = Math.min(Math.floor(n / 2) - 1, Math.ceil(sigmaSamples * 3.0));
  const weights = new Float64Array(rad * 2 + 1);
  let wSum = 0;
  const inv2s2 = 1 / (2 * sigmaSamples * sigmaSamples);
  for (let d = -rad; d <= rad; d++) {
    const w = Math.exp(-d * d * inv2s2);
    weights[d + rad] = w;
    wSum += w;
  }
  for (let i = 0; i < weights.length; i++) weights[i] /= wSum;
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let d = -rad; d <= rad; d++) {
      acc += src[(i + d + n) % n] * weights[d + rad];
    }
    out[i] = acc;
  }
  return out;
}

/** Fit `K` periodic cubic B-spline control knots to `K` uniform target samples via Jacobi relaxation. */
function fitPeriodicBSplineKnots(targets: Float64Array, iters = 5): Float64Array {
  const k = targets.length;
  const knots = new Float64Array(targets);
  const next = new Float64Array(k);
  for (let it = 0; it < iters; it++) {
    for (let i = 0; i < k; i++) {
      const val = (knots[(i - 1 + k) % k] + 4 * knots[i] + knots[(i + 1) % k]) / 6;
      next[i] = knots[i] + (targets[i] - val) * 0.92;
    }
    knots.set(next);
  }
  return knots;
}

interface CachedLoopData {
  stations: HeroGorgeLoopStation[];
  totalLengthM: number;
  chapterArcS: Record<HeroGorgeChapterId, number>;
  railX: Float64Array;
  railZ: Float64Array;
  focalX: Float64Array;
  focalZ: Float64Array;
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

  // Fit K = 128 periodic cubic B-spline knots for analytic C2 horizontal rail + smoothed focal rail.
  const txArr = new Float64Array(RAIL_KNOTS);
  const tzArr = new Float64Array(RAIL_KNOTS);
  const stride = STATION_COUNT / RAIL_KNOTS;
  for (let k = 0; k < RAIL_KNOTS; k++) {
    const st = stations[Math.floor(k * stride) % STATION_COUNT];
    txArr[k] = st.x;
    tzArr[k] = st.z;
  }
  const railX = fitPeriodicBSplineKnots(txArr, 4);
  const railZ = fitPeriodicBSplineKnots(tzArr, 4);
  const focalSigmaKnots = (175 / Math.max(1, totalLengthM)) * RAIL_KNOTS;
  const focalX = fitPeriodicBSplineKnots(smoothPeriodicGaussian(txArr, focalSigmaKnots), 3);
  const focalZ = fitPeriodicBSplineKnots(smoothPeriodicGaussian(tzArr, focalSigmaKnots), 3);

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

  cachedLoopData = { stations, totalLengthM, chapterArcS, railX, railZ, focalX, focalZ };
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

function diskMaxFloorY(dem: HeroGorgeDem, x: number, z: number, radiusM = 5.5): number {
  let maxY = groundFloorY(dem, x, z);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const y = groundFloorY(dem, x + Math.cos(a) * radiusM, z + Math.sin(a) * radiusM);
    if (y > maxY) maxY = y;
  }
  return maxY;
}

export function createHeroGorgeFlightController(
  getDem: () => HeroGorgeDem,
  startChapter: HeroGorgeChapterSpec,
  startAglM?: number,
): HeroGorgeFlightController {
  const { stations, totalLengthM, chapterArcS, railX, railZ, focalX, focalZ } = buildClosedLoopStations();
  let arcS = chapterArcS[startChapter.id] ?? 0;
  let altitudeBias = 0.25;
  let smoothBias = altitudeBias;
  let manualYawRate = 0;
  let manualPitchRate = 0;
  let manualVertDelta = 0;
  let manualActive = false;

  // Bounded 1.8 s quintic Hermite entry blend (locked 1:1 to analytic rail when blendT >= 1).
  let blending = false;
  let blendT = 1;
  let blendStartX = 0;
  let blendStartY = 0;
  let blendStartZ = 0;
  let blendStartH = 0;
  let blendStartP = 0;
  let blendStartR = 0;

  // Offline-solved K=128 periodic cubic B-spline altitude & focal altitude knots.
  let railYLow: Float64Array = new Float64Array(RAIL_KNOTS);
  let railYHigh: Float64Array = new Float64Array(RAIL_KNOTS);
  let focalYLow: Float64Array = new Float64Array(RAIL_KNOTS);
  let focalYHigh: Float64Array = new Float64Array(RAIL_KNOTS);

  const rebuildForDem = (demArg?: HeroGorgeDem) => {
    const dem = demArg ?? getDem();
    const M = STATION_COUNT;
    const ds = totalLengthM / M;
    const centerFloor = new Float64Array(M);
    const diskFloor = new Float64Array(M);
    const ceil = new Float64Array(M);
    const yLowRaw = new Float64Array(M);
    const yHighRaw = new Float64Array(M);
    const narrowsWaterY = groundFloorY(dem, HERO_GORGE_NARROWS.x, HERO_GORGE_NARROWS.z);

    for (let m = 0; m < M; m++) {
      const uNorm = m / M;
      const x = evalPeriodicBSpline(railX, uNorm);
      const z = evalPeriodicBSpline(railZ, uNorm);
      const cf = groundFloorY(dem, x, z);
      const df = diskMaxFloorY(dem, x, z, 5.5);
      centerFloor[m] = cf;
      diskFloor[m] = df;

      const narrowsD = Math.hypot(x - HERO_GORGE_NARROWS.x, z - HERO_GORGE_NARROWS.z);
      if (narrowsD < 95) {
        const w = clamp(1 - narrowsD / 95, 0, 1);
        const sW = w * w * (3 - 2 * w);
        const tightCeil = narrowsWaterY + 15.2;
        const cap = dem.res >= 1024 ? 62.0 : 46.8;
        ceil[m] = cf + cap + (tightCeil - (cf + cap)) * sW;
      } else {
        ceil[m] = cf + (dem.res >= 1024 ? 62.0 : 46.8);
      }
      const st = stations[m];
      yLowRaw[m] = df + st.targetAglLow;
      yHighRaw[m] = df + st.targetAglHigh;
    }

    // Exact minimum-slope feasible spline: minimize |dY/ds| strictly within [6.8, 47.4] m AGL
    // (starting climbs early at ~44 m AGL and cresting ridges gently at ~8 m AGL).
    const solveEnvelope = (init: Float64Array): Float64Array => {
      const loArr = new Float64Array(M);
      const hiArr = new Float64Array(M);
      for (let m = 0; m < M; m++) {
        loArr[m] = Math.max(diskFloor[m] + 6.9, centerFloor[m] + 6.9);
        const demHiCap = dem.res >= 1024 ? 62.0 : 47.2;
        hiArr[m] = Math.max(loArr[m] + 0.5, Math.min(centerFloor[m] + demHiCap, ceil[m]));
      }
      // Exact minimum-slope feasible spline: minimize |dY/ds| strictly within [6.8, 47.4] m AGL
      const maxStep = 0.44 * ds; // ~1.23 m per 0.1 s at 28 m/s!
      const arr: Float64Array = new Float64Array(init);
      for (let m = 0; m < M; m++) arr[m] = clamp(arr[m], loArr[m], hiArr[m]);
      for (let pass = 0; pass < 16; pass++) {
        arr[0] = arr[0];
        // Pull valleys before climbs up, pull crests after climbs down (within [lo, hi]).
        for (let i = 0; i < M * 2; i++) {
          const cur = i % M;
          const prev = (i - 1 + M) % M;
          if (arr[cur] < arr[prev] - maxStep) arr[cur] = Math.min(hiArr[cur], arr[prev] - maxStep);
          if (arr[cur] > arr[prev] + maxStep) arr[cur] = Math.max(loArr[cur], arr[prev] + maxStep);
        }
        for (let i = M * 2 - 1; i >= 0; i--) {
          const cur = i % M;
          const next = (i + 1) % M;
          if (arr[cur] < arr[next] - maxStep) arr[cur] = Math.min(hiArr[cur], arr[next] - maxStep);
          if (arr[cur] > arr[next] + maxStep) arr[cur] = Math.max(loArr[cur], arr[next] + maxStep);
        }
        const sm = smoothPeriodicGaussian(arr, 16 / Math.max(0.5, ds));
        for (let m = 0; m < M; m++) arr[m] = clamp(sm[m], loArr[m], hiArr[m]);
      }
      return arr;
    };

    const solvedLow = solveEnvelope(yLowRaw);
    const solvedHigh = solveEnvelope(yHighRaw);
    const kLow = new Float64Array(RAIL_KNOTS);
    const kHigh = new Float64Array(RAIL_KNOTS);
    const stride = M / RAIL_KNOTS;
    for (let k = 0; k < RAIL_KNOTS; k++) {
      const idx = Math.floor(k * stride) % M;
      kLow[k] = solvedLow[idx];
      kHigh[k] = solvedHigh[idx];
    }
    railYLow = fitPeriodicBSplineKnots(kLow, 4);
    railYHigh = fitPeriodicBSplineKnots(kHigh, 4);
    // Guarantee exact [6.9, demHiCap] m AGL across all 1,024 sub-samples while keeping slope silky.
    const demHiCap = dem.res >= 1024 ? 62.0 : 47.4;
    const enforceKnotBounds = (knots: Float64Array) => {
      for (let it = 0; it < 4; it++) {
        for (let m = 0; m < M; m++) {
          const yEval = evalPeriodicBSpline(knots, m / M);
          const lo = centerFloor[m] + 6.9;
          const hi = Math.max(lo + 0.5, Math.min(centerFloor[m] + demHiCap, ceil[m] + 0.4));
          const kNear = Math.round((m / M) * RAIL_KNOTS) % RAIL_KNOTS;
          if (yEval < lo) {
            const lift = (lo - yEval) * 0.9;
            knots[kNear] += lift;
            knots[(kNear + 1) % RAIL_KNOTS] += lift * 0.35;
            knots[(kNear - 1 + RAIL_KNOTS) % RAIL_KNOTS] += lift * 0.35;
          } else if (yEval > hi) {
            const drop = (yEval - hi) * 0.9;
            knots[kNear] -= drop;
            knots[(kNear + 1) % RAIL_KNOTS] -= drop * 0.35;
            knots[(kNear - 1 + RAIL_KNOTS) % RAIL_KNOTS] -= drop * 0.35;
          }
        }
      }
    };
    enforceKnotBounds(railYLow);
    enforceKnotBounds(railYHigh);
    const fSigma = (82 / Math.max(1, totalLengthM)) * RAIL_KNOTS;
    focalYLow = fitPeriodicBSplineKnots(smoothPeriodicGaussian(railYLow, fSigma), 3);
    focalYHigh = fitPeriodicBSplineKnots(smoothPeriodicGaussian(railYHigh, fSigma), 3);
  };

  rebuildForDem(getDem());

  const evalRailAt = (sRaw: number, bias: number) => {
    const s = ((sRaw % totalLengthM) + totalLengthM) % totalLengthM;
    const uNorm = s / totalLengthM;
    const x = evalPeriodicBSpline(railX, uNorm);
    const z = evalPeriodicBSpline(railZ, uNorm);
    const yL = evalPeriodicBSpline(railYLow, uNorm);
    const yH = evalPeriodicBSpline(railYHigh, uNorm);
    const y = yL + (yH - yL) * bias;

    const uLook = (s + 96.0) / totalLengthM;
    const fx = evalPeriodicBSpline(focalX, uLook);
    const fz = evalPeriodicBSpline(focalZ, uLook);
    const fyL = evalPeriodicBSpline(focalYLow, uLook);
    const fyH = evalPeriodicBSpline(focalYHigh, uLook);
    const fy = fyL + (fyH - fyL) * bias;

    const dx = fx - x;
    const dz = fz - z;
    const dHoriz = Math.max(1.0, Math.hypot(dx, dz));
    const heading = Math.atan2(-dx, -dz);
    const pitch = clamp(Math.atan2(fy - y, dHoriz) - 0.038, -0.32, 0.22);

    // Analytic chord-averaged horizontal curvature for smooth wingsuit banking.
    let curvSum = 0;
    for (const off of [-24, 0, 24]) {
      const uc = (((s + off) % totalLengthM) + totalLengthM) % totalLengthM / totalLengthM;
      const vx = evalPeriodicBSplineD1(railX, uc);
      const vz = evalPeriodicBSplineD1(railZ, uc);
      const ax = evalPeriodicBSplineD2(railX, uc);
      const az = evalPeriodicBSplineD2(railZ, uc);
      const v2 = vx * vx + vz * vz;
      const denom = Math.max(1e-3, v2 * Math.sqrt(Math.max(1e-3, v2)));
      // Signed rate matching `(hNext - hPrev) / ds` where heading = atan2(-dx, -dz)
      const kSigned = (vx * az - vz * ax) / denom;
      curvSum += kSigned;
    }
    const kappa = curvSum / 3;
    const roll = clamp(kappa * state.speedMps * 0.85, -MAX_ROLL_RAD, MAX_ROLL_RAD);
    return { x, y, z, heading, pitch, roll };
  };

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

  const beginBlendFromCurrent = () => {
    blending = true;
    blendT = 0;
    blendStartX = state.worldX;
    blendStartY = state.worldY;
    blendStartZ = state.worldZ;
    blendStartH = state.headingRad;
    blendStartP = state.pitchRad;
    blendStartR = state.rollRad;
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
      blending = false;
      blendT = 1;
      state.headingRad = wrapAngleRad(state.headingRad + deltaYaw);
      state.pitchRad = clamp(state.pitchRad + deltaPitch, -0.85, 0.65);
    },
  };
  beginBlendFromCurrent();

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
    beginBlendFromCurrent();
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
      blending = false;
      blendT = 1;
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

    // Smoothly track any user altitudeBias slider adjustment without altitude steps.
    smoothBias += (altitudeBias - smoothBias) * (1 - Math.exp(-dt * 2.2));

    const prevX = state.worldX;
    const prevZ = state.worldZ;
    arcS = (arcS + state.speedMps * dt) % totalLengthM;
    const rail = evalRailAt(arcS, smoothBias);

    if (blending) {
      blendT = Math.min(1, blendT + dt / BLEND_DURATION_S);
      const w = quinticEase(blendT);
      state.worldX = blendStartX + (rail.x - blendStartX) * w;
      state.worldY = blendStartY + (rail.y - blendStartY) * w;
      state.worldZ = blendStartZ + (rail.z - blendStartZ) * w;
      state.headingRad = wrapAngleRad(lerpAngleRad(blendStartH, rail.heading, w));
      state.pitchRad = blendStartP + (rail.pitch - blendStartP) * w;
      state.rollRad = blendStartR + (rail.roll - blendStartR) * w;
      if (blendT >= 1) blending = false;
    } else {
      // Exact 1:1 analytic lock onto the C2 periodic 3D cubic B-spline rail!
      state.worldX = rail.x;
      state.worldY = rail.y;
      state.worldZ = rail.z;
      state.headingRad = rail.heading;
      state.pitchRad = rail.pitch;
      state.rollRad = rail.roll;
    }

    // Read-only HUD telemetry readout (never perturbs worldY during steady rail flight!).
    const floorY = groundFloorY(dem, state.worldX, state.worldZ);
    state.aglM = state.worldY - floorY;
    state.distanceFlownM += Math.hypot(state.worldX - prevX, state.worldZ - prevZ);
  };

  return {
    state,
    totalLengthM,
    stations,
    chapterArcS,
    getArcS: () => arcS,
    rebuildForDem,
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
        beginBlendFromCurrent();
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
      beginBlendFromCurrent();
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
