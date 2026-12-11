// Offline Cambium/Palm -> .rmesh -> Rust `cluster-baker` asset pipeline for `webgpu-biome`.
// Bakes 3 watertight wood trunk/scaffold prototypes + 6 species-matched 4x4x4 SGGX voxel-only
// crown prototypes directly from real `webgpu-trees` Cambium (`growCambiumTree` + `buildTwigPrototypesLod`)
// and `growPalm` geometry, verifying every output with `--verify-cuts 100`.
//
// Usage: node tooling/bake-voxel-crowns.mjs

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  ALL_SPECIES,
  buildTwigPrototypesLod,
  growCambiumTree,
  growPalm,
  speciesSggxParams,
  speciesToCambiumDna,
} from "../packages/trees/src/index.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const BAKER_BIN = path.join(ROOT, "tooling/cluster-baker/target/release/cluster-baker");
const OUT_DIR = path.join(ROOT, "packages/clusters/src/assets");

const RMESH_MAGIC = 0x48534d52; // "RMSH"
const RMESH_VERSION = 1;
const RMESH_FLAG_HAS_UVS = 1;
const RMESH_FLAG_HAS_TRI_META = 2;

const MAT_BARK = 1;
const MAT_CONIFER = 2;
const MAT_BROADLEAF = 3;
const MAT_WEEPING = 4;
const MAT_PALM = 5;

function parseOnlyFilter(argv) {
  const idx = argv.indexOf("--only");
  if (idx < 0) return null;
  const val = argv[idx + 1] ?? "";
  return new Set(val.split(",").map((s) => s.trim()).filter(Boolean));
}

const ONLY_FILTER = parseOnlyFilter(process.argv.slice(2));

function hexToLinear(hex) {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return [Math.pow(r, 2.2), Math.pow(g, 2.2), Math.pow(b, 2.2)];
}

function norm3(x, y, z, fallback = [0, 1, 0]) {
  const l = Math.hypot(x, y, z);
  return l > 1e-8 ? [x / l, y / l, z / l] : fallback;
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function createMeshBuilder() {
  return {
    positions: [],
    normals: [],
    uvs: [],
    indices: [],
    triMaterials: [],
    triIsFoliage: [],
    triBones: [],
    triColors: [],
    addVertex(p, n, uv) {
      const id = this.positions.length / 3;
      this.positions.push(p[0], p[1], p[2]);
      const un = norm3(n[0], n[1], n[2]);
      this.normals.push(un[0], un[1], un[2]);
      this.uvs.push(uv[0], uv[1]);
      return id;
    },
    addTri(a, b, c, mat, isFoliage, bone, color) {
      this.indices.push(a, b, c);
      this.triMaterials.push(mat);
      this.triIsFoliage.push(isFoliage ? 1 : 0);
      this.triBones.push(bone);
      this.triColors.push(color[0], color[1], color[2]);
    },
  };
}

function writeRmesh(mesh, filePath) {
  const vertCount = mesh.positions.length / 3;
  const triCount = mesh.indices.length / 3;
  const align4 = (n) => (n + 3) & ~3;

  const hdrBytes = 24;
  const posBytes = vertCount * 12;
  const nrmBytes = vertCount * 12;
  const uvBytes = vertCount * 8;
  const idxBytes = triCount * 12;
  const matBytes = align4(triCount * 2);
  const folBytes = align4(triCount);
  const boneBytes = align4(triCount * 2);
  const colBytes = triCount * 12;

  const total = hdrBytes + posBytes + nrmBytes + uvBytes + idxBytes + matBytes + folBytes + boneBytes + colBytes;
  const buf = new ArrayBuffer(total);
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);
  let off = 0;

  dv.setUint32(off, RMESH_MAGIC, true); off += 4;
  dv.setUint32(off, RMESH_VERSION, true); off += 4;
  dv.setUint32(off, vertCount, true); off += 4;
  dv.setUint32(off, triCount, true); off += 4;
  dv.setUint32(off, RMESH_FLAG_HAS_UVS | RMESH_FLAG_HAS_TRI_META, true); off += 4;
  dv.setUint32(off, 0, true); off += 4;

  for (let i = 0; i < mesh.positions.length; i++) {
    dv.setFloat32(off, mesh.positions[i], true); off += 4;
  }
  for (let i = 0; i < mesh.normals.length; i++) {
    dv.setFloat32(off, mesh.normals[i], true); off += 4;
  }
  for (let i = 0; i < mesh.uvs.length; i++) {
    dv.setFloat32(off, mesh.uvs[i], true); off += 4;
  }
  for (let i = 0; i < mesh.indices.length; i++) {
    dv.setUint32(off, mesh.indices[i], true); off += 4;
  }
  for (let i = 0; i < triCount; i++) {
    dv.setUint16(off, mesh.triMaterials[i], true); off += 2;
  }
  off = align4(off);
  for (let i = 0; i < triCount; i++) {
    u8[off++] = mesh.triIsFoliage[i];
  }
  off = align4(off);
  for (let i = 0; i < triCount; i++) {
    dv.setUint16(off, mesh.triBones[i], true); off += 2;
  }
  off = align4(off);
  for (let i = 0; i < mesh.triColors.length; i++) {
    dv.setFloat32(off, mesh.triColors[i], true); off += 4;
  }

  fs.writeFileSync(filePath, u8);
  return { vertCount, triCount, bytes: total };
}

/** Add a closed, watertight tapered tube along a 3D spine for trunk/limb prototypes.
 * `aspect > 1` builds circular branch cross-sections in scaled world space (`y * aspect`). */
function addWatertightTube(mb, spine, radii, sides, bone, barkCol, aspect = 1.0, flute = true) {
  const nRings = spine.length;
  const ringStarts = [];
  let prevU = [1, 0, 0];

  for (let r = 0; r < nRings; r++) {
    const p = spine[r];
    const pPrev = spine[Math.max(0, r - 1)];
    const pNext = spine[Math.min(nRings - 1, r + 1)];
    const t = norm3(pNext[0] - pPrev[0], (pNext[1] - pPrev[1]) * aspect, pNext[2] - pPrev[2]);
    // Parallel-transport frame in isotropic world space to prevent twisting and oval flattening
    let ux = prevU[0] - t[0] * (prevU[0] * t[0] + prevU[1] * t[1] + prevU[2] * t[2]);
    let uy = prevU[1] - t[1] * (prevU[0] * t[0] + prevU[1] * t[1] + prevU[2] * t[2]);
    let uz = prevU[2] - t[2] * (prevU[0] * t[0] + prevU[1] * t[1] + prevU[2] * t[2]);
    const uLen = Math.hypot(ux, uy, uz);
    const u = uLen > 1e-5 ? [ux / uLen, uy / uLen, uz / uLen] : norm3(...cross3(Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], t));
    const v = cross3(t, u);
    prevU = u;

    const rad = radii[r];
    const vCoord = r / Math.max(1, nRings - 1);
    const startIdx = mb.positions.length / 3;
    ringStarts.push(startIdx);
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      // Slight natural root buttress fluting near ground (`r <= 2`)
      const flare = flute && r <= 2 ? 1 + (1 - r / 2) * 0.14 * Math.cos(a * 5 + 0.4) : 1;
      const nxW = u[0] * ca + v[0] * sa;
      const nyW = u[1] * ca + v[1] * sa;
      const nzW = u[2] * ca + v[2] * sa;
      const nLocal = norm3(nxW, nyW * aspect, nzW);
      mb.addVertex(
        [p[0] + nxW * rad * flare, p[1] + (nyW * rad * flare) / aspect, p[2] + nzW * rad * flare],
        nLocal,
        [s / sides, vCoord],
      );
    }
  }

  for (let r = 0; r < nRings - 1; r++) {
    const a0 = ringStarts[r];
    const b0 = ringStarts[r + 1];
    for (let s = 0; s < sides; s++) {
      const sn = (s + 1) % sides;
      mb.addTri(a0 + s, a0 + sn, b0 + sn, MAT_BARK, false, bone, barkCol);
      mb.addTri(a0 + s, b0 + sn, b0 + s, MAT_BARK, false, bone, barkCol);
    }
  }

  // Bottom cap
  const botCenter = mb.addVertex(spine[0], [0, -1, 0], [0.5, 0]);
  for (let s = 0; s < sides; s++) {
    const sn = (s + 1) % sides;
    mb.addTri(botCenter, ringStarts[0] + sn, ringStarts[0] + s, MAT_BARK, false, bone, barkCol);
  }
  // Top cap
  const topR = ringStarts[nRings - 1];
  const topCenter = mb.addVertex(spine[nRings - 1], [0, 1, 0], [0.5, 1]);
  for (let s = 0; s < sides; s++) {
    const sn = (s + 1) % sides;
    mb.addTri(topCenter, topR + s, topR + sn, MAT_BARK, false, bone, barkCol);
  }
}

function buildTrunkSpire() {
  const mb = createMeshBuilder();
  const barkCol = [0.18, 0.11, 0.07];
  const spine = [];
  const radii = [];
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = -0.05 + t * 1.05;
    const swayX = Math.sin(t * 2.2) * 0.03 * t * t;
    const swayZ = Math.cos(t * 1.7) * 0.02 * t * t;
    spine.push([swayX, y, swayZ]);
    const flare = Math.exp(-Math.max(0, y) * 11.0) * 0.24;
    const r = Math.max(0.06, Math.pow(1.0 - t, 1.15) * 0.92 + 0.06 + flare);
    radii.push(r);
  }
  addWatertightTube(mb, spine, radii, 12, 0, barkCol);
  return mb;
}

function buildTrunkFork() {
  const mb = createMeshBuilder();
  const barkCol = [0.22, 0.17, 0.12];
  // Normalized trunk scaling has `yScale / xzScale ~ 18`; build branch cross-sections in aspect-compensated space.
  const ASPECT = 18.0;

  // 1. Tapering main bole up to primary crown fork (`y = -0.05 .. 0.62`)
  const mainSpine = [];
  const mainRadii = [];
  const steps = 12;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = -0.05 + t * 0.67;
    const x = Math.sin(t * 1.8) * 0.08 * t * t;
    const z = Math.sin(t * 1.4 + 0.6) * 0.06 * t * t;
    mainSpine.push([x, y, z]);
    const flare = Math.exp(-Math.max(0, y) * 10.0) * 0.28;
    mainRadii.push(Math.max(0.32, 0.96 - t * 0.60 + flare));
  }
  addWatertightTube(mb, mainSpine, mainRadii, 12, 0, barkCol, ASPECT, true);

  // 2. Central ascending leader (`y = 0.56 .. 1.24`) + 2 upper crown forks so center never reads empty in winter
  const leaderSpine = [];
  const leaderRadii = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const y = 0.56 + t * 0.68;
    const x = 0.04 + Math.sin(t * 2.6 + 0.4) * 0.72 * t;
    const z = -0.03 + Math.cos(t * 2.2) * 0.55 * t;
    leaderSpine.push([x, y, z]);
    leaderRadii.push(Math.max(0.065, 0.34 * Math.pow(1 - t * 0.85, 1.35)));
  }
  addWatertightTube(mb, leaderSpine, leaderRadii, 8, 0, barkCol, ASPECT, false);

  const buildBranchSegment = (p0, dirAzimuth, dReach, yRise, rStart, rEnd, stepsCount, sides, curveSign = 1) => {
    const bSpine = [];
    const bRadii = [];
    for (let i = 0; i <= stepsCount; i++) {
      const t = i / stepsCount;
      const bend = Math.sin(t * Math.PI) * 0.22 * curveSign;
      const a = dirAzimuth + bend;
      const rOut = Math.pow(t, 0.92) * dReach;
      const y = p0[1] + yRise * (0.65 * Math.sin(t * Math.PI * 0.52) + 0.35 * t);
      const pt = [p0[0] + Math.cos(a) * rOut, y, p0[2] + Math.sin(a) * rOut];
      bSpine.push(pt);
      bRadii.push(Math.max(0.04, rStart + (rEnd - rStart) * Math.pow(t, 0.85)));
    }
    addWatertightTube(mb, bSpine, bRadii, sides, 0, barkCol, ASPECT, false);
    return bSpine;
  };

  // Two upper forks off the central leader reaching high into the bare winter dome (`y ~ 1.30`)
  buildBranchSegment(leaderSpine[5], 1.15, 2.5, 0.36, 0.14, 0.06, 6, 6, 1);
  buildBranchSegment(leaderSpine[7], 4.25, 2.2, 0.28, 0.11, 0.055, 6, 6, -1);

  // 3. Five staggered primary scaffold limbs -> 10 secondary boughs -> 12 fine tapering winter twigs
  const limbAngles = [0.28, 1.52, 2.74, 3.98, 5.18];
  for (let li = 0; li < limbAngles.length; li++) {
    const ang = limbAngles[li];
    const startY = 0.42 + (li % 3) * 0.065;
    const reach = 4.2 + (li % 2) * 1.1;
    const yRise = 0.44 + (li % 2) * 0.08;
    const pStart = [
      Math.cos(ang) * 0.16,
      startY,
      Math.sin(ang) * 0.16,
    ];
    const primary = buildBranchSegment(pStart, ang, reach, yRise, 0.30, 0.115, 8, 8, li % 2 === 0 ? 1 : -1);

    // Secondary fork A (mid-limb, ascending into upper mid-crown)
    const secAOrigin = primary[4];
    const secAAng = ang + (li % 2 === 0 ? 0.58 : -0.54);
    const secA = buildBranchSegment(secAOrigin, secAAng, 2.9, 0.34, 0.15, 0.075, 6, 6, -1);

    // Secondary fork B (outer-limb continuation sweeping upward toward outer dome)
    const secBOrigin = primary[7];
    const secBAng = ang + (li % 2 === 0 ? -0.46 : 0.48);
    const secB = buildBranchSegment(secBOrigin, secBAng, 2.6, 0.28, 0.125, 0.065, 6, 6, 1);

    // Fine outer winter twigs splitting from secondary tips (`y <= 1.31`, radius >= 0.052)
    buildBranchSegment(secA[3], secAAng - 0.52, 1.75, 0.20, 0.09, 0.052, 4, 5, 1);
    buildBranchSegment(secB[4], secBAng + 0.48, 1.65, 0.17, 0.085, 0.052, 4, 5, -1);
    if (li < 2) {
      buildBranchSegment(secA[5], secAAng + 0.38, 1.45, 0.16, 0.078, 0.050, 4, 5, -1);
    }
  }
  return mb;
}

function buildTrunkPalm() {
  const mb = createMeshBuilder();
  const barkCol = [0.28, 0.23, 0.18];
  const spine = [];
  const radii = [];
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = -0.05 + t * 1.05;
    // Start strictly vertical at ground so base ring never tilts below y = -0.05; gentle curve above
    const curve = Math.max(0, (t - 0.08) / 0.92);
    const x = Math.sin(curve * Math.PI * 0.85) * 0.16 * curve;
    const z = Math.sin(curve * Math.PI * 0.5) * 0.06 * curve;
    spine.push([x, y, z]);
    const foot = Math.exp(-Math.max(0, y) * 12.0) * 0.22;
    const bulge = Math.exp(-Math.pow((t - 0.94) / 0.06, 2)) * 0.14;
    radii.push(Math.max(0.56, 0.86 - t * 0.24 + foot + bulge));
  }
  addWatertightTube(mb, spine, radii, 12, 0, barkCol);
  return mb;
}

function findSpecies(name) {
  const sp = ALL_SPECIES.find((s) => s.name === name);
  if (!sp) throw new Error(`Species not found: ${name}`);
  return sp;
}

/**
 * Bake a real Cambium species crown (from `growCambiumTree` + `buildTwigPrototypesLod`)
 * into normalized crown coordinates: `xz in [-1, 1]` (per crownRadius), `y in [0, refAspect]`.
 * Every twig is split into 3 vertical wind bones (`1 = lower`, `2 = mid`, `3 = upper`),
 * carries its real Cambium `sky` AO in `uv.x`, and its real Cambium `lobeN` in vertex normal!
 */
function buildCambiumCrownMesh({ speciesName, seed, refAspect, matId, twigLod = 2, maxTwigs = 1600, leafScaleMul = 0.96 }) {
  const sp = findSpecies(speciesName);
  const size = {
    height: sp.height,
    crownRadius: sp.crownRadius,
    crownBase: sp.crownBase,
    trunkRadius: sp.trunkRadius,
  };
  const grown = growCambiumTree(sp, size, seed);
  const cb = grown.cambium;
  if (!cb || cb.twigs.count === 0) {
    throw new Error(`Cambium produced 0 twigs for ${speciesName}`);
  }
  const dna = speciesToCambiumDna(sp);
  const protos = buildTwigPrototypesLod(dna.twigForm, twigLod, 3, {
    leafScaleCm: dna.leafScaleCm * leafScaleMul,
    tipRadiusM: dna.tipRadiusMm * 0.001,
    leafDroop: dna.leafDroop,
    seed: seed + 17,
  });

  const tw = cb.twigs;
  const gSize = grown.size;
  // Normalize directly by physical Cambium `crownRadius` and `[crownBase..height]` so every
  // runtime instance `scale = [crownR, crownH / refAspect, crownR]` matches Cambium 1:1 with zero radial bloat.
  const cBase = gSize.crownBase;
  const cH = Math.max(0.5, gSize.height - gSize.crownBase);
  const cR = Math.max(0.5, gSize.crownRadius);

  const stride = Math.max(1, Math.floor(tw.count / maxTwigs));
  const sizeComp = Math.min(1.12, Math.sqrt(stride * 0.65));
  const baseCol = hexToLinear(sp.leafColor);
  const mb = createMeshBuilder();

  for (let ti = 0; ti < tw.count; ti += stride) {
    const pVar = protos[tw.variant[ti] % protos.length];
    const fwd = norm3(tw.dx[ti], tw.dy[ti], tw.dz[ti], [0, 1, 0]);
    const upRaw = [tw.upx[ti], tw.upy[ti], tw.upz[ti]];
    const side = norm3(...cross3(upRaw, fwd), [1, 0, 0]);
    const up = cross3(fwd, side);

    const tScale = tw.scale[ti] * sizeComp;
    const tx = tw.x[ti];
    const ty = tw.y[ti];
    const tz = tw.z[ti];
    const yFrac = Math.max(0, Math.min(1, (ty - cBase) / cH));
    const boneIdx = yFrac < 0.35 ? 1 : yFrac < 0.70 ? 2 : 3;
    const skyAo = Math.max(0.12, Math.min(1.0, tw.sky[ti]));
    const lobeN = norm3(tw.lobeNx[ti], tw.lobeNy[ti], tw.lobeNz[ti], [0, 1, 0]);

    // Subtle organic luminance & warmth variation per twig
    const h = (((ti * 2654435761) >>> 0) & 0xffff) / 65535;
    const bright = 0.86 + 0.28 * h;
    const col = [
      Math.min(0.95, baseCol[0] * bright),
      Math.min(0.95, baseCol[1] * bright),
      Math.min(0.95, baseCol[2] * bright),
    ];

    const pos = pVar.position;
    const meta = pVar.aLeafMeta;
    const idx = pVar.index;
    const vMap = new Map();

    for (let k = 0; k < idx.length; k += 3) {
      const i0 = idx[k];
      const i1 = idx[k + 1];
      const i2 = idx[k + 2];
      // Keep foliage leaf/needle triangles only (wood is handled by trunk prototype)
      const isLeaf = (meta[i0 * 4] + meta[i1 * 4] + meta[i2 * 4]) >= 1.5;
      if (!isLeaf) continue;

      const outTri = [0, 0, 0];
      for (let c = 0; c < 3; c++) {
        const vi = idx[k + c];
        let mapped = vMap.get(vi);
        if (mapped === undefined) {
          const lx = pos[vi * 3] * tScale;
          const ly = pos[vi * 3 + 1] * tScale;
          const lz = pos[vi * 3 + 2] * tScale;
          const gx = tx + side[0] * lx + up[0] * ly + fwd[0] * lz;
          const gy = ty + side[1] * lx + up[1] * ly + fwd[1] * lz;
          const gz = tz + side[2] * lx + up[2] * ly + fwd[2] * lz;

          // Normalize into unit crown coordinates: xz in [-1, 1], y in [0, refAspect]
          const nx = gx / cR;
          const ny = ((gy - cBase) / cH) * refAspect;
          const nz = gz / cR;
          mapped = mb.addVertex([nx, ny, nz], lobeN, [skyAo, yFrac]);
          vMap.set(vi, mapped);
        }
        outTri[c] = mapped;
      }
      mb.addTri(outTri[0], outTri[1], outTri[2], matId, true, boneIdx, col);
    }
  }

  return { mb, sggx: speciesSggxParams(sp), rawTwigs: tw.count, stride };
}

/**
 * Bake a real `growPalm` palm crown (arching radiating pinnate fronds) into
 * normalized crown space (`xz in [-1, 1]`, `y in [0, refAspect]`).
 */
function buildPalmCrownMesh({ speciesName, seed, refAspect }) {
  const sp = findSpecies(speciesName);
  const size = {
    height: sp.height,
    crownRadius: sp.crownRadius,
    crownBase: sp.crownBase,
    trunkRadius: sp.trunkRadius,
  };
  const grown = growPalm(sp, size, seed);
  const palm = grown.palm;
  if (!palm || palm.fronds.length === 0) {
    throw new Error(`growPalm produced 0 fronds for ${speciesName}`);
  }

  const baseCol = hexToLinear(sp.leafColor);
  const deadCol = hexToLinear(sp.deadColor ?? "#9c8664");
  const mb = createMeshBuilder();

  let minY = Infinity;
  let maxY = -Infinity;
  let maxR = 0.2;
  for (const fr of palm.fronds) {
    for (const p of fr.points) {
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
      const r = Math.hypot(p[0], p[2]);
      if (r > maxR) maxR = r;
    }
  }
  const cBase = minY;
  const cH = Math.max(0.5, maxY - minY);
  const cR = Math.max(0.5, maxR * 1.04);

  for (let fi = 0; fi < palm.fronds.length; fi++) {
    const fr = palm.fronds[fi];
    const pts = fr.points;
    const dead = Math.max(0, Math.min(1, fr.dead));
    const col = [
      baseCol[0] * (1 - dead) + deadCol[0] * dead,
      baseCol[1] * (1 - dead) + deadCol[1] * dead,
      baseCol[2] * (1 - dead) + deadCol[2] * dead,
    ];
    // Ribbon + V-folded leaflets along each frond rachis
    const startSeg = Math.max(0, Math.floor(fr.bare * (pts.length - 1)));
    for (let s = startSeg; s < pts.length - 1; s++) {
      const p0 = pts[s];
      const p1 = pts[s + 1];
      const u0 = fr.s[s];
      const u1 = fr.s[s + 1];
      const profile0 = Math.sin(Math.max(0, Math.min(1, (u0 - fr.bare) / Math.max(0.05, 1 - fr.bare))) * Math.PI);
      const profile1 = Math.sin(Math.max(0, Math.min(1, (u1 - fr.bare) / Math.max(0.05, 1 - fr.bare))) * Math.PI);
      const w0 = fr.width * (0.25 + 0.85 * Math.pow(profile0, 0.65));
      const w1 = fr.width * (0.25 + 0.85 * Math.pow(profile1, 0.65));
      const ac0 = fr.across[s];
      const ac1 = fr.across[s + 1];
      const up0 = fr.up[s];
      const up1 = fr.up[s + 1];
      const foldSin = Math.sin(fr.fold) * 0.55;

      const yFrac = Math.max(0, Math.min(1, (0.5 * (p0[1] + p1[1]) - cBase) / cH));
      const boneIdx = yFrac < 0.35 ? 1 : yFrac < 0.70 ? 2 : 3;
      const skyAo = 0.45 + 0.55 * yFrac;
      const macroN = norm3(0.5 * (up0[0] + up1[0]) + 0.35 * (p0[0] / cR), 0.5 * (up0[1] + up1[1]) + 0.3, 0.5 * (up0[2] + up1[2]) + 0.35 * (p0[2] / cR));

      const toNorm = (pt) => [pt[0] / cR, ((pt[1] - cBase) / cH) * refAspect, pt[2] / cR];
      for (const sideSign of [-1, 1]) {
        const a0 = toNorm(p0);
        const a1 = toNorm(p1);
        const b0 = toNorm([
          p0[0] + ac0[0] * sideSign * w0 + up0[0] * foldSin * w0,
          p0[1] + ac0[1] * sideSign * w0 + up0[1] * foldSin * w0,
          p0[2] + ac0[2] * sideSign * w0 + up0[2] * foldSin * w0,
        ]);
        const b1 = toNorm([
          p1[0] + ac1[0] * sideSign * w1 + up1[0] * foldSin * w1,
          p1[1] + ac1[1] * sideSign * w1 + up1[1] * foldSin * w1,
          p1[2] + ac1[2] * sideSign * w1 + up1[2] * foldSin * w1,
        ]);
        const v0 = mb.addVertex(a0, macroN, [skyAo, yFrac]);
        const v1 = mb.addVertex(b0, macroN, [skyAo, yFrac]);
        const v2 = mb.addVertex(b1, macroN, [skyAo, yFrac]);
        const v3 = mb.addVertex(a1, macroN, [skyAo, yFrac]);
        mb.addTri(v0, v1, v2, MAT_PALM, true, boneIdx, col);
        mb.addTri(v0, v2, v3, MAT_PALM, true, boneIdx, col);
      }
    }
  }
  return { mb, sggx: speciesSggxParams(sp), rawTwigs: palm.fronds.length, stride: 1 };
}

function runBaker(rmeshPath, outPath, opts) {
  const args = [
    "bake",
    "--input", rmeshPath,
    "--output", outPath,
    "--verify-cuts", "100",
  ];
  if (opts.voxelOnly) {
    args.push(
      "--voxelize-foliage",
      "--voxel-only-foliage",
      "--foliage-uv-crown-ao",
      "--voxel-group-size", String(opts.groupSize ?? 4),
      "--voxel-leaf-group-size", String(opts.leafGroupSize ?? 2),
      "--voxel-grid-res", String(opts.gridRes ?? 24),
      "--voxel-error-scale", String(opts.errorScale ?? 0.22),
    );
  }
  const stdout = execFileSync(BAKER_BIN, args, { encoding: "utf8" });
  return stdout.trim();
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "biome-voxel-crowns-"));
fs.mkdirSync(OUT_DIR, { recursive: true });

try {
  const specs = [
    { name: "tree-trunk-spire.cmesh", kind: "trunk", build: buildTrunkSpire },
    { name: "tree-trunk-fork.cmesh", kind: "trunk", build: buildTrunkFork },
    { name: "tree-trunk-palm.cmesh", kind: "trunk", build: buildTrunkPalm },
    {
      name: "crown-conifer-spire.cmesh",
      kind: "crown",
      build: () => buildCambiumCrownMesh({ speciesName: "Douglas fir", seed: 101, refAspect: 3.2, matId: MAT_CONIFER, twigLod: 2, maxTwigs: 2000, leafScaleMul: 0.92 }),
      gridRes: 32,
      errorScale: 0.28,
    },
    {
      name: "crown-pine-umbrella.cmesh",
      kind: "crown",
      build: () => buildCambiumCrownMesh({ speciesName: "Scots pine", seed: 202, refAspect: 1.4, matId: MAT_CONIFER, twigLod: 2, maxTwigs: 1700, leafScaleMul: 0.90 }),
      gridRes: 32,
      errorScale: 0.28,
    },
    {
      name: "crown-broadleaf-dome.cmesh",
      kind: "crown",
      build: () => buildCambiumCrownMesh({ speciesName: "Oak", seed: 303, refAspect: 1.4, matId: MAT_BROADLEAF, twigLod: 2, maxTwigs: 2000, leafScaleMul: 0.90 }),
      gridRes: 32,
      errorScale: 0.28,
    },
    {
      name: "crown-weeping-birch.cmesh",
      kind: "crown",
      build: () => buildCambiumCrownMesh({ speciesName: "Silver birch", seed: 404, refAspect: 2.0, matId: MAT_WEEPING, twigLod: 2, maxTwigs: 2000, leafScaleMul: 0.88 }),
      gridRes: 32,
      errorScale: 0.28,
    },
    {
      name: "crown-shrub-mantle.cmesh",
      kind: "crown",
      build: () => buildCambiumCrownMesh({ speciesName: "Hawthorn", seed: 505, refAspect: 1.2, matId: MAT_BROADLEAF, twigLod: 2, maxTwigs: 700, leafScaleMul: 0.92 }),
      gridRes: 24,
      errorScale: 0.28,
    },
    {
      name: "crown-palm-fronds.cmesh",
      kind: "crown",
      build: () => buildPalmCrownMesh({ speciesName: "Canary date palm", seed: 606, refAspect: 1.1 }),
      gridRes: 32,
      errorScale: 0.26,
    },
    {
      name: "crown-larch-open.cmesh",
      kind: "crown",
      build: () => buildCambiumCrownMesh({ speciesName: "European larch", seed: 707, refAspect: 2.6, matId: MAT_CONIFER, twigLod: 2, maxTwigs: 1100, leafScaleMul: 0.78 }),
      gridRes: 32,
      errorScale: 0.28,
    },
  ];

  let totalBytes = 0;
  for (const spec of specs) {
    if (ONLY_FILTER && !ONLY_FILTER.has(spec.name)) continue;
    const t0 = performance.now();
    const res = spec.build();
    const mb = spec.kind === "trunk" ? res : res.mb;
    const rmeshPath = path.join(tmpDir, spec.name.replace(".cmesh", ".rmesh"));
    const outPath = path.join(OUT_DIR, spec.name);
    const rm = writeRmesh(mb, rmeshPath);
    const out = runBaker(rmeshPath, outPath, {
      voxelOnly: spec.kind === "crown",
      groupSize: spec.groupSize,
      leafGroupSize: spec.leafGroupSize,
      gridRes: spec.gridRes,
      errorScale: spec.errorScale,
    });
    const sz = fs.statSync(outPath).size;
    totalBytes += sz;
    const elapsed = ((performance.now() - t0) / 1000).toFixed(2);
    console.log(`\n=== ${spec.name} (${(sz / 1024).toFixed(1)} KB, ${elapsed}s, src ${rm.triCount} tris) ===`);
    console.log(out);
  }
  console.log(`\nTOTAL TREE ARCHETYPES (3 trunks + 7 voxel crowns): ${(totalBytes / 1024).toFixed(1)} KB (${(totalBytes / (1024 * 1024)).toFixed(3)} MB)`);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
