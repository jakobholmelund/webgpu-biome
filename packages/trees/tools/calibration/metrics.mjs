// Work on the fitted variant before placement yaw, mirror and lean.
import { shootCoverage } from "./coverage.mjs";
import { fillSprays } from "../../src/cambium/sprayFill.ts";
import { splitNearWoodPieces, TIER_SHAPES } from "../../src/geometry.ts";
import { separation, WoodIndex } from "../../src/cambium/clearance.ts";
import { existsSync, readFileSync } from "node:fs";
import { ALL_SPECIES, decodeCambiumDna, DEFAULT_VARIANT_OPTIONS, growCambiumTree, packTrees, planVariants } from "../../src/index.ts";
import { countBoughForks } from "../boughs.mjs";
import { grownOutline8Az, photoOutlineErr } from "../photo-outline.mjs";

const outlines = JSON.parse(readFileSync(new URL("../../test/outlines.json", import.meta.url))).trees;
export const traceFor = name => outlines.find(t => t.name === name);
const photoTargetsUrl = new URL("./photo-targets.json", import.meta.url);
const photoTargets = existsSync(photoTargetsUrl) ? JSON.parse(readFileSync(photoTargetsUrl, "utf8")) : {};
export const photoTargetFor = name => photoTargets[name] ?? null;
export const mean = a => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
export const average = rows => Object.fromEntries(Object.keys(rows[0]).map(k => [k, mean(rows.map(r => r[k]))]));

export function variantFor(sp, seed) {
  const species = ALL_SPECIES.findIndex(s => s.name === sp.name);
  const plan = planVariants(packTrees([{ x: 0, y: 0, z: 0, species }]), ALL_SPECIES, { ...DEFAULT_VARIANT_OPTIONS, seed });
  return plan.variants[plan.placements[0].variant];
}

// Rasterise projected clump disks in four directions. Gaps are empty cells
// between the first and last hit on each row, not holes between mesh vertices.
function porosity(c, h, tw = null) {
  const N = 80, W = N * 4;
  const hits = new Uint8Array(W * N);
  let slots = 0, filled = 0;
  for (let view = 0; view < 4; view++) {
    hits.fill(0);
    const a = Math.PI * view / 4;
    if (tw && tw.count > 0) {
      for (let i = 0; i < tw.count; i++) {
        const sc = tw.scale[i];
        const px = tw.x[i] + 0.42 * sc * tw.dx[i];
        const py = tw.y[i] + 0.42 * sc * tw.dy[i];
        const pz = tw.z[i] + 0.42 * sc * tw.dz[i];
        const cx = W / 2 + (px * Math.cos(a) + pz * Math.sin(a)) * N / h;
        const cy = py * N / h, r = Math.max(0.65, 0.30 * sc * N / h);
        for (let y = Math.max(0, Math.ceil(cy - r)); y <= Math.min(N - 1, cy + r); y++) {
          const w = Math.sqrt(Math.max(0, r * r - (y - cy) ** 2));
          const left = Math.max(0, Math.ceil(cx - w)), right = Math.min(W - 1, Math.floor(cx + w));
          if (left <= right) hits.fill(1, y * W + left, y * W + right + 1);
        }
      }
    } else {
      for (let i = 0; i < c.count; i++) {
        const cx = W / 2 + (c.x[i] * Math.cos(a) + c.z[i] * Math.sin(a)) * N / h;
        const cy = c.y[i] * N / h, r = Math.max(0.65, c.radius[i] * N / h);
        for (let y = Math.max(0, Math.ceil(cy - r)); y <= Math.min(N - 1, cy + r); y++) {
          const w = Math.sqrt(Math.max(0, r * r - (y - cy) ** 2));
          const left = Math.max(0, Math.ceil(cx - w)), right = Math.min(W - 1, Math.floor(cx + w));
          if (left <= right) hits.fill(1, y * W + left, y * W + right + 1);
        }
      }
    }
    for (let y = 0; y < N; y++) {
      const line = hits.subarray(y * W, (y + 1) * W);
      const left = line.indexOf(1);
      if (left < 0) continue;
      slots += line.lastIndexOf(1) - left + 1;
      for (const hit of line) filled += hit;
    }
  }
  return 1 - filled / Math.max(1, slots);
}

const sMinus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const sDot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sCross = ([x, y, z], [u, v, w]) => [y * w - z * v, z * u - x * w, x * v - y * u];

function cutsFace(face, [a, b, c]) {
  const u = sMinus(b, a), v = sMinus(c, a);
  for (let i = 0; i < 3; i++) {
    const d = sMinus(face[(i + 1) % 3], face[i]), s = sMinus(face[i], a);
    const p = sCross(d, v), q = sCross(s, u), det = sDot(u, p);
    if (Math.abs(det) < 1e-18) continue;
    const t = sDot(v, q) / det, r = sDot(s, p) / det, w = sDot(d, q) / det;
    if (t > 1e-7 && t < 1 - 1e-7 && r > 0 && w > 0 && r + w < 1) return true;
  }
  return false;
}

export function measureStructural3D(tree) {
  const sk = tree.skeleton;
  const { parent, order, radius, count, x, y, z } = sk;
  const height = Math.max(0.1, tree.size.height);
  const live = (i) => !tree.nodeState || tree.nodeState[i] === 1;
  let crossings = 0;
  if (tree.cambium) {
    const wood = new WoodIndex(height * 0.022);
    const flags = [];
    const groups = new Map();
    const point = (j) => [x[j], y[j], z[j]];
    const collar = (j, k) => {
      for (let u = j, i = 0; u >= 0 && i <= 5; u = parent[u], i++) {
        for (let v = k, l = 0; v >= 0 && l <= 5; v = parent[v], l++) if (u === v) return true;
      }
      return false;
    };
    for (let j = 0; j < count; j++) {
      const p = parent[j];
      if (p < 0 || y[j] < height * 0.17 || radius[j] < height * 0.00075) continue;
      const a = point(p), b = point(j), r1 = radius[j], r0 = Math.min(radius[p], 1.25 * r1);
      for (const e of wood.near(a, b, Math.max(r0, r1))) {
        if (collar(j, e.to) || separation(a, b, r0, r1, e) >= 0) continue;
        flags.push([j, e.to]);
        groups.set(j, []);
        groups.set(e.to, []);
      }
      wood.add({ tree, from: p, to: j, a, b, r0, r1 });
    }
    if (flags.length) {
      const { upper } = splitNearWoodPieces([tree], TIER_SHAPES[0]);
      const idx = upper.index, n = upper.vertexNodes;
      if (n) {
        const pos = upper.attributes.position.array;
        const rad = upper.attributes.aRadial.array;
        const vertex = (i) => {
          const r = rad[4 * i + 3];
          return [pos[3 * i] + rad[4 * i] * r, pos[3 * i + 1] + rad[4 * i + 1] * r, pos[3 * i + 2] + rad[4 * i + 2] * r];
        };
        for (let i = 0; i < idx.length; i += 3) {
          const p = idx[i], q = idx[i + 1], r = idx[i + 2];
          if (!groups.has(n[p]) && !groups.has(n[q]) && !groups.has(n[r])) continue;
          const f = [vertex(p), vertex(q), vertex(r)];
          for (const k of new Set([n[p], n[q], n[r]])) groups.get(k)?.push(f);
        }
        for (const [j, k] of flags) {
          if (groups.get(j).some((a) => groups.get(k).some((b) => cutsFace(a, b) || cutsFace(b, a)))) crossings++;
        }
      }
    }
  }

  const familyId = new Int32Array(count);
  let maxY = 0;
  for (let i = 0; i < count; i++) {
    const p = parent[i];
    if (live(i)) maxY = Math.max(maxY, y[i]);
    if (p < 0) familyId[i] = i;
    else if (order[i] === 1 && order[p] === 0) familyId[i] = i;
    else familyId[i] = familyId[p];
  }

  const apexNodes = [];
  for (let i = 0; i < count; i++) if (live(i) && y[i] >= 0.92 * maxY) apexNodes.push({ x: x[i], y: y[i], z: z[i] });
  apexNodes.sort((a, b) => b.y - a.y);
  const clusters = [];
  const sep = Math.max(0.25, 0.06 * height);
  for (const pt of apexNodes) if (!clusters.some((c) => Math.hypot(c.x - pt.x, c.z - pt.z) <= sep)) clusters.push(pt);

  const twigs = tree.cambium?.twigs;
  let interBoughOverlap = 0;
  const twigCount = twigs?.count ?? 0;
  if (twigCount > 0) {
    const margin = Math.max(0.25, Math.min(0.75, 0.035 * height));
    const inv = 1 / margin;
    const grid = new Map();
    const key = (ix, iy, iz) => Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791);
    const pts = [];
    for (let i = 0; i < twigCount; i++) {
      const ni = twigs.nodeIndex[i];
      const fam = ni >= 0 && ni < count ? familyId[ni] : -1;
      const pt = { x: twigs.x[i], y: twigs.y[i], z: twigs.z[i], fam };
      pts.push(pt);
      const k = key(Math.floor(pt.x * inv), Math.floor(pt.y * inv), Math.floor(pt.z * inv));
      let bin = grid.get(k);
      if (!bin) grid.set(k, (bin = []));
      bin.push(pt);
    }
    const m2 = margin * margin;
    for (const pt of pts) {
      const ix = Math.floor(pt.x * inv), iy = Math.floor(pt.y * inv), iz = Math.floor(pt.z * inv);
      let hit = false;
      outer: for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            const bin = grid.get(key(ix + dx, iy + dy, iz + dz));
            if (!bin) continue;
            for (const o of bin) {
              if (o.fam !== pt.fam && (pt.x - o.x) ** 2 + (pt.y - o.y) ** 2 + (pt.z - o.z) ** 2 <= m2) {
                hit = true;
                break outer;
              }
            }
          }
        }
      }
      if (hit) interBoughOverlap++;
    }
  }

  const shy = tree.cambium?.shyness;
  const shootSteerPct = shy?.shootChecks ? +((100 * shy.shootSteered) / shy.shootChecks).toFixed(2) : 0;
  const sprayTrimPct = shy?.sprayChecks ? +((100 * shy.sprayTrimmed) / shy.sprayChecks).toFixed(2) : 0;
  return {
    crossings,
    apexClusters: clusters.length,
    interBoughTwigPct: twigCount ? +((100 * interBoughOverlap) / twigCount).toFixed(1) : 0,
    shootSteerPct,
    sprayTrimPct,
  };
}

export function measureTopologyAntiGaming(tree, bands) {
  const s = tree.skeleton;
  const c = tree.clumps;
  const tw = tree.cambium?.twigs;
  const count = s.count;
  const h = Math.max(0.1, tree.size.height);
  const cBase = Math.max(0, Math.min(h * 0.85, tree.size.crownBase ?? 0));
  const cSpan = Math.max(0.25, h - cBase);
  const live = (i) => !tree.nodeState || tree.nodeState[i] === 1;

  // 1. Woody Envelope Reach across lower / middle / upper crown bands
  const woodR = [0, 0, 0];
  const folRadii = [[], [], []];
  for (let i = 1; i < count; i++) {
    if (!live(i) || s.order[i] < 1 || s.order[i] > 3) continue;
    const b = Math.max(0, Math.min(2, Math.floor(((s.y[i] - cBase) / cSpan) * 3)));
    const r = Math.hypot(s.x[i], s.z[i]);
    if (r > woodR[b]) woodR[b] = r;
  }
  if (tw && tw.count > 0) {
    for (let k = 0; k < tw.count; k++) {
      const reach = 0.42 * Math.max(0.25, tw.scale[k]);
      const ty = tw.y[k] + 0.25 * reach * tw.dy[k];
      const b = Math.max(0, Math.min(2, Math.floor(((ty - cBase) / cSpan) * 3)));
      const tx = tw.x[k] + reach * tw.dx[k];
      const tz = tw.z[k] + reach * tw.dz[k];
      folRadii[b].push(Math.hypot(tx, tz));
    }
  } else {
    for (let k = 0; k < c.count; k++) {
      const b = Math.max(0, Math.min(2, Math.floor(((c.y[k] - cBase) / cSpan) * 3)));
      folRadii[b].push(Math.hypot(c.x[k], c.z[k]) + c.radius[k] * 0.5);
    }
  }
  const bandRatio = [1, 1, 1];
  for (let b = 0; b < 3; b++) {
    const arr = folRadii[b];
    if (!arr.length) continue;
    arr.sort((a, b2) => a - b2);
    const p90 = arr[Math.min(arr.length - 1, Math.floor(arr.length * 0.90))];
    bandRatio[b] = p90 > 0.14 ? Math.min(1.25, woodR[b] / p90) : 1;
  }
  const woodReachRatio = 0.5 * Math.min(...bandRatio) + 0.5 * mean(bandRatio);

  // 2. Multi-Order Hierarchy Continuity & Hub Pinch
  const ordLen = new Float64Array(7);
  const ordRadSum = new Float64Array(7);
  const ordRadCnt = new Uint32Array(7);
  const boughRootY = [];
  const octWeight = new Float64Array(8);
  let structEdges = 0;
  let cliffEdges = 0;
  const crownR = Math.max(0.25, tree.size.crownRadius ?? 0.25 * h);

  let trunkCx = 0, trunkCz = 0, trunkCn = 0;
  for (let i = 1; i < count; i++) {
    if (!live(i) || s.order[i] !== 0 || s.y[i] < cBase) continue;
    trunkCx += s.x[i];
    trunkCz += s.z[i];
    trunkCn++;
  }
  if (trunkCn > 0) { trunkCx /= trunkCn; trunkCz /= trunkCn; }

  for (let i = 1; i < count; i++) {
    const p = s.parent[i];
    if (p < 0 || !live(i)) continue;
    const ord = Math.min(6, s.order[i]);
    const segLen = Math.hypot(s.x[i] - s.x[p], s.y[i] - s.y[p], s.z[i] - s.z[p]);
    if (ord >= 1) {
      ordLen[ord] += segLen;
      ordRadSum[ord] += s.radius[i];
      ordRadCnt[ord]++;
    }
    if (s.order[i] === 1 && s.order[p] === 0) {
      boughRootY.push(s.y[p] / h);
    }
    if (s.order[p] >= 1 && s.radius[p] >= 0.015) {
      structEdges++;
      if (s.radius[p] >= 0.028 && s.radius[i] <= 0.015 && s.radius[i] / s.radius[p] < 0.35) {
        cliffEdges++;
      }
    }
    if (s.order[i] >= 1 && s.order[i] <= 3) {
      const rx = 0.5 * (s.x[i] + s.x[p]) - trunkCx;
      const rz = 0.5 * (s.z[i] + s.z[p]) - trunkCz;
      const rMid = Math.hypot(rx, rz);
      if (rMid >= 0.08 * crownR) {
        const az = ((Math.atan2(s.z[i] - trunkCz, s.x[i] - trunkCx) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        const oct = Math.floor(az / (Math.PI / 4)) & 7;
        octWeight[oct] += segLen * rMid;
      }
    }
  }
  const totalWoodLen = ordLen[1] + ordLen[2] + ordLen[3] + ordLen[4] + ordLen[5] + ordLen[6];
  const order2Share = totalWoodLen > 1e-6 ? ordLen[2] / totalWoodLen : 0;
  const order3Share = totalWoodLen > 1e-6 ? ordLen[3] / totalWoodLen : 0;
  const meanR1 = ordRadCnt[1] ? ordRadSum[1] / ordRadCnt[1] : 0;
  const missingOrdPen = (meanR1 > 0.025 && order2Share < 0.08 ? 0.35 : 0) + (meanR1 > 0.025 && order3Share < 0.05 ? 0.25 : 0);
  const taperContinuity = Math.max(0, Math.min(1, 1 - (cliffEdges / Math.max(1, structEdges)) * 1.8 - missingOrdPen));

  let hubPinchPenalty = 0;
  if (boughRootY.length >= 3 && cSpan / h > 0.42) {
    boughRootY.sort((a, b2) => a - b2);
    let maxWin = 0;
    for (let i = 0; i < boughRootY.length; i++) {
      let cnt = 0;
      for (let j = i; j < boughRootY.length && boughRootY[j] <= boughRootY[i] + 0.10; j++) cnt++;
      if (cnt > maxWin) maxWin = cnt;
    }
    const pinchFrac = maxWin / boughRootY.length;
    hubPinchPenalty = Math.max(0, Math.min(1, (pinchFrac - 0.38) / 0.42));
  }

  // 3. 360-degree Azimuthal Octant Balance & Fastigiate Profile
  const meanOct = mean(Array.from(octWeight));
  const minOct = Math.min(...octWeight);
  const stdOct = Math.sqrt(mean(Array.from(octWeight, (w) => (w - meanOct) ** 2)));
  const azimuthalSymmetry = meanOct > 1e-6
    ? Math.max(0, Math.min(1, 0.5 * (minOct / meanOct) + 0.5 * Math.max(0, 1 - stdOct / meanOct)))
    : 0;
  const fastigiateMaxWidth = bands && bands.length >= 24 ? Math.max(...bands.slice(2)) * 2 : 0;
  const midW = bands && bands.length >= 24 ? mean(bands.slice(8, 16)) * 2 : 0;
  const topW = bands && bands.length >= 24 ? mean(bands.slice(20, 24)) * 2 : 0;
  const fastigiateTopRatio = midW > 1e-4 ? topW / midW : 1;

  return {
    woodReachLow: +bandRatio[0].toFixed(3),
    woodReachMid: +bandRatio[1].toFixed(3),
    woodReachHigh: +bandRatio[2].toFixed(3),
    woodReachRatio: +woodReachRatio.toFixed(3),
    order2Share: +order2Share.toFixed(3),
    order3Share: +order3Share.toFixed(3),
    taperContinuity: +taperContinuity.toFixed(3),
    hubPinchPenalty: +hubPinchPenalty.toFixed(3),
    azimuthalSymmetry: +azimuthalSymmetry.toFixed(3),
    fastigiateMaxWidth: +fastigiateMaxWidth.toFixed(3),
    fastigiateTopRatio: +fastigiateTopRatio.toFixed(3),
  };
}

export function measure(tree, trace, photoTarget) {
  const s = tree.skeleton, c = tree.clumps, h = tree.size.height;
  if (!s.count || (!c.count && !(tree.cambium?.twigs?.count > 0)) || !(h > 0)) throw Error("Empty specimen");
  const kids = new Uint16Array(s.count), low = new Uint8Array(s.count);
  let stem = 0, start = 1, lowReach = 0, mid = 0, tips = 0, fineTips = 0, maxLiveY = 0, down = 0, dbh2 = 0;
  const angles = [], bends = [], daughters = [];
  const live = i => !tree.nodeState || tree.nodeState[i] === 1;
  for (let i = 1; i < s.count; i++) {
    if (s.parent[i] === -1 && !s.order[i]) continue; // A clump can have several root collars.
    if (s.parent[i] < 0 || s.parent[i] >= i || !(s.radius[i] > 0)) throw Error("Invalid branch attachment");
    if (live(i)) kids[s.parent[i]]++;
  }
  for (let i = 1; i < s.count; i++) {
    if (!live(i) || s.parent[i] < 0) continue;
    if (s.y[i] > maxLiveY) maxLiveY = s.y[i];
    const p = s.parent[i], g = s.parent[p], y = s.y[i] / h, r = s.radius[i] / h;
    const radial = Math.hypot(s.x[i], s.z[i]) / h;
    const x = s.x[i] - s.x[p], dy = s.y[i] - s.y[p], z = s.z[i] - s.z[p];
    const len = Math.hypot(x, dy, z);
    if (!s.order[i]) {
      stem = Math.max(stem, y);
      const cut = Math.min(1.3, h * 0.12);
      if (s.y[p] < cut && s.y[i] >= cut) {
        const t = (cut - s.y[p]) / dy;
        dbh2 += (s.radius[p] + t * (s.radius[i] - s.radius[p])) ** 2;
      }
      continue;
    }
    if (!kids[i]) {
      tips++;
      if (s.radius[i] <= 0.015) fineTips++;
      if (dy < -0.65 * len) down++;
    }
    if (r >= 0.003 && !s.order[p]) {
      start = Math.min(start, s.y[p] / h);
      angles.push(Math.atan2(Math.hypot(x, z), dy) * 180 / Math.PI);
    }
    if (y < 0.36 && r >= 0.0055) lowReach = Math.max(lowReach, radial);
    if (low[p] || (radial >= 0.17 && y < 0.36 && r >= 0.0028)) low[i] = 1;
    if (low[i] && y >= 0.4 && y <= 0.7 && radial >= 0.24 && r >= 0.00167 && r <= 0.00667) mid += len / h;
    if (r < 0.0025 || g < 0 || !s.order[p]) continue;
    if (kids[p] > 1) daughters.push(r * h / s.radius[p]);
    const u = s.x[p] - s.x[g], v = s.y[p] - s.y[g], w = s.z[p] - s.z[g];
    const denom = Math.hypot(u, v, w) * len;
    if (denom > 1e-9) bends.push(Math.acos(Math.min(1, Math.max(-1, (u*x + v*dy + w*z) / denom))) * 180 / Math.PI);
  }
  const { bands, azBalance } = grownOutline8Az(tree, 24);
  const { bands: bands20 } = grownOutline8Az(tree, 20);
  const grown10 = Array.from({ length: 10 }, (_, i) => 0.5 * (bands20[2 * i] + bands20[2 * i + 1]));
  const hasPhotoBands = photoTarget?.bands10 && photoTarget.bands10.filter(v => v > 0).length >= 6;
  const photoSilhouetteErr = hasPhotoBands
    ? mean(grown10.map((w, i) => Math.abs(w - photoTarget.bands10[i]))) / Math.max(0.08, Math.max(...photoTarget.bands10))
    : null;
  const width = Math.max(...bands);
  const tw = tree.cambium?.twigs;
  let base = 1, maxClumpTop = 0, clump = 0;
  if (tw && tw.count > 0) {
    for (let i = 0; i < tw.count; i++) {
      const sc = tw.scale[i];
      const py = tw.y[i] + 0.42 * sc * tw.dy[i];
      const r = 0.34 * sc;
      base = Math.min(base, (py - r) / h);
      maxClumpTop = Math.max(maxClumpTop, py + r);
    }
    for (let i = 0; i < c.count; i++) clump += c.radius[i] / h;
  } else {
    for (let i = 0; i < c.count; i++) {
      base = Math.min(base, (c.y[i] - c.radius[i]) / h);
      maxClumpTop = Math.max(maxClumpTop, c.y[i] + c.radius[i]);
      clump += c.radius[i] / h;
    }
  }
  const metrics = {
    spread: width * 2, shoulder: mean(bands.slice(17, 21)) / width, balance: azBalance,
    dbh: 2 * Math.sqrt(dbh2) / h, stem, hFrac: Math.max(maxLiveY, maxClumpTop) / h, start, angle: mean(angles), bend: mean(bends),
    daughter: mean(daughters), lowReach, mid, tips, fineTips, down: down / Math.max(1, tips),
    forks: countBoughForks(tree).substantialForks, base: Math.max(0, base),
    gap: porosity(c, h, tw), clump: clump / Math.max(1, c.count), clumps: c.count, nodes: s.count,
    ...measureStructural3D(tree),
    ...measureTopologyAntiGaming(tree, bands),
    ...(tree.cambium?.twigs ? shootCoverage(tree.cambium.twigs,h) : {}),
    ...(trace ? { outline: photoOutlineErr(bands, trace) } : {}),
    ...(photoSilhouetteErr != null ? { photoSilhouetteErr } : {}),
  };
  if (!Object.values(metrics).every(Number.isFinite)) throw Error("Non-finite tree measurements");
  return metrics;
}

export function specimen(sp, dna, seed) {
  const variant = variantFor(sp, seed);
  const t = performance.now();
  const tree = growCambiumTree({ ...sp, dna }, variant.size, variant.seed);
  const ms = performance.now() - t;
  return { seed, variant: variant.seed, ms, metrics: measure(tree, traceFor(sp.name), photoTargetFor(sp.name)) };
}

// The fill locus acts after branch growth. For a sweep, reuse the unfilled
// tree across candidate strengths on the fitting and selection sets only.
export function sweepSprays(sp, unfilled, seed, strengths) {
  const variant = variantFor(sp,seed);
  const start = performance.now();
  const tree = growCambiumTree({...sp,dna:unfilled},variant.size,variant.seed);
  const ms = performance.now() - start;
  const trace = traceFor(sp.name);
  const photoTarget = photoTargetFor(sp.name);
  const source = tree.cambium.twigs;
  const d = typeof unfilled === "string" ? decodeCambiumDna(unfilled) : unfilled;
  const botClamp = Math.max(
    d.foliageLobeDensity ?? 0,
    d.limbSubdivision ?? 0,
    d.crownEnvelope ?? 0,
    d.appressedHabit ?? 0,
  );
  return strengths.map(strength => {
    const twigs = {...source,scale:source.scale.slice()};
    fillSprays(twigs,tree.skeleton,tree.size.height,strength,botClamp);
    const filled = {
      ...tree,
      cambium: { ...tree.cambium, twigs },
    };
    return {seed,variant:variant.seed,ms,metrics:measure(filled,trace,photoTarget)};
  });
}
