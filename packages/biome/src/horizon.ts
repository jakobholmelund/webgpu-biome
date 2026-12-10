// Seamless 5.5 km distant horizon terrain skirt + outer sea continuation ring.
// Inner perimeter ring stitches identically to `sampleSubstrateCpu` at `±half`, then expands
// out to `5500 m` via `evalHorizonTerrainHeight` with prebaked ridge AO, snowline, and aerial perspective.

import * as THREE from "three/webgpu";
import {
  Discard,
  Fn,
  attribute,
  cameraPosition,
  clamp,
  cos,
  dot,
  float,
  length,
  max,
  mix,
  normalWorld,
  normalize,
  positionWorld,
  pow,
  sin,
  smoothstep,
  texture,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { type Atmosphere } from "webgpu-trees";
import {
  type SubstrateGrid,
  type TerrainShape,
  evalHorizonTerrainHeight,
  sampleSubstrateCpu,
} from "./substrate.ts";
import { type WaterConfig } from "./water.ts";

export interface BiomeHorizon {
  readonly object: THREE.Group;
  readonly treeCount: number;
  update(
    sun: THREE.Vector3,
    sunTint: THREE.Vector3,
    shadeTint: THREE.Vector3,
    snow: number,
    autumnTurn: number,
  ): void;
  dispose(): void;
}

const SEA_SHAPES = new Set<TerrainShape>(["coastal-dunes", "palm-lagoon", "karst-gorge"]);

function hashH(seed: number): number {
  let x = (Math.imul(seed | 0, 1597334677) ^ 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 2246822519) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 3266489917) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

/**
 * Procedural 512x128 RGBA8 horizon forest-clump atlas (4 habits x 128px with 10-texel transparent
 * horizontal guard borders to prevent mipmap column bleed):
 *   0 = multi-stem conifer grove, 1 = wide pine/umbrella clump with understory skirt,
 *   2 = billowing multi-crown broadleaf copse, 3 = coastal palm grove cluster.
 */
function makeHorizonTreeAtlas(): THREE.DataTexture {
  const W = 512;
  const H = 128;
  const cell = 128;
  const data = new Uint8Array(W * H * 4);

  const blobCov = (u: number, v: number, cx: number, cy: number, rx: number, ry: number, seed: number): number => {
    const dx = (u - cx) / rx;
    const dy = (v - cy) / ry;
    const scallop =
      0.11 * Math.sin(Math.atan2(dy, dx) * 5.0 + seed) +
      0.06 * Math.cos(u * 21 + v * 19 + seed * 1.7);
    const d = Math.hypot(dx, dy) - scallop;
    return d < 1.0 ? Math.min(1, (1 - d) * 8) : 0;
  };

  for (let py = 0; py < H; py++) {
    const v = 1 - (py + 0.5) / H; // 0 at base, 1 at top
    for (let px = 0; px < W; px++) {
      const col = Math.floor(px / cell);
      const u = ((px % cell) + 0.5) / cell * 2 - 1; // -1..1
      let cov = 0;
      let shade = 0.62;
      let isTrunk = 0;

      // Hard horizontal transparent padding so linear/mip filtering never bleeds neighbour columns.
      if (Math.abs(u) <= 0.84) {
        if (col === 0) {
          // Layered multi-spire conifer grove (broad overlapping skirts down to ground).
          const spires: [number, number, number, number][] = [
            [0.0, 0.08, 0.96, 0.56],
            [-0.4, 0.04, 0.8, 0.44],
            [0.42, 0.04, 0.76, 0.42],
          ];
          for (const [cx, y0, y1, hw] of spires) {
            if (v >= y0 && v <= y1) {
              const t = (v - y0) / (y1 - y0);
              const tierWave = 0.78 + 0.22 * Math.sin(t * 22.0 + cx * 5);
              const coneW = (1 - t * 0.88) * hw * tierWave;
              const n = 0.09 * Math.sin(u * 24 + v * 21) * Math.cos(v * 33 - u * 15);
              const edge = coneW + n - Math.abs(u - cx);
              if (edge > 0) {
                const c = Math.min(1, edge * 14);
                if (c > cov) {
                  cov = c;
                  shade = 0.36 + 0.64 * clamp01(0.25 + t * 0.68 + (u - cx) * 0.14);
                }
              }
            }
          }
        } else if (col === 1) {
          // Wide umbrella / shelterbelt pine stand with low shrubby skirt (never tall naked poles).
          const domes: [number, number, number, number, number][] = [
            [-0.36, 0.48, 0.42, 0.24, 1.1],
            [0.34, 0.52, 0.42, 0.25, 2.3],
            [0.0, 0.66, 0.48, 0.28, 0.4],
            [0.0, 0.24, 0.72, 0.24, 3.2],
          ];
          for (const [cx, cy, rx, ry, seed] of domes) {
            const c = blobCov(u, v, cx, cy, rx, ry, seed);
            if (c > cov) {
              cov = c;
              shade = 0.38 + 0.62 * clamp01(0.32 + (v - (cy - ry)) / (2 * ry) * 0.85 - (u - cx) * 0.12);
            }
          }
          if (v < 0.55 && v > 0.06 && (Math.abs(u - 0.06) < 0.075 || Math.abs(u + 0.24) < 0.07)) {
            cov = Math.max(cov, 0.9);
            if (cov < 0.92) {
              shade = 0.34;
              isTrunk = 1;
            }
          }
        } else if (col === 2) {
          // Billowing multi-crown broadleaf copse grounded to v = 0.05.
          const crowns: [number, number, number, number, number][] = [
            [-0.38, 0.36, 0.4, 0.32, 0.7],
            [0.38, 0.38, 0.4, 0.32, 2.1],
            [0.0, 0.54, 0.52, 0.4, 3.5],
          ];
          for (const [cx, cy, rx, ry, seed] of crowns) {
            const c = blobCov(u, v, cx, cy, rx, ry, seed);
            if (c > cov) {
              cov = c;
              shade = 0.38 + 0.62 * clamp01(0.28 + (v - (cy - ry)) / (2 * ry) * 0.88 + (u - cx) * 0.12);
            }
          }
        } else {
          // Multi-palm coastal cluster (tall crown + shorter companion palm + lush frond base).
          const palms: [number, number, number, number][] = [
            [-0.12, 0.76, 0.48, 0.05],
            [0.32, 0.56, 0.38, -0.04],
          ];
          for (const [px0, pyTop, rFrond, bend] of palms) {
            const stemX = px0 + Math.sin(v * 2.5) * bend;
            if (v < pyTop && Math.abs(u - stemX) < 0.045) {
              cov = Math.max(cov, 0.95);
              shade = 0.36;
              isTrunk = 1;
            }
            const rx = u - (px0 + Math.sin(pyTop * 2.5) * bend);
            const ry = v - (pyTop - 0.02);
            const ang = Math.atan2(ry, rx);
            const rad = Math.hypot(rx, ry * 1.15);
            const rays = 0.55 + 0.38 * Math.pow(Math.max(0, Math.cos(ang * 4.5 + 0.4)), 1.5);
            if (rad < rays * rFrond && v > pyTop - 0.28) {
              const tipFade = Math.max(0, 1 - rad / (rays * rFrond));
              const c = Math.min(1, tipFade * 5.5);
              if (c > cov) {
                cov = c;
                shade = 0.52 + 0.5 * clamp01(0.4 + (v - (pyTop - 0.2)) * 2.2);
                isTrunk = 0;
              }
            }
          }
          const baseScrub = blobCov(u, v, 0.0, 0.16, 0.65, 0.16, 4.1);
          if (baseScrub > cov) {
            cov = baseScrub;
            shade = 0.38 + 0.35 * v;
            isTrunk = 0;
          }
        }
      }

      const off = (py * W + px) * 4;
      const tone = Math.round(clamp01(shade) * 255);
      data[off] = tone;
      data[off + 1] = isTrunk ? Math.round(tone * 0.75) : tone;
      data[off + 2] = isTrunk ? Math.round(tone * 0.58) : tone;
      data[off + 3] = Math.round(clamp01(cov) * 255);
    }
  }

  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function buildSquareSkirtGeometry(
  rings: number,
  segsPerSide: number,
  half: number,
  outerRadius: number,
  evalY: (x: number, z: number, ringIdx: number) => number,
): THREE.BufferGeometry {
  const ringVerts = segsPerSide * 4;
  const totalVerts = (rings + 1) * ringVerts;
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvArr = new Float32Array(totalVerts * 2);
  const metaArr = new Float32Array(totalVerts * 4);

  const sideUnit = (idx: number): [number, number] => {
    const side = Math.floor(idx / segsPerSide);
    const t = (idx % segsPerSide) / segsPerSide;
    const s = -1 + 2 * t;
    if (side === 0) return [s, -1]; // North edge (-z): -1 -> +1
    if (side === 1) return [1, s]; // East edge (+x): -1 -> +1
    if (side === 2) return [-s, 1]; // South edge (+z): +1 -> -1
    return [-1, -s]; // West edge (-x): +1 -> -1
  };

  for (let r = 0; r <= rings; r++) {
    const f = r / rings;
    // Exponential radial stretch keeps inner transition dense (~6 m) while reaching 5.5 km.
    const distScale = half + (outerRadius - half) * Math.pow(f, 2.55);
    const circularMix = clamp01((f - 0.15) / 0.85);
    for (let k = 0; k < ringVerts; k++) {
      const [sx, sz] = sideUnit(k);
      const len = Math.hypot(sx, sz) || 1;
      const cx = sx / len;
      const cz = sz / len;
      const rx = sx + (cx - sx) * circularMix;
      const rz = sz + (cz - sz) * circularMix;

      const x = rx * distScale;
      const z = rz * distScale;
      const y = evalY(x, z, r);

      const vIdx = r * ringVerts + k;
      positions[vIdx * 3] = x;
      positions[vIdx * 3 + 1] = y;
      positions[vIdx * 3 + 2] = z;
      uvArr[vIdx * 2] = x * 0.002;
      uvArr[vIdx * 2 + 1] = z * 0.002;
      metaArr[vIdx * 4] = y;
      metaArr[vIdx * 4 + 1] = clamp01(f);
      metaArr[vIdx * 4 + 2] = 0;
      metaArr[vIdx * 4 + 3] = 0;
    }
  }

  // Compute finite-difference surface normals & gentle valley AO.
  const eps = 12;
  for (let r = 0; r <= rings; r++) {
    for (let k = 0; k < ringVerts; k++) {
      const vIdx = r * ringVerts + k;
      const x = positions[vIdx * 3];
      const y = positions[vIdx * 3 + 1];
      const z = positions[vIdx * 3 + 2];
      if (r === 0) {
        normals[vIdx * 3] = 0;
        normals[vIdx * 3 + 1] = 1;
        normals[vIdx * 3 + 2] = 0;
        metaArr[vIdx * 4 + 2] = 1;
      } else {
        const dx = (evalY(x + eps, z, r) - evalY(x - eps, z, r)) / (2 * eps);
        const dz = (evalY(x, z + eps, r) - evalY(x, z - eps, r)) / (2 * eps);
        const nLen = Math.hypot(dx, 1, dz) || 1;
        normals[vIdx * 3] = -dx / nLen;
        normals[vIdx * 3 + 1] = 1 / nLen;
        normals[vIdx * 3 + 2] = -dz / nLen;
        const avgSurr = 0.25 * (evalY(x + 65, z, r) + evalY(x - 65, z, r) + evalY(x, z + 65, r) + evalY(x, z - 65, r));
        metaArr[vIdx * 4 + 2] = clamp01(0.88 - Math.max(0, avgSurr - y) * 0.015);
      }
    }
  }

  const indices: number[] = [];
  for (let r = 0; r < rings; r++) {
    const rowA = r * ringVerts;
    const rowB = (r + 1) * ringVerts;
    for (let k = 0; k < ringVerts; k++) {
      const kNext = (k + 1) % ringVerts;
      const a = rowA + k;
      const b = rowA + kNext;
      const c = rowB + k;
      const d = rowB + kNext;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvArr, 2));
  geo.setAttribute("aHorizonMeta", new THREE.BufferAttribute(metaArr, 4));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/** Build the 5.5 km distant landform & ocean horizon extension around a hero biome grid. */
export function createBiomeHorizon(opts: {
  grid: SubstrateGrid;
  shape: TerrainShape;
  atmosphere: Atmosphere;
  noiseTex: THREE.DataTexture;
  waterConfig?: WaterConfig;
  outerRadius?: number;
}): BiomeHorizon {
  const { grid, shape, atmosphere, noiseTex, waterConfig, outerRadius = 5500 } = opts;
  const half = grid.width * 0.5;
  const group = new THREE.Group();
  group.name = "biome-horizon";

  const uSun = uniform(new THREE.Vector3(0.4, 0.7, 0.4).normalize());
  const uSunTint = uniform(new THREE.Vector3(1.14, 1.04, 0.86));
  const uShadeTint = uniform(new THREE.Vector3(0.6, 0.7, 0.88));
  /** `(snow, autumnTurn, waterLevel, hasSea)` */
  const uEnv = uniform(new THREE.Vector4(0, 0, waterConfig?.level ?? -999, waterConfig ? 1 : 0));

  const landRings = 56;
  const landSegs = 96;
  const landGeo = buildSquareSkirtGeometry(landRings, landSegs, half, outerRadius, (x, z, r) => {
    if (r === 0) return sampleSubstrateCpu(grid, x, z).height;
    return evalHorizonTerrainHeight(shape, x, z, half, waterConfig?.level);
  });

  // Sample the exact interpolated triangle height from `landGeo` rings so horizon trees never float on chords.
  const landPos = landGeo.getAttribute("position") as THREE.BufferAttribute;
  const landRingVerts = landSegs * 4;
  const sampleSkirtY = (tx: number, tz: number): number => {
    const ax = Math.abs(tx);
    const az = Math.abs(tz);
    let side = 0;
    let s = 0;
    if (az >= ax) {
      if (tz <= 0) {
        side = 0;
        s = tx / Math.max(1e-4, -tz);
      } else {
        side = 2;
        s = -tx / Math.max(1e-4, tz);
      }
    } else if (tx >= 0) {
      side = 1;
      s = tz / Math.max(1e-4, tx);
    } else {
      side = 3;
      s = -tz / Math.max(1e-4, -tx);
    }
    const uSeg = clamp01((s + 1) * 0.5) * landSegs;
    const s0 = Math.min(landSegs - 1, Math.floor(uSeg));
    const st = uSeg - s0;
    const k0 = side * landSegs + s0;
    const k1 = (k0 + 1) % landRingVerts;

    const rHoriz = Math.hypot(tx, tz);
    const edgeLen = Math.hypot(1, Math.min(1, Math.abs(s)));
    const ringRadiusAt = (rIdx: number): number => {
      const f = rIdx / landRings;
      const distScale = half + (outerRadius - half) * Math.pow(f, 2.55);
      const circularMix = clamp01((f - 0.15) / 0.85);
      return distScale * (edgeLen + (1 - edgeLen) * circularMix);
    };
    let lo = 0;
    let hi = landRings - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ringRadiusAt(mid) <= rHoriz) lo = mid;
      else hi = mid - 1;
    }
    const r0 = lo;
    const r1 = Math.min(landRings, r0 + 1);
    const d0 = ringRadiusAt(r0);
    const d1 = ringRadiusAt(r1);
    const rt = clamp01((rHoriz - d0) / Math.max(1e-4, d1 - d0));
    const y00 = landPos.getY(r0 * landRingVerts + k0);
    const y01 = landPos.getY(r0 * landRingVerts + k1);
    const y10 = landPos.getY(r1 * landRingVerts + k0);
    const y11 = landPos.getY(r1 * landRingVerts + k1);
    return (y00 * (1 - st) + y01 * st) * (1 - rt) + (y10 * (1 - st) + y11 * st) * rt;
  };

  // Match biome palette across 1..5.5 km ridges.
  const isMontane = shape === "montane-ridge";
  const isKarst = shape === "karst-gorge";
  const isDunes = shape === "coastal-dunes";
  const isPalm = shape === "palm-lagoon";
  const isTaiga = shape === "glacial-tarn";
  const isRedwood = shape === "redwood-ravine";

  const grassBase = isDunes
    ? new THREE.Vector3(0.11, 0.135, 0.065)
    : isKarst
      ? new THREE.Vector3(0.13, 0.145, 0.075)
      : isPalm
        ? new THREE.Vector3(0.1, 0.175, 0.065)
        : isRedwood
          ? new THREE.Vector3(0.048, 0.088, 0.036)
          : isTaiga
            ? new THREE.Vector3(0.065, 0.105, 0.048)
            : new THREE.Vector3(0.085, 0.145, 0.052);
  const canopyBase = isMontane
    ? new THREE.Vector3(0.048, 0.088, 0.042)
    : isRedwood
      ? new THREE.Vector3(0.028, 0.062, 0.030)
      : isTaiga
        ? new THREE.Vector3(0.036, 0.072, 0.038)
        : isKarst
          ? new THREE.Vector3(0.065, 0.105, 0.05)
          : new THREE.Vector3(0.055, 0.11, 0.042);
  const rockBase = isKarst
    ? new THREE.Vector3(0.32, 0.3, 0.26)
    : isRedwood
      ? new THREE.Vector3(0.14, 0.145, 0.135)
      : isMontane
        ? new THREE.Vector3(0.17, 0.175, 0.185)
        : isDunes
          ? new THREE.Vector3(0.38, 0.33, 0.22)
          : new THREE.Vector3(0.16, 0.155, 0.145);

  const uGrassCol = uniform(grassBase);
  const uForestCol = uniform(canopyBase);
  const uRockCol = uniform(rockBase);

  const landMat = new THREE.MeshBasicNodeMaterial({ fog: false });
  landMat.colorNode = Fn(() => {
    const posW = positionWorld;
    const n = normalize(normalWorld);
    const meta = attribute("aHorizonMeta", "vec4");
    const nMacro = texture(noiseTex, posW.xz.mul(0.0009)).r;
    const nDetail = texture(noiseTex, posW.xz.mul(0.0045)).g;

    // Distant woodland canopy belts below alpine treeline + rock crags on steep mountain slopes.
    const autumnMix = isRedwood ? uEnv.y.mul(0.06) : isMontane || isTaiga ? uEnv.y.mul(0.32) : uEnv.y.mul(0.14);
    const forestSeasonal = mix(uForestCol, vec3(0.24, 0.14, 0.045), autumnMix);
    const coverPattern = smoothstep(float(0.32), float(0.68), nMacro.mul(0.7).add(nDetail.mul(0.3)));
    let alb = mix(uGrassCol, forestSeasonal, coverPattern.mul(isDunes ? 0.55 : 0.85));

    const steepRock = smoothstep(float(0.86), float(0.68), n.y);
    const altRock = isMontane ? smoothstep(float(28), float(95), posW.y) : float(0);
    alb = mix(alb, uRockCol.mul(float(0.82).add(nDetail.mul(0.36))), clamp(max(steepRock, altRock.mul(0.85)), float(0), float(1)));

    // Alpine peak snowline (even in Autumn on high 90m+ peaks) + winter landscape snow.
    const alpineLine = isMontane ? smoothstep(float(72), float(135), posW.y).mul(smoothstep(float(0.45), float(0.75), n.y)) : float(0);
    const winterMask = clamp(uEnv.x.mul(smoothstep(float(0.55), float(0.78), n.y)).mul(float(0.72).add(nMacro.mul(0.4))), float(0), float(0.95));
    const snowMask = clamp(max(winterMask, alpineLine.mul(0.85)), float(0), float(0.95));
    alb = mix(alb, vec3(0.86, 0.89, 0.95), snowMask);

    // Coastal wet shoreline darkening & submerged seabed tint (eliminates bright land slivers along distant bays).
    const shoreWet = smoothstep(float(0.8), float(-0.4), posW.y.sub(uEnv.z)).mul(uEnv.w);
    alb = mix(alb, uRockCol.mul(0.55), shoreWet.mul(0.55));
    const subWater = smoothstep(float(0.05), float(-0.6), posW.y.sub(uEnv.z)).mul(uEnv.w);
    alb = mix(alb, vec3(...(waterConfig?.deepColor ?? [0.02, 0.06, 0.09])), subWater.mul(0.88));

    const ndl = max(dot(n, uSun), float(0));
    const skyVis = clamp(meta.z, float(0.35), float(1.0));
    const lit = alb.mul(mix(uShadeTint.mul(skyVis), uSunTint, ndl.mul(0.88)));
    return vec4(atmosphere.air(lit, posW), 1);
  })();

  const landMesh = new THREE.Mesh(landGeo, landMat);
  landMesh.name = "biome-horizon-land";
  landMesh.frustumCulled = false;
  group.add(landMesh);

  const maxHorizonTrees = 4200;
  const hPosArr = new Float32Array(maxHorizonTrees * 4); // (x, y, z, colIndex 0..3)
  const hMetaArr = new Float32Array(maxHorizonTrees * 4); // (width, height, autumnWeight, tintSeed)
  let hTreeCount = 0;

  const waterLvl = waterConfig?.level ?? -999;
  const epsS = 14;
  const minHRadius = Math.max(half + 52, 212);
  for (let i = 0; i < 16000 && hTreeCount < maxHorizonTrees; i++) {
    const rU = hashH(i * 7 + 11);
    const radius = minHRadius + Math.pow(rU, 1.35) * 2400;
    const ang = hashH(i * 13 + 29) * Math.PI * 2;
    const tx = Math.cos(ang) * radius;
    const tz = Math.sin(ang) * radius;

    // Keep trees cleanly outside hero terrain square (+/-half) and inside 2.65 km forest belt.
    if (Math.max(Math.abs(tx), Math.abs(tz)) < half + 36) continue;

    const ty = evalHorizonTerrainHeight(shape, tx, tz, half, waterConfig?.level);
    if (waterConfig && ty < waterLvl + 0.65) continue;

    // Coastal dune seaward beaches stay open sand & scrub; pine clumps grow only on sheltered inland dunes.
    if (isDunes && (tz < 14 || ty < 4.2)) continue;

    // Alpine treeline on montane ridges fades organically into exposed rock crags.
    const treeline = 46 + 9 * Math.sin(tx * 0.008 + tz * 0.006);
    if (isMontane && ty > treeline) continue;
    if (isMontane && ty > treeline - 9 && hashH(i * 19 + 3) > (treeline - ty) / 9) continue;

    const dx = (evalHorizonTerrainHeight(shape, tx + epsS, tz, half, waterConfig?.level) - evalHorizonTerrainHeight(shape, tx - epsS, tz, half, waterConfig?.level)) / (2 * epsS);
    const dz = (evalHorizonTerrainHeight(shape, tx, tz + epsS, half, waterConfig?.level) - evalHorizonTerrainHeight(shape, tx, tz - epsS, half, waterConfig?.level)) / (2 * epsS);
    const ny = 1 / Math.hypot(dx, 1, dz);
    if (ny < 0.87) continue; // >~29.5 deg rocky crag slope

    // Clumped woodland belt density so meadows & heaths have natural distant glades rather than uniform fuzz.
    const standWave =
      0.5 +
      0.32 * Math.sin(tx * 0.0045 + tz * 0.0037) +
      0.18 * Math.cos(tx * 0.011 - tz * 0.009);
    const minDense = isDunes ? 0.56 : isKarst ? 0.52 : isPalm ? 0.5 : 0.34;
    if (standWave < minDense) continue;

    const spU = hashH(i * 23 + 47);
    let colIdx = 2;
    let autumnW = 0.25;
    let width = 10 + hashH(i * 31 + 5) * 7;
    let height = 12 + hashH(i * 37 + 7) * 11;

    if (isTaiga) {
      colIdx = spU < 0.6 ? 0 : spU < 0.82 ? 1 : 2;
      autumnW = colIdx === 2 ? 0.92 : spU > 0.72 && spU < 0.82 ? 0.75 : 0.02;
      height = 11 + hashH(i * 37 + 7) * 12;
      width = colIdx === 0 ? height * 0.52 : height * 0.68;
    } else if (isMontane) {
      colIdx = ty > 18 ? (spU < 0.75 ? 0 : 1) : spU < 0.52 ? 0 : spU < 0.78 ? 2 : 1;
      autumnW = colIdx === 2 ? 0.95 : 0.05;
      height = 11 + hashH(i * 37 + 7) * 13;
      width = colIdx === 0 ? height * 0.52 : height * 0.66;
    } else if (isKarst) {
      colIdx = spU < 0.62 ? 1 : spU < 0.84 ? 2 : 0;
      autumnW = 0.08;
      height = 10 + hashH(i * 37 + 7) * 9;
      width = colIdx === 1 ? height * 0.95 : colIdx === 0 ? height * 0.32 : height * 0.82;
    } else if (isDunes) {
      colIdx = spU < 0.72 ? 1 : 2;
      autumnW = colIdx === 2 ? 0.55 : 0.04;
      height = 5.5 + hashH(i * 37 + 7) * 5.0;
      width = height * 1.45;
    } else if (isPalm) {
      colIdx = spU < 0.62 ? 3 : spU < 0.86 ? 1 : 2;
      autumnW = 0.0;
      height = colIdx === 3 ? 12 + hashH(i * 37 + 7) * 10 : 10 + hashH(i * 37 + 7) * 9;
      width = colIdx === 3 ? height * 0.86 : height * 1.12;
    } else if (isRedwood) {
      colIdx = spU < 0.88 ? 0 : 2;
      autumnW = colIdx === 2 ? 0.35 : 0.02;
      height = 16 + hashH(i * 37 + 7) * 16;
      width = colIdx === 0 ? height * 0.44 : height * 0.72;
    } else {
      // woodlandMeadow: broad oak/beech woods + scattered Scots pine
      colIdx = spU < 0.74 ? 2 : spU < 0.9 ? 1 : 0;
      autumnW = colIdx === 2 ? 0.72 : 0.05;
      height = 10 + hashH(i * 37 + 7) * 10;
      width = height * 1.05;
    }

    const nearTaper = 0.56 + 0.44 * Math.min(1, Math.max(0, (radius - minHRadius) / 190));
    const idx4 = hTreeCount * 4;
    const meshY = sampleSkirtY(tx, tz);
    hPosArr[idx4] = tx;
    hPosArr[idx4 + 1] = Math.min(ty, meshY) - 1.15;
    hPosArr[idx4 + 2] = tz;
    hPosArr[idx4 + 3] = colIdx;
    hMetaArr[idx4] = width * nearTaper;
    hMetaArr[idx4 + 1] = height * nearTaper;
    hMetaArr[idx4 + 2] = autumnW;
    hMetaArr[idx4 + 3] = hashH(i * 43 + 19);
    hTreeCount++;
  }

  // Two crossed upright billboard quads per distant horizon tree (`0` storage buffers, `1` texture slot).
  const crossGeo = new THREE.InstancedBufferGeometry();
  const basePos = new Float32Array([
    -0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0,
    0, 0, -0.5, 0, 0, 0.5, 0, 1, 0.5, 0, 1, -0.5,
  ]);
  const baseUv = new Float32Array([
    0, 0, 1, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1, 0, 1,
  ]);
  const baseNorm = new Float32Array([
    0, 0.3, 0.95, 0, 0.3, 0.95, 0, 0.7, 0.7, 0, 0.7, 0.7,
    0.95, 0.3, 0, 0.95, 0.3, 0, 0.7, 0.7, 0, 0.7, 0.7, 0,
  ]);
  crossGeo.setAttribute("position", new THREE.BufferAttribute(basePos, 3));
  crossGeo.setAttribute("uv", new THREE.BufferAttribute(baseUv, 2));
  crossGeo.setAttribute("normal", new THREE.BufferAttribute(baseNorm, 3));
  crossGeo.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  const hPosAttr = new THREE.InstancedBufferAttribute(hPosArr.subarray(0, Math.max(4, hTreeCount * 4)), 4);
  const hMetaAttr = new THREE.InstancedBufferAttribute(hMetaArr.subarray(0, Math.max(4, hTreeCount * 4)), 4);
  crossGeo.setAttribute("aHTreePos", hPosAttr);
  crossGeo.setAttribute("aHTreeMeta", hMetaAttr);
  crossGeo.instanceCount = hTreeCount;

  const horizonTreeAtlas = makeHorizonTreeAtlas();
  const hTreeMat = new THREE.MeshBasicNodeMaterial({
    side: THREE.DoubleSide,
    alphaToCoverage: true,
    fog: false,
  });

  const aHTreePos = attribute("aHTreePos", "vec4") as THREE.Node<"vec4">;
  const aHTreeMeta = attribute("aHTreeMeta", "vec4") as THREE.Node<"vec4">;
  const pLocal = attribute("position", "vec3") as THREE.Node<"vec3">;
  const uvLocal = attribute("uv", "vec2") as THREE.Node<"vec2">;
  const hYaw = aHTreeMeta.w.mul(6.28318);
  const hCy = cos(hYaw);
  const hSy = sin(hYaw);
  const sX = pLocal.x.mul(aHTreeMeta.x);
  const sY = pLocal.y.mul(aHTreeMeta.y);
  const sZ = pLocal.z.mul(aHTreeMeta.x);
  const rX = sX.mul(hCy).sub(sZ.mul(hSy));
  const rZ = sX.mul(hSy).add(sZ.mul(hCy));
  const worldTreePos = vec3(aHTreePos.x.add(rX), aHTreePos.y.add(sY), aHTreePos.z.add(rZ));
  hTreeMat.positionNode = worldTreePos;

  const vTreeUv = varying(vec2(aHTreePos.w.mul(0.25).add(0.015).add(uvLocal.x.mul(0.22)), uvLocal.y), "vHTreeUv");
  const vTreeMeta = varying(vec4(uvLocal.y, aHTreeMeta.z, aHTreeMeta.w, 1), "vHTreeMeta");
  const vTreeWPos = varying(worldTreePos, "vHTreeWPos");

  hTreeMat.colorNode = Fn(() => {
    const tex = texture(horizonTreeAtlas, vTreeUv);
    Discard(tex.a.lessThan(0.42));
    const hFrac = vTreeMeta.x;
    const autumnW = vTreeMeta.y;
    const seedJit = vTreeMeta.z.sub(0.5).mul(0.24);
    const baseEver = uForestCol.mul(float(1).add(seedJit));
    const goldFol = vec3(0.26, 0.18, 0.065).mul(float(0.85).add(vTreeMeta.z.mul(0.3)));
    const leafCol = mix(baseEver, goldFol, clamp(uEnv.y.mul(autumnW), float(0), float(1)));
    const crownTint = leafCol.mul(tex.rgb).mul(mix(float(0.65), float(1.18), hFrac));
    const crownSnow = clamp(uEnv.x.mul(smoothstep(float(0.32), float(0.78), hFrac)).mul(0.82), float(0), float(0.85));
    const alb = mix(crownTint, vec3(0.82, 0.86, 0.93), crownSnow);
    const sunUp = smoothstep(float(0.02), float(0.45), uSun.y);
    const topLit = mix(float(0.48), float(1.0), hFrac).mul(sunUp);
    const lit = alb.mul(mix(uShadeTint.mul(0.85), uSunTint, topLit));
    const dCam = length(cameraPosition.sub(vTreeWPos));
    const edgeAlpha = clamp(tex.a.mul(float(1).sub(smoothstep(float(2250), float(2750), dCam))), float(0), float(1));
    return vec4(atmosphere.air(lit, vTreeWPos), edgeAlpha);
  })();

  const hTreeMesh = new THREE.Mesh(crossGeo, hTreeMat);
  hTreeMesh.name = "biome-horizon-trees";
  hTreeMesh.frustumCulled = false;
  if (hTreeCount > 0) group.add(hTreeMesh);

  let seaGeo: THREE.BufferGeometry | null = null;
  let seaMat: THREE.MeshBasicNodeMaterial | null = null;
  if (waterConfig && SEA_SHAPES.has(shape)) {
    const seaY = waterConfig.level - 0.015;
    seaGeo = buildSquareSkirtGeometry(18, 48, Math.max(4, half - 28), outerRadius * 1.1, () => seaY);
    const uDeep = uniform(new THREE.Vector3(...waterConfig.deepColor));
    seaMat = new THREE.MeshBasicNodeMaterial({ fog: false });
    seaMat.colorNode = Fn(() => {
      const posW = positionWorld;
      const toCam = cameraPosition.sub(posW);
      const camDist = length(toCam);
      const viewDir = toCam.div(max(camDist, float(1e-4)));
      const waveFade = float(1).sub(smoothstep(float(110), float(380), camDist));
      const pWarpX = sin(posW.z.mul(0.037).add(posW.x.mul(0.019))).mul(14.0);
      const pWarpZ = cos(posW.x.mul(0.031).sub(posW.z.mul(0.023))).mul(12.0);
      const rx = sin(posW.x.mul(0.17).add(posW.z.mul(0.11)).add(pWarpX))
        .add(cos(posW.x.mul(0.31).sub(posW.z.mul(0.24))).mul(0.55))
        .mul(0.012)
        .mul(waveFade);
      const rz = sin(posW.z.mul(0.19).sub(posW.x.mul(0.13)).add(pWarpZ))
        .add(cos(posW.z.mul(0.29).add(posW.x.mul(0.22))).mul(0.55))
        .mul(0.012)
        .mul(waveFade);
      const nWave = normalize(vec3(rx, float(1), rz));
      const ndv = clamp(dot(nWave, viewDir), float(0), float(1));
      const fresnel = float(0.02).add(float(0.98).mul(pow(float(1).sub(ndv), float(5))));
      const bodyCol = uDeep.mul(mix(uShadeTint, uSunTint, float(0.45)));
      const reflDir = normalize(vec3(viewDir.x.negate(), max(viewDir.y, float(0.03)), viewDir.z.negate()));
      const skyRefl = mix(uShadeTint.mul(0.74).add(uSunTint.mul(0.14)), atmosphere.skyColor(reflDir).mul(0.92), float(0.65));
      const halfVec = normalize(uSun.add(viewDir));
      const sunGlint = pow(max(dot(nWave, halfVec), float(0)), float(180)).mul(1.4);
      const waterCol = mix(bodyCol, skyRefl, fresnel.mul(0.9)).add(uSunTint.mul(sunGlint));
      const iceAlb = vec3(0.76, 0.84, 0.92).mul(mix(uShadeTint, uSunTint, float(0.55)));
      const col = mix(waterCol, iceAlb, smoothstep(float(0.45), float(0.85), uEnv.x));
      return vec4(atmosphere.air(col, posW), 1);
    })();
    const seaMesh = new THREE.Mesh(seaGeo, seaMat);
    seaMesh.name = "biome-horizon-sea";
    seaMesh.frustumCulled = false;
    group.add(seaMesh);
  }

  return {
    object: group,
    treeCount: hTreeCount,
    update(sun, sunTint, shadeTint, snow, autumnTurn) {
      uSun.value.copy(sun).normalize();
      uSunTint.value.copy(sunTint);
      uShadeTint.value.copy(shadeTint);
      uEnv.value.set(clamp01(snow), clamp01(autumnTurn), waterConfig?.level ?? -999, waterConfig ? 1 : 0);
    },
    dispose() {
      landGeo.dispose();
      landMat.dispose();
      crossGeo.dispose();
      hTreeMat.dispose();
      horizonTreeAtlas.dispose();
      seaGeo?.dispose();
      seaMat?.dispose();
    },
  };
}
