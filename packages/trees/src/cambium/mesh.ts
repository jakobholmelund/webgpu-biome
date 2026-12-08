// Cambium Adaptive Smooth-Collar & Pre-Fork Saddle Wood Mesher (`mesh.ts`).
//
// Builds watertight/welded multi-resolution tubular wood geometry from a `CambiumTree`:
// - Cubic Hermite spline chains along continuous axes
// - Pre-fork figure-8 elliptical swelling & saddle normal blending on major forks
// - Conical branch collars where lateral limbs leave their parent
// - Fluted root-collar buttresses & tapering ground-hugging surface roots
// - Continuous arc-length bark UVs & zero-twist parallel transport frames
//
// Pure typed arrays + Math (no `three` dependency).

import { type CambiumTree } from "./simulate.ts";
import { hash01 } from "../variants.ts";

const DEG = Math.PI / 180;

export interface CambiumWoodMesh {
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  /** `[skyAo (0..1), barkOrder, radialR, ownRand (< 0 on broken dead stub cap)]` */
  aWoodMeta: Float32Array;
  /** `[limbX, limbY, limbZ]` anchor for coherent GPU wind */
  aLimb: Float32Array;
  /** Four canonical solar transmittances interpolated per vertex (`vertexCount * 4`). */
  aSunVis4: Float32Array;
  /** Orthonormal circumferential bark tangent + crotch saddle wrinkle weight (`vertexCount * 4`). */
  aTangent: Float32Array;
  index: Uint32Array;
  vertexCount: number;
  triangleCount: number;
}

export interface WoodMeshOptions {
  /** Optional world-space terrain height sampler relative to tree origin. */
  groundHeightAt?: (dx: number, dz: number) => number;
  /** Minimum ring resolution scale (default 1.0). */
  detailScale?: number;
  /** Physical bark texture tile width and height in centimetres (default `[65, 65]`). */
  barkTileCm?: readonly [number, number];
}

type V3 = [number, number, number];

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function norm(x: number, y: number, z: number): V3 {
  const l = Math.hypot(x, y, z);
  return l > 1e-9 ? [x / l, y / l, z / l] : [0, 1, 0];
}

function dot(a: V3, b: V3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function basis(d: V3): [V3, V3] {
  const ref: V3 = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = norm(...cross(ref, d));
  const w = cross(d, u);
  return [u, w];
}

function sidesForRadius(r: number, rTrunk: number, detailScale: number): number {
  if (r < 0.008) return 4;
  if (r < 0.022) return 6;
  const f = Math.pow(clamp(r / Math.max(0.05, rTrunk), 0, 1), 0.7);
  return Math.max(6, Math.min(18, Math.round((6 + 11 * f) * detailScale)));
}

/**
 * Convert a `CambiumTree` skeleton into an indexed, UV-mapped, smooth-collar wood mesh.
 */
export function buildCambiumWoodMesh(tree: CambiumTree, options?: WoodMeshOptions): CambiumWoodMesh {
  const sk = tree.skeleton;
  const n = sk.count;
  const detailScale = options?.detailScale ?? 1.0;

  const children: number[][] = Array.from({ length: n }, () => []);
  for (let i = 1; i < n; i++) {
    if (sk.parent[i] >= 0) children[sk.parent[i]].push(i);
  }

  // Pick main continuation child at every node (thickest * straightest)
  const mainChild = new Int32Array(n).fill(-1);
  const dirIn: V3[] = new Array(n);
  const segLen = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p = sk.parent[i];
    if (p < 0) {
      const c = children[i][0];
      dirIn[i] = c !== undefined ? norm(sk.x[c] - sk.x[i], sk.y[c] - sk.y[i], sk.z[c] - sk.z[i]) : [0, 1, 0];
    } else {
      const dx = sk.x[i] - sk.x[p];
      const dy = sk.y[i] - sk.y[p];
      const dz = sk.z[i] - sk.z[p];
      segLen[i] = Math.hypot(dx, dy, dz);
      dirIn[i] = segLen[i] > 1e-6 ? [dx / segLen[i], dy / segLen[i], dz / segLen[i]] : dirIn[p];
    }
  }
  for (let i = 0; i < n; i++) {
    let best = -1;
    let bestScore = -1;
    for (const c of children[i]) {
      const score = sk.radius[c] * (0.55 + 0.45 * dot(dirIn[i], dirIn[c]));
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    mainChild[i] = best;
  }

  // Precompute tangent at each node & detect major fork saddles
  const tan: V3[] = new Array(n);
  const forkPlane: (V3 | null)[] = new Array(n).fill(null);
  const forkStrength = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const mc = mainChild[i];
    tan[i] =
      sk.parent[i] >= 0 && mc >= 0
        ? norm(dirIn[i][0] + dirIn[mc][0], dirIn[i][1] + dirIn[mc][1], dirIn[i][2] + dirIn[mc][2])
        : dirIn[i];

    // Check if this node has a codominant lateral fork
    if (mc >= 0 && children[i].length >= 2) {
      let bigLat = -1;
      for (const c of children[i]) {
        if (c !== mc && (bigLat < 0 || sk.radius[c] > sk.radius[bigLat])) bigLat = c;
      }
      if (bigLat >= 0 && sk.radius[bigLat] >= 0.34 * sk.radius[i]) {
        const sep = norm(dirIn[bigLat][0] - dirIn[mc][0], dirIn[bigLat][1] - dirIn[mc][1], dirIn[bigLat][2] - dirIn[mc][2]);
        forkPlane[i] = sep;
        forkStrength[i] = clamp((sk.radius[bigLat] / sk.radius[i] - 0.3) / 0.55, 0, 1);
      }
    }
  }

  // Estimate per-node ambient sky AO without falsely blackening open trunks below crownBase
  const nodeSky = new Float32Array(n).fill(0.55);
  const hasSv = Boolean(tree.nodeSunVis4 && tree.nodeSunVis4.length >= n * 4);
  const crownSpan = Math.max(1.0, tree.height - tree.crownBase);
  for (let i = 0; i < n; i++) {
    const inCrown = clamp((sk.y[i] - tree.crownBase) / crownSpan, 0, 1);
    const rFrac = clamp(Math.hypot(sk.x[i], sk.z[i]) / Math.max(0.5, tree.crownRadius), 0, 1);
    const belowCrownOpen = clamp(0.84 - 0.14 * (1 - clamp(sk.y[i] / Math.max(0.8, tree.crownBase), 0, 1)), 0.68, 0.88);
    const crownOcc = clamp(0.14 + 0.42 * inCrown + 0.44 * rFrac, 0.06, 1.0);
    const geomOcc = sk.y[i] < tree.crownBase ? belowCrownOpen : crownOcc;
    if (hasSv) {
      const o4 = i * 4;
      const svAvg = 0.25 * (tree.nodeSunVis4[o4] + tree.nodeSunVis4[o4 + 1] + tree.nodeSunVis4[o4 + 2] + tree.nodeSunVis4[o4 + 3]);
      const wG = sk.y[i] < tree.crownBase ? 0.50 : 0.25;
      nodeSky[i] = clamp(wG * geomOcc + (1 - wG) * svAvg, sk.y[i] < tree.crownBase ? 0.22 : 0.04, 1.0);
    } else {
      nodeSky[i] = geomOcc;
    }
  }

  // Output dynamic buffers
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const woodMeta: number[] = [];
  const limbAttr: number[] = [];
  const sunVisAttr: number[] = [];
  const tanAttr: number[] = [];
  const idx: number[] = [];

  const pushV = (
    p: V3,
    nVec: V3,
    uVal: number,
    vVal: number,
    sky: number,
    order: number,
    rad: number,
    own: number,
    limb: V3,
    sunVis: readonly [number, number, number, number],
    tanVec: V3,
    crotch: number,
  ): number => {
    const k = pos.length / 3;
    const nn = norm(nVec[0], nVec[1], nVec[2]);
    const td = dot(tanVec, nn);
    let tx = tanVec[0] - nn[0] * td;
    let ty = tanVec[1] - nn[1] * td;
    let tz = tanVec[2] - nn[2] * td;
    const tl = Math.hypot(tx, ty, tz);
    if (tl > 1e-6) {
      tx /= tl;
      ty /= tl;
      tz /= tl;
    } else {
      const fb = basis(nn)[0];
      tx = fb[0];
      ty = fb[1];
      tz = fb[2];
    }
    pos.push(p[0], p[1], p[2]);
    nrm.push(nn[0], nn[1], nn[2]);
    uv.push(uVal, vVal);
    woodMeta.push(sky, order, rad, own);
    limbAttr.push(limb[0], limb[1], limb[2]);
    sunVisAttr.push(sunVis[0], sunVis[1], sunVis[2], sunVis[3]);
    tanAttr.push(tx, ty, tz, clamp(crotch, 0, 1));
    return k;
  };

  const nodeSv = (nodeIdx: number): [number, number, number, number] => {
    const o4 = nodeIdx * 4;
    if (tree.nodeSunVis4 && o4 + 3 < tree.nodeSunVis4.length) {
      return [
        tree.nodeSunVis4[o4],
        tree.nodeSunVis4[o4 + 1],
        tree.nodeSunVis4[o4 + 2],
        tree.nodeSunVis4[o4 + 3],
      ];
    }
    const s = nodeSky[nodeIdx] ?? 0.55;
    return [s, s, s, s];
  };

  const stitch = (ringA: number, nA: number, ringB: number, nB: number) => {
    // Rings have (n + 1) vertices so UV seam s = 0 and s = n meet seamlessly
    let i = 0;
    let j = 0;
    while (i < nA || j < nB) {
      if (j >= nB || (i < nA && (i + 1) / nA <= (j + 1) / nB)) {
        idx.push(ringA + i, ringB + j, ringA + i + 1);
        i++;
      } else {
        idx.push(ringA + i, ringB + j, ringB + j + 1);
        j++;
      }
    }
  };

  const rTrunk = Math.max(0.02, sk.radius[0]);
  const rBole = Math.max(0.02, tree.trunkRadius > 0 ? tree.trunkRadius : rTrunk);
  const flare = tree.dna.rootFlare;
  const flareH = clamp(0.16 + 0.65 * rBole, 0.18, 0.50);
  const tileW = Math.max(0.18, (options?.barkTileCm?.[0] ?? 65) / 100);
  const tileH = Math.max(0.18, (options?.barkTileCm?.[1] ?? 65) / 100);

  // Align primary buttress flutes to lowest primary boughs (`Order 1`) for authentic vascular load-path flow
  const lowPrimaries: { ang: number; y: number; r: number }[] = [];
  for (let i = 1; i < n; i++) {
    const p = sk.parent[i];
    if (p >= 0 && sk.order[p] === 0 && sk.order[i] === 1 && tree.nodeState[i] === 1) {
      lowPrimaries.push({ ang: Math.atan2(sk.z[i], sk.x[i]), y: sk.y[i], r: sk.radius[i] });
    }
  }
  lowPrimaries.sort((a, b) => a.y - b.y || b.r - a.r);

  const buttCount = 4 + Math.floor(hash01(tree.seed, 19) * 3) + Math.round(2 * flare);
  const buttLobes: { angle: number; amp: number }[] = [];
  const usedAngles: number[] = [];
  for (const lp of lowPrimaries) {
    if (buttLobes.length >= Math.min(4, buttCount)) break;
    const tooClose = usedAngles.some((ua) => Math.abs(Math.atan2(Math.sin(lp.ang - ua), Math.cos(lp.ang - ua))) < 0.55);
    if (!tooClose) {
      usedAngles.push(lp.ang);
      buttLobes.push({
        angle: lp.ang + (hash01(tree.seed + buttLobes.length, 23) - 0.5) * 0.22,
        amp: 0.65 + 0.35 * hash01(tree.seed + buttLobes.length, 47),
      });
    }
  }
  for (let b = buttLobes.length; b < buttCount; b++) {
    let bestAng = ((b + (hash01(tree.seed + b, 31) - 0.5) * 0.5) * Math.PI * 2) / buttCount;
    let bestSep = -1;
    for (let cand = 0; cand < 8; cand++) {
      const a = ((cand + hash01(tree.seed + b * 7 + cand, 37) * 0.7) * Math.PI * 2) / 8;
      const minSep =
        usedAngles.length === 0
          ? 2
          : Math.min(...usedAngles.map((ua) => Math.abs(Math.atan2(Math.sin(a - ua), Math.cos(a - ua)))));
      if (minSep > bestSep) {
        bestSep = minSep;
        bestAng = a;
      }
    }
    usedAngles.push(bestAng);
    buttLobes.push({
      angle: bestAng,
      amp: 0.42 + 0.52 * hash01(tree.seed + b, 47),
    });
  }
  const buttSigma = ((Math.PI * 2) / buttCount) * 0.22;

  const evalButtress = (worldAng: number, y: number): [number, number, number] => {
    if (y > flareH * 2.2 || flare <= 0.02 || rBole < 0.04) return [1, 0, 1];
    let lobe = 0;
    let dLobe = 0;
    for (let b = 0; b < buttLobes.length; b++) {
      let d = worldAng - buttLobes[b].angle;
      d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
      const g = buttLobes[b].amp * Math.exp(-0.5 * (d / buttSigma) ** 2);
      lobe += g;
      dLobe += (-g * d) / (buttSigma * buttSigma);
    }
    const env = (0.10 + 0.24 * flare) * Math.exp(-Math.max(0, y) / (0.58 * flareH));
    const fluteDelta = Math.max(-0.10, lobe - 0.26);
    const grooveAo = clamp(1 - env * clamp(0.26 - lobe, 0, 0.30) * 1.6, 0.55, 1);
    return [1 + env * fluteDelta, env * dLobe, grooveAo];
  };

  // Trace every chain starting from root or lateral child
  for (let start = 0; start < n; start++) {
    const pStart = sk.parent[start];
    if (pStart >= 0 && mainChild[pStart] === start) continue;

    const chain: number[] = [];
    let cur = start;
    if (pStart < 0) {
      cur = mainChild[start];
      if (cur < 0) continue;
    }
    while (cur >= 0) {
      chain.push(cur);
      cur = mainChild[cur];
    }
    if (chain.length === 0) continue;

    const isRootStem = pStart < 0;
    const own = hash01(chain[0], tree.seed * 17 + 9);
    const parentNode = isRootStem ? start : pStart;
    const isDeadStub = tree.nodeState[chain[chain.length - 1]] === 2;
    const chainRefR = isRootStem ? rTrunk : sk.radius[chain[0]];
    const chainUScale = Math.max(1, Math.round((2 * Math.PI * Math.max(0.02, chainRefR)) / tileW));

    let [uVec, wVec] = basis(dirIn[chain[0]]);
    let lastRing = -1;
    let lastSides = 0;
    let lastCenter: V3 = [sk.x[parentNode], sk.y[parentNode], sk.z[parentNode]];
    let lastDir: V3 = dirIn[chain[0]];
    let lastR = sk.radius[parentNode];
    let lastV = sk.along[parentNode] / tileH;
    let lastLimb: V3 = [sk.x[sk.limb[parentNode]], sk.y[sk.limb[parentNode]], sk.z[sk.limb[parentNode]]];
    let lastSv: [number, number, number, number] = nodeSv(parentNode);

    const emitRing = (
      c: V3,
      d: V3,
      r: number,
      gSlope: number,
      vCoord: number,
      sky: number,
      order: number,
      limb: V3,
      sv: [number, number, number, number],
      swellPlane: V3 | null,
      swellAmt: number,
      isFootZone: boolean,
      crotch = 0,
      weldCenter: V3 | null = null,
      weldAxis: V3 | null = null,
      weldBlend = 0,
    ) => {
      // Parallel-transport frame to avoid bark twist
      const proj = dot(uVec, d);
      const ux = uVec[0] - d[0] * proj;
      const uy = uVec[1] - d[1] * proj;
      const uz = uVec[2] - d[2] * proj;
      if (Math.hypot(ux, uy, uz) < 0.25) {
        [uVec, wVec] = basis(d);
      } else {
        uVec = norm(ux, uy, uz);
        wVec = cross(d, uVec);
      }

      const sides = sidesForRadius(r, rTrunk, detailScale) + (isFootZone && rTrunk >= 0.08 ? 6 : 0);
      const uScale = chainUScale;

      let firstV = -1;
      for (let s = 0; s <= sides; s++) {
        const frac = s / sides;
        const a = frac * Math.PI * 2;
        const cs = Math.cos(a);
        const sn = Math.sin(a);
        const ex = uVec[0] * cs + wVec[0] * sn;
        const ey = uVec[1] * cs + wVec[1] * sn;
        const ez = uVec[2] * cs + wVec[2] * sn;

        let mult = 1.0;
        let dMult = 0;
        let gAo = 1.0;
        if (isFootZone) {
          const wAng = Math.atan2(ez, ex);
          const [bm, bd, ga] = evalButtress(wAng, c[1]);
          mult *= bm;
          dMult += bd;
          gAo = ga;
        }
        if (swellPlane && swellAmt > 0.01) {
          const pDot = ex * swellPlane[0] + ey * swellPlane[1] + ez * swellPlane[2];
          mult *= 1 + 0.34 * swellAmt * (pDot * pDot);
        }

        const rx = ex * r * mult;
        const ry = ey * r * mult;
        const rz = ez * r * mult;
        const vxW = c[0] + rx;
        const vyW = c[1] + ry;
        const vzW = c[2] + rz;

        const tx = -uVec[0] * sn + wVec[0] * cs;
        const ty = -uVec[1] * sn + wVec[1] * cs;
        const tz = -uVec[2] * sn + wVec[2] * cs;
        let rn = norm(
          ex - tx * (dMult / Math.max(0.2, mult)) - d[0] * gSlope,
          ey - ty * (dMult / Math.max(0.2, mult)) - d[1] * gSlope,
          ez - tz * (dMult / Math.max(0.2, mult)) - d[2] * gSlope,
        );
        if (weldCenter && weldAxis && weldBlend > 1e-3) {
          const wx = vxW - weldCenter[0];
          const wy = vyW - weldCenter[1];
          const wz = vzW - weldCenter[2];
          const pProj = wx * weldAxis[0] + wy * weldAxis[1] + wz * weldAxis[2];
          const pn = norm(wx - weldAxis[0] * pProj, wy - weldAxis[1] * pProj, wz - weldAxis[2] * pProj);
          rn = [
            rn[0] * (1 - weldBlend) + pn[0] * weldBlend,
            rn[1] * (1 - weldBlend) + pn[1] * weldBlend,
            rn[2] * (1 - weldBlend) + pn[2] * weldBlend,
          ];
        }

        const vid = pushV(
          [vxW, vyW, vzW],
          rn,
          frac * uScale,
          vCoord,
          sky * gAo,
          order,
          r,
          own,
          limb,
          sv,
          [tx, ty, tz],
          crotch,
        );
        if (firstV < 0) firstV = vid;
      }

      if (lastRing >= 0) stitch(lastRing, lastSides, firstV, sides);
      lastRing = firstV;
      lastSides = sides;
      lastCenter = c;
      lastDir = d;
      lastR = r;
      lastV = vCoord;
      lastLimb = limb;
      lastSv = sv;
    };

    let chainV = sk.along[parentNode] / tileH;
    for (let ci = 0; ci < chain.length; ci++) {
      const node = chain[ci];
      const p = sk.parent[node];
      const lateral = ci === 0 && !isRootStem;

      let aPos: V3 = [sk.x[p], sk.y[p], sk.z[p]];
      const bPos: V3 = [sk.x[node], sk.y[node], sk.z[node]];
      let ta = tan[p];
      const tb = tan[node];

      let r0 = lateral ? sk.radius[node] : sk.radius[p];
      const r1 = sk.radius[node];
      let back = 0;
      let collarAmp = 0;
      let startK = ci === 0 ? 0 : 1;
      let forkCrotchBase = 0;
      const limbAnchor: V3 = [sk.x[sk.limb[node]], sk.y[sk.limb[node]], sk.z[sk.limb[node]]];
      const svP = nodeSv(p);
      const svN = nodeSv(node);

      if (lateral) {
        const forkShare = clamp((r1 / Math.max(1e-4, sk.radius[p]) - 0.32) / 0.52, 0, 1);
        const rvx = bPos[0] - aPos[0];
        const rvy = bPos[1] - aPos[1];
        const rvz = bPos[2] - aPos[2];
        const rawLen = Math.max(1e-4, Math.hypot(rvx, rvy, rvz));
        const rawDir: V3 = [rvx / rawLen, rvy / rawLen, rvz / rawLen];
        if (r1 >= 0.008 && forkShare < 0.75 && rawLen > 1.8 * r1) {
          // Subordinate/mid lateral emergence right at the parent bark wall with explicit welded Y-saddle skirt
          const pCenter: V3 = [sk.x[p], sk.y[p], sk.z[p]];
          const cosTh = clamp(dot(tan[p], rawDir), -0.90, 0.90);
          const sinTh = Math.sqrt(Math.max(0.16, 1 - cosTh * cosTh));
          const sSurf = Math.min(rawLen * 0.48, (sk.radius[p] * 0.78) / sinTh);
          const sAnchor = Math.max(0, sSurf - 0.55 * r1);
          aPos = [
            pCenter[0] + rawDir[0] * sAnchor,
            pCenter[1] + rawDir[1] * sAnchor,
            pCenter[2] + rawDir[2] * sAnchor,
          ];
          const remLen = rawLen - sAnchor;
          const vRatioSk = clamp(chainUScale / Math.max(0.25, (2 * Math.PI * Math.max(0.025, r1)) / tileW), 0.55, 1.85);
          if (remLen > 1.4 * r1) {
            const skirtDir = norm(rawDir[0] + tan[p][0] * 0.35, rawDir[1] + tan[p][1] * 0.35, rawDir[2] + tan[p][2] * 0.35);
            const skirtR = r1 * (isDeadStub ? 1.55 : 1.34 + 0.22 * (1 - forkShare));
            const vSkirt = chainV - (Math.min(0.65 * r1, sAnchor * 0.5) / tileH) * vRatioSk;
            emitRing(
              aPos,
              skirtDir,
              skirtR,
              -0.25,
              vSkirt,
              nodeSky[p] * 0.80,
              sk.order[node],
              limbAnchor,
              svP,
              tan[p],
              0.65,
              false,
              0.85,
              pCenter,
              tan[p],
              0.58,
            );
            const collarStep = Math.min(remLen * 0.34, 0.95 * r1);
            const cPos: V3 = [
              aPos[0] + rawDir[0] * collarStep,
              aPos[1] + rawDir[1] * collarStep,
              aPos[2] + rawDir[2] * collarStep,
            ];
            const ridgeDir = norm(rawDir[0] * 0.72 + tb[0] * 0.28, rawDir[1] * 0.72 + tb[1] * 0.28, rawDir[2] * 0.72 + tb[2] * 0.28);
            const ridgeR = r1 * (1.14 + 0.08 * (1 - forkShare));
            chainV += (collarStep / tileH) * vRatioSk;
            emitRing(
              cPos,
              ridgeDir,
              ridgeR,
              -0.12,
              chainV,
              nodeSky[p] * 0.92,
              sk.order[node],
              limbAnchor,
              svP,
              null,
              0,
              false,
              0.45,
              pCenter,
              tan[p],
              0.24,
            );
            aPos = cPos;
            ta = ridgeDir;
            r0 = ridgeR;
            startK = 1;
            forkCrotchBase = 0.25;
          } else {
            ta = norm(rawDir[0] + tan[p][0] * 0.45, rawDir[1] + tan[p][1] * 0.45, rawDir[2] + tan[p][2] * 0.45);
            collarAmp = 0.46;
            forkCrotchBase = 0.60;
          }
        } else {
          back = forkShare * Math.min(sk.radius[p] * 0.75, segLen[p] * 0.5 || sk.radius[p]);
          if (back > 0) {
            aPos = [aPos[0] - tan[p][0] * back, aPos[1] - tan[p][1] * back, aPos[2] - tan[p][2] * back];
          }
          const chord = norm(bPos[0] - aPos[0], bPos[1] - aPos[1], bPos[2] - aPos[2]);
          ta = norm(
            chord[0] + tan[p][0] * (0.45 + 1.2 * forkShare),
            chord[1] + tan[p][1] * (0.45 + 1.2 * forkShare),
            chord[2] + tan[p][2] * (0.45 + 1.2 * forkShare),
          );
          collarAmp = r1 >= 0.010 ? 0.48 * (1 - 0.72 * forkShare) : 0.16;
          if (isDeadStub) collarAmp *= 1.35;
          forkCrotchBase = forkShare >= 0.75 ? 0.65 : collarAmp;
        }
      }

      if (isRootStem && ci === 0) {
        const gY = options?.groundHeightAt ? options.groundHeightAt(aPos[0], aPos[2]) : 0;
        const deep = 0.25 + 0.7 * r0;
        const footPos: V3 = [aPos[0] - ta[0] * deep, Math.min(aPos[1], gY) - deep * 0.9, aPos[2] - ta[2] * deep];
        emitRing(footPos, ta, r0 * 1.18, 0, -deep / tileH, nodeSky[p], 0, lastLimb, nodeSv(p), null, 0, true, 0.2);
        chainV = 0;
      }

      const chordLen = Math.max(1e-4, Math.hypot(bPos[0] - aPos[0], bPos[1] - aPos[1], bPos[2] - aPos[2]));
      const turnAng = Math.acos(clamp(dot(ta, tb), -1, 1));
      const maxSteps = r1 >= 0.04 ? 5 : r1 >= 0.015 ? 3 : 2;
      const steps = clamp(Math.ceil(turnAng / (14 * DEG)), 1, maxSteps);

      const gSlope = (r1 - r0) / chordLen;
      // Shorten Hermite tangents at sharp bends so sympodial knee-bends keep woody angularity
      const kneeScale = 1 - Math.max(0, Math.min(1, (turnAng - 0.28) / 0.85)) * (0.32 + 0.26 * tree.dna.gnarl);
      const tanLen = chordLen * clamp(0.95 * kneeScale, 0.38, 0.95);
      const stepAlong = chordLen / steps;

      for (let k = startK; k <= steps; k++) {
        const t = k / steps;
        const t2 = t * t;
        const t3 = t2 * t;
        const h00 = 2 * t3 - 3 * t2 + 1;
        const h10 = t3 - 2 * t2 + t;
        const h01 = -2 * t3 + 3 * t2;
        const h11 = t3 - t2;

        const px = h00 * aPos[0] + h10 * tanLen * ta[0] + h01 * bPos[0] + h11 * tanLen * tb[0];
        const py = h00 * aPos[1] + h10 * tanLen * ta[1] + h01 * bPos[1] + h11 * tanLen * tb[1];
        const pz = h00 * aPos[2] + h10 * tanLen * ta[2] + h01 * bPos[2] + h11 * tanLen * tb[2];

        const d00 = 6 * t2 - 6 * t;
        const d10 = 3 * t2 - 4 * t + 1;
        const d01 = -6 * t2 + 6 * t;
        const d11 = 3 * t2 - 2 * t;
        const dvx = d00 * aPos[0] + d10 * tanLen * ta[0] + d01 * bPos[0] + d11 * tanLen * tb[0];
        const dvy = d00 * aPos[1] + d10 * tanLen * ta[1] + d01 * bPos[1] + d11 * tanLen * tb[1];
        const dvz = d00 * aPos[2] + d10 * tanLen * ta[2] + d01 * bPos[2] + d11 * tanLen * tb[2];
        const d = norm(dvx, dvy, dvz);

        let r = r0 + (r1 - r0) * t;
        if (collarAmp > 0) {
          r *= 1 + collarAmp * Math.exp(-(t * chordLen) / Math.max(0.015, 1.15 * r1));
        }

        const vAspectScale = clamp(chainUScale / Math.max(0.25, (2 * Math.PI * Math.max(0.025, r)) / tileW), 0.55, 1.85);
        if (k > 0) chainV += (stepAlong / tileH) * vAspectScale;
        const sky = nodeSky[p] + (nodeSky[node] - nodeSky[p]) * t;
        const sv: [number, number, number, number] = [
          svP[0] + (svN[0] - svP[0]) * t,
          svP[1] + (svN[1] - svP[1]) * t,
          svP[2] + (svN[2] - svP[2]) * t,
          svP[3] + (svN[3] - svP[3]) * t,
        ];
        const swellPlane = t > 0.55 ? forkPlane[node] : forkPlane[p];
        const swellAmt = t > 0.55 ? forkStrength[node] * ((t - 0.55) / 0.45) : forkStrength[p] * (1 - t);
        const footZone = isRootStem && py < flareH * 2.2;
        const crotch = t > 0.55 ? forkStrength[node] * 0.55 * ((t - 0.55) / 0.45) : forkCrotchBase * (1 - t);

        emitRing([px, py, pz], d, r, gSlope, chainV, sky, sk.order[node], limbAnchor, sv, swellPlane, swellAmt, footZone, crotch);
      }
    }

    // Close tube tip cleanly (blunt weathered heartwood cap for self-pruned callus stubs)
    if (lastRing >= 0) {
      const capDist = isDeadStub ? lastR * 0.18 : lastR * 0.65;
      const tipPos: V3 = [
        lastCenter[0] + lastDir[0] * capDist,
        lastCenter[1] + lastDir[1] * capDist,
        lastCenter[2] + lastDir[2] * capDist,
      ];
      const ownTip = isDeadStub ? -own - 0.1 : own;
      const tipTan = basis(lastDir)[0];
      const apex = pushV(
        tipPos,
        lastDir,
        0.5,
        lastV + capDist / tileH,
        isDeadStub ? 0.42 : 0.9,
        sk.order[chain[chain.length - 1]],
        0.001,
        ownTip,
        lastLimb,
        lastSv,
        tipTan,
        0,
      );
      for (let s = 0; s < lastSides; s++) {
        idx.push(lastRing + s, apex, lastRing + s + 1);
      }
    }
  }

  // Radiating surface roots around mature trunk collars
  if (flare > 0.12 && rBole >= 0.07) {
    const rootCount = Math.min(buttLobes.length, Math.max(3, Math.round(3 + 3 * flare)));
    const rootOrder = 0;
    const rootLimb: V3 = [0, 0, 0];
    const rootSv: [number, number, number, number] = [0.35, 0.35, 0.35, 0.35];
    const stations = [0, 0.24, 0.52, 0.8, 1.0];
    const rootSides = 8;

    for (let ri = 0; ri < rootCount; ri++) {
      const lb = buttLobes[ri];
      const rBase = clamp(rBole * (0.20 + 0.10 * lb.amp) * (0.8 + 0.25 * flare), 0.02, 0.38 * rBole);
      const rTip = Math.max(0.012, rBase * 0.22);
      const reach = rBole * (1.20 + 1.25 * flare) * (0.8 + 0.35 * lb.amp);
      const wiggle = (hash01(tree.seed + ri, 73) - 0.5) * 0.28;
      const pts: V3[] = stations.map((t, k) => {
        const dist = 0.24 * rBole + (reach - 0.24 * rBole) * t;
        const az = lb.angle + wiggle * Math.sin(Math.PI * t);
        const rx = dist * Math.cos(az);
        const rz = dist * Math.sin(az);
        const gY = options?.groundHeightAt ? options.groundHeightAt(rx, rz) : 0;
        const rk = rBase * Math.pow(1 - 0.65 * t, 1.15);
        const yOff = k === 0 ? 0.06 * rBole : k === 1 ? -0.08 * rk : k === 2 ? -0.18 * rk : k === 3 ? -0.32 * rk : -0.45 - 0.35 * rBase;
        return [rx, gY + yOff, rz];
      });

      let lastRIdx = -1;
      let [ru, rw] = basis([1, 0, 0]);
      for (let k = 0; k < pts.length; k++) {
        const pPrev = pts[Math.max(0, k - 1)];
        const pNext = pts[Math.min(pts.length - 1, k + 1)];
        const d = norm(pNext[0] - pPrev[0], pNext[1] - pPrev[1], pNext[2] - pPrev[2]);
        const proj = dot(ru, d);
        const rxU = ru[0] - d[0] * proj;
        const ryU = ru[1] - d[1] * proj;
        const rzU = ru[2] - d[2] * proj;
        if (Math.hypot(rxU, ryU, rzU) < 0.25) {
          [ru, rw] = basis(d);
        } else {
          ru = norm(rxU, ryU, rzU);
          rw = cross(d, ru);
        }

        const rk = k === pts.length - 1 ? rTip : Math.max(rTip, rBase * Math.pow(1 - 0.65 * stations[k], 1.15));
        let firstV = -1;
        for (let s = 0; s <= rootSides; s++) {
          const frac = s / rootSides;
          const a = frac * Math.PI * 2;
          const cs = Math.cos(a);
          const sn = Math.sin(a);
          const squash = k >= 1 && k <= 3 ? 0.72 : 0.86;
          const ex = ru[0] * cs * squash + rw[0] * sn;
          const ey = ru[1] * cs * squash + rw[1] * sn;
          const ez = ru[2] * cs * squash + rw[2] * sn;
          const txR = -ru[0] * sn * squash + rw[0] * cs;
          const tyR = -ru[1] * sn * squash + rw[1] * cs;
          const tzR = -ru[2] * sn * squash + rw[2] * cs;
          const vid = pushV(
            [pts[k][0] + ex * rk, pts[k][1] + ey * rk, pts[k][2] + ez * rk],
            [ex, ey, ez],
            frac,
            (-stations[k] * reach) / tileH,
            0.25,
            rootOrder,
            rk,
            0.35,
            rootLimb,
            rootSv,
            [txR, tyR, tzR],
            k === 0 ? 0.55 : 0.15,
          );
          if (firstV < 0) firstV = vid;
        }
        if (lastRIdx >= 0) stitch(lastRIdx, rootSides, firstV, rootSides);
        lastRIdx = firstV;
      }
    }
  }

  return {
    position: new Float32Array(pos),
    normal: new Float32Array(nrm),
    uv: new Float32Array(uv),
    aWoodMeta: new Float32Array(woodMeta),
    aLimb: new Float32Array(limbAttr),
    aSunVis4: new Float32Array(sunVisAttr),
    aTangent: new Float32Array(tanAttr),
    index: new Uint32Array(idx),
    vertexCount: pos.length / 3,
    triangleCount: idx.length / 3,
  };
}
