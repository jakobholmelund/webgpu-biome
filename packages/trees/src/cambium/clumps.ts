// The leaf clumps of a crown made ideal (ideal.ts), for the looks that draw clumps and not sprays (the painterly, the
// sculpted, the drawn), and for every look far off: gathered from its sprays where they came to stand, each facing as
// its leaf mass does there. The clumps it was grown with, carried along with their wood, had the crown's outline and
// none of its masses: they lay across the gaps between them and faced every way.
import { crownLobes } from "../lobes.ts";
import type { Clumps, Skeleton, TwigInstances } from "../tree.ts";

/** How far apart two sprays that face opposite ways count beside where they are, in clumps' widths: one clump is not made of two masses' faces. */
const FACES = 0.55;
/** Rounds of drawing each clump to its sprays. */
const ROUNDS = 4;

/** How much larger or smaller than the mean a clump may be. */
const MOST = 1.45;

/**
 * As many clumps as the tree grew (`grown`), with as much leaf between them (their radii squared, summed): so the
 * crown is as dense as its kind's in a look whose marks are sized for it. `fill`: so many times that, for a crown
 * that was given boughs the tree had not. `billows`: gathered into so many round masses, the clumps on their skins:
 * the masses its sprays are laid in are not much larger than a clump, and in broad marks would not be seen. `cone`:
 * they face out from the stem, as a spire's whole side does, more than round the bough each is on.
 */
export function clumpsOfSprays(t: TwigInstances, sk: Skeleton, grown: Clumps, { fill = 1, billows = 0, cone = false } = {}): Clumps {
  const n = t.count, want = Math.min(Math.round(grown.count * fill), n);
  if (want < 2) return grown;
  const px = new Float32Array(n), py = new Float32Array(n), pz = new Float32Array(n), area = new Float32Array(n);
  const tx = t.x, ty = t.y, tz = t.z, tdx = t.dx, tdy = t.dy, tdz = t.dz, tScale = t.scale;
  const tLnx = t.lobeNx, tLny = t.lobeNy, tLnz = t.lobeNz, tSky = t.sky, tNode = t.nodeIndex;
  for (let i = 0; i < n; i++) {
    const sc = tScale[i], e = 0.55 * sc;
    px[i] = tx[i] + e * tdx[i];
    py[i] = ty[i] + e * tdy[i];
    pz[i] = tz[i] + e * tdz[i];
    area[i] = sc * sc;
  }
  // Starts: each the spray farthest from those before it, so the crown's rim and its small masses have theirs.
  const { seeds, width } = apart(px, py, pz, want);
  const turn = (FACES * Math.max(width, 0.05)) ** 2;
  const cx = new Float64Array(want), cy = new Float64Array(want), cz = new Float64Array(want);
  const cnx = new Float64Array(want), cny = new Float64Array(want), cnz = new Float64Array(want);
  for (let k = 0; k < want; k++) {
    const i = seeds[k];
    cx[k] = px[i]; cy[k] = py[i]; cz[k] = pz[i];
    cnx[k] = tLnx[i]; cny[k] = tLny[i]; cnz[k] = tLnz[i];
  }
  const of = new Int32Array(n), sum = new Float64Array(want * 11);
  const cube = Math.max(0.1, 1.6 * width);

  // Reusable dense 3D grid (<= 32768 cells, covers virtually all crowns with O(1) direct lookup)
  // + exact Int32 open-addressed hash fallback for huge sparse bounds, both preserving exact insertion order.
  let tableSize = 256;
  while (tableSize < want * 4) tableSize <<= 1;
  const tableMask = tableSize - 1;
  const cellEpochArr = new Int32Array(tableSize);
  const cellA = new Int32Array(tableSize);
  const cellB = new Int32Array(tableSize);
  const cellE = new Int32Array(tableSize);
  const cellHead = new Int32Array(tableSize);
  const cellTail = new Int32Array(tableSize);
  const entryNext = new Int32Array(want);
  const kA = new Int32Array(want), kB = new Int32Array(want), kE = new Int32Array(want);
  let denseCap = 0;
  let dEpoch = new Int32Array(0);
  let dHead = new Int32Array(0);
  let dTail = new Int32Array(0);

  for (let round = 0; ; round++) {
    const epoch = round + 1;
    let minA = 0x7fffffff, maxA = -0x7fffffff, minB = 0x7fffffff, maxB = -0x7fffffff, minE = 0x7fffffff, maxE = -0x7fffffff;
    for (let k = 0; k < want; k++) {
      const a = Math.floor(cx[k] / cube);
      const b = Math.floor(cy[k] / cube);
      const e = Math.floor(cz[k] / cube);
      kA[k] = a; kB[k] = b; kE[k] = e;
      if (a < minA) minA = a; if (a > maxA) maxA = a;
      if (b < minB) minB = b; if (b > maxB) maxB = b;
      if (e < minE) minE = e; if (e > maxE) maxE = e;
    }
    const nA = maxA - minA + 1, nB = maxB - minB + 1, nE = maxE - minE + 1;
    const totalCells = nA * nB * nE;
    const useDense = totalCells > 0 && totalCells <= 32768;
    if (useDense) {
      if (totalCells > denseCap) {
        denseCap = Math.max(totalCells, 4096);
        dEpoch = new Int32Array(denseCap);
        dHead = new Int32Array(denseCap);
        dTail = new Int32Array(denseCap);
      }
      const nAB = nA * nB;
      for (let k = 0; k < want; k++) {
        const slot = (kA[k] - minA) + nA * (kB[k] - minB) + nAB * (kE[k] - minE);
        entryNext[k] = -1;
        if (dEpoch[slot] !== epoch) {
          dEpoch[slot] = epoch;
          dHead[slot] = k;
          dTail[slot] = k;
        } else {
          entryNext[dTail[slot]] = k;
          dTail[slot] = k;
        }
      }
      sum.fill(0);
      for (let i = 0; i < n; i++) {
        const pxi = px[i], pyi = py[i], pzi = pz[i];
        const lnx = tLnx[i], lny = tLny[i], lnz = tLnz[i];
        const ax0 = Math.floor((pxi - cube) / cube);
        const ax1 = Math.floor(pxi / cube);
        const ax2 = Math.floor((pxi + cube) / cube);
        const ay0 = Math.floor((pyi - cube) / cube);
        const ay1 = Math.floor(pyi / cube);
        const ay2 = Math.floor((pyi + cube) / cube);
        const az0 = Math.floor((pzi - cube) / cube);
        const az1 = Math.floor(pzi / cube);
        const az2 = Math.floor((pzi + cube) / cube);
        let best = -1, near = Infinity;
        for (let ai = 0; ai < 3; ai++) {
          const ga = ai === 0 ? ax0 : ai === 1 ? ax1 : ax2;
          if (ga < minA || ga > maxA) continue;
          const offA = ga - minA;
          for (let bi = 0; bi < 3; bi++) {
            const gb = bi === 0 ? ay0 : bi === 1 ? ay1 : ay2;
            if (gb < minB || gb > maxB) continue;
            const offAB = offA + nA * (gb - minB);
            for (let ei = 0; ei < 3; ei++) {
              const ge = ei === 0 ? az0 : ei === 1 ? az1 : az2;
              if (ge < minE || ge > maxE) continue;
              const slot = offAB + nAB * (ge - minE);
              if (dEpoch[slot] !== epoch) continue;
              for (let k = dHead[slot]; k >= 0; k = entryNext[k]) {
                const dx = pxi - cx[k], dy = pyi - cy[k], dz = pzi - cz[k];
                const d = dx * dx + dy * dy + dz * dz + turn * (1 - (lnx * cnx[k] + lny * cny[k] + lnz * cnz[k]));
                if (d < near) { near = d; best = k; }
              }
            }
          }
        }
        if (best < 0) {
          for (let k = 0; k < want; k++) {
            const dx = pxi - cx[k], dy = pyi - cy[k], dz = pzi - cz[k];
            const d = dx * dx + dy * dy + dz * dz + turn * (1 - (lnx * cnx[k] + lny * cny[k] + lnz * cnz[k]));
            if (d < near) { near = d; best = k; }
          }
        }
        of[i] = best;
        const o = best * 11, w = area[i];
        sum[o] += w * pxi;
        sum[o + 1] += w * pyi;
        sum[o + 2] += w * pzi;
        sum[o + 3] += w * lnx;
        sum[o + 4] += w * lny;
        sum[o + 5] += w * lnz;
        sum[o + 6] += w * tdx[i];
        sum[o + 7] += w * tdy[i];
        sum[o + 8] += w * tdz[i];
        sum[o + 9] += w * tSky[i];
        sum[o + 10] += w;
      }
    } else {
      for (let k = 0; k < want; k++) {
        const a = kA[k], b = kB[k], e = kE[k];
        let slot = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(e, 83492791)) & tableMask;
        while (cellEpochArr[slot] === epoch && (cellA[slot] !== a || cellB[slot] !== b || cellE[slot] !== e)) slot = (slot + 1) & tableMask;
        entryNext[k] = -1;
        if (cellEpochArr[slot] !== epoch) {
          cellEpochArr[slot] = epoch;
          cellA[slot] = a; cellB[slot] = b; cellE[slot] = e;
          cellHead[slot] = k;
          cellTail[slot] = k;
        } else {
          entryNext[cellTail[slot]] = k;
          cellTail[slot] = k;
        }
      }
      sum.fill(0);
      for (let i = 0; i < n; i++) {
        const pxi = px[i], pyi = py[i], pzi = pz[i];
        const lnx = tLnx[i], lny = tLny[i], lnz = tLnz[i];
        const ax0 = Math.floor((pxi - cube) / cube);
        const ax1 = Math.floor(pxi / cube);
        const ax2 = Math.floor((pxi + cube) / cube);
        const ay0 = Math.floor((pyi - cube) / cube);
        const ay1 = Math.floor(pyi / cube);
        const ay2 = Math.floor((pyi + cube) / cube);
        const az0 = Math.floor((pzi - cube) / cube);
        const az1 = Math.floor(pzi / cube);
        const az2 = Math.floor((pzi + cube) / cube);
        let best = -1, near = Infinity;
        for (let ai = 0; ai < 3; ai++) {
          const ga = ai === 0 ? ax0 : ai === 1 ? ax1 : ax2;
          const ha = Math.imul(ga, 73856093);
          for (let bi = 0; bi < 3; bi++) {
            const gb = bi === 0 ? ay0 : bi === 1 ? ay1 : ay2;
            const hab = ha ^ Math.imul(gb, 19349663);
            for (let ei = 0; ei < 3; ei++) {
              const ge = ei === 0 ? az0 : ei === 1 ? az1 : az2;
              let slot = (hab ^ Math.imul(ge, 83492791)) & tableMask;
              while (cellEpochArr[slot] === epoch) {
                if (cellA[slot] === ga && cellB[slot] === gb && cellE[slot] === ge) {
                  for (let k = cellHead[slot]; k >= 0; k = entryNext[k]) {
                    const dx = pxi - cx[k], dy = pyi - cy[k], dz = pzi - cz[k];
                    const d = dx * dx + dy * dy + dz * dz + turn * (1 - (lnx * cnx[k] + lny * cny[k] + lnz * cnz[k]));
                    if (d < near) { near = d; best = k; }
                  }
                  break;
                }
                slot = (slot + 1) & tableMask;
              }
            }
          }
        }
        if (best < 0) {
          for (let k = 0; k < want; k++) {
            const dx = pxi - cx[k], dy = pyi - cy[k], dz = pzi - cz[k];
            const d = dx * dx + dy * dy + dz * dz + turn * (1 - (lnx * cnx[k] + lny * cny[k] + lnz * cnz[k]));
            if (d < near) { near = d; best = k; }
          }
        }
        of[i] = best;
        const o = best * 11, w = area[i];
        sum[o] += w * pxi;
        sum[o + 1] += w * pyi;
        sum[o + 2] += w * pzi;
        sum[o + 3] += w * lnx;
        sum[o + 4] += w * lny;
        sum[o + 5] += w * lnz;
        sum[o + 6] += w * tdx[i];
        sum[o + 7] += w * tdy[i];
        sum[o + 8] += w * tdz[i];
        sum[o + 9] += w * tSky[i];
        sum[o + 10] += w;
      }
    }
    for (let k = 0; k < want; k++) {
      const o = k * 11, w = sum[o + 10];
      if (w <= 0) continue;
      const d = Math.hypot(sum[o + 3], sum[o + 4], sum[o + 5]) || 1;
      cx[k] = sum[o] / w;
      cy[k] = sum[o + 1] / w;
      cz[k] = sum[o + 2] / w;
      cnx[k] = sum[o + 3] / d;
      cny[k] = sum[o + 4] / d;
      cnz[k] = sum[o + 5] / d;
    }
    if (round === ROUNDS) break;
  }

  // The wood each hangs on: its own spray's nearest its middle.
  const node = new Int32Array(want).fill(-1), near = new Float32Array(want).fill(Infinity);
  for (let i = 0; i < n; i++) {
    const k = of[i], dx = px[i] - cx[k], dy = py[i] - cy[k], dz = pz[i] - cz[k];
    const d = dx * dx + dy * dy + dz * dz;
    if (d < near[k]) { near[k] = d; node[k] = tNode[i]; }
  }
  const kept = new Int32Array(want);
  let m = 0;
  for (let k = 0; k < want; k++) if (node[k] >= 0) kept[m++] = k;
  let grownSumR2 = 0;
  for (let i = 0; i < grown.radius.length; i++) { const r = grown.radius[i]; grownSumR2 += r * r; }
  const leaf = fill * grownSumR2, mean = Math.sqrt(leaf / m);
  // (By how much leaf each gathered, within limits; then all to the leaf the crown has.)
  const weight = new Float64Array(m);
  let wSumSq = 0;
  for (let i = 0; i < m; i++) {
    const w = Math.sqrt(sum[kept[i] * 11 + 10]);
    weight[i] = w;
    wSumSq += w * w;
  }
  const usual = Math.sqrt(wSumSq / m) || 1;
  const radius = new Float32Array(m);
  const invMost = 1 / MOST;
  let radSumSq = 0;
  for (let i = 0; i < m; i++) {
    const r = mean * Math.min(MOST, Math.max(invMost, weight[i] / usual));
    radius[i] = r;
    const rf = radius[i];
    radSumSq += rf * rf;
  }
  const fit = Math.sqrt(leaf / radSumSq);
  const outRadius = new Float32Array(m);
  for (let i = 0; i < m; i++) outRadius[i] = radius[i] * fit;
  const out: Clumps = {
    count: m,
    x: new Float32Array(m), y: new Float32Array(m), z: new Float32Array(m),
    radius: outRadius,
    nx: new Float32Array(m), ny: new Float32Array(m), nz: new Float32Array(m),
    node: new Int32Array(m),
    depth: new Float32Array(m),
    tx: new Float32Array(m), ty: new Float32Array(m), tz: new Float32Array(m),
  };
  const skX0 = sk.x[0], skZ0 = sk.z[0];
  for (let i = 0; i < m; i++) {
    const k = kept[i], o = k * 11;
    const x = cx[k], y = cy[k], z = cz[k], a = cnx[k], b = cny[k], e = cnz[k];
    const j = node[k], p = sk.parent[j];
    out.x[i] = x;
    out.y[i] = Math.max(y, 0.96 * outRadius[i] + 0.01);
    out.z[i] = z;
    const away = cone ? 1.2 / (Math.hypot(x - skX0, z - skZ0) || 1) : 0;
    const nx = a + away * (x - skX0), nz = e + away * (z - skZ0), l = Math.hypot(nx, b, nz) || 1;
    out.nx[i] = nx / l; out.ny[i] = b / l; out.nz[i] = nz / l;
    out.node[i] = j;
    // (As deep as a grown clump of so much sky: 0.25 in the open, 0.75 in the dark of the crown.)
    out.depth[i] = 0.78 - 0.56 * (sum[o + 9] / sum[o + 10]);
    let d0 = sum[o + 6], d1 = sum[o + 7], d2 = sum[o + 8];
    let long = Math.hypot(d0, d1, d2);
    // (Sprays that point every way say nothing: its wood's own way.)
    if (long < 0.2 * sum[o + 10] && p >= 0) {
      d0 = sk.x[j] - sk.x[p]; d1 = sk.y[j] - sk.y[p]; d2 = sk.z[j] - sk.z[p];
      long = Math.hypot(d0, d1, d2);
    }
    if (long < 1e-9) { d0 = 0; d1 = 1; d2 = 0; long = 1; }
    out.tx[i] = d0 / long; out.ty[i] = d1 / long; out.tz[i] = d2 / long;
  }
  if (billows > 1) billow(out, billows);
  return out;
}

/**
 * `want` of these points, the highest first and then each time the one farthest from those before it (of two as far,
 * the first in their list), and how far off the last look found the farthest left (`width`). The points stand in cubes,
 * each with its farthest: a new start is no nearer to those in most of them than what they have.
 */
function apart(px: Float32Array, py: Float32Array, pz: Float32Array, want: number): { seeds: Int32Array; width: number } {
  const n = px.length, least = new Float32Array(n).fill(Infinity), seeds = new Int32Array(want);
  let lo0 = Infinity, lo1 = Infinity, lo2 = Infinity, hi0 = -Infinity, hi1 = -Infinity, hi2 = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = px[i], y = py[i], z = pz[i];
    if (x < lo0) lo0 = x; if (x > hi0) hi0 = x;
    if (y < lo1) lo1 = y; if (y > hi1) hi1 = y;
    if (z < lo2) lo2 = z; if (z > hi2) hi2 = z;
  }
  const side = Math.max(1e-6, Math.max(hi0 - lo0, hi1 - lo1, hi2 - lo2) / 12);
  // Keys are in [0, 12] per axis -> 16*16*16 = 4096 possible cells!
  const cellIndex = new Int32Array(4096).fill(-1);
  const cellCountArr = new Int32Array(4096);
  const ptCell = new Int32Array(n);
  let numCells = 0;
  for (let i = 0; i < n; i++) {
    const key = (Math.floor((px[i] - lo0) / side) * 16 + Math.floor((py[i] - lo1) / side)) * 16 + Math.floor((pz[i] - lo2) / side);
    let ci = cellIndex[key];
    if (ci < 0) {
      ci = numCells++;
      cellIndex[key] = ci;
    }
    ptCell[i] = ci;
    cellCountArr[ci]++;
  }
  const cellStart = new Int32Array(numCells + 1);
  for (let c = 0; c < numCells; c++) cellStart[c + 1] = cellStart[c] + cellCountArr[c];
  const cellCursor = cellStart.slice(0, numCells);
  const cellPts = new Int32Array(n);
  const boxMinX = new Float64Array(numCells).fill(Infinity), boxMaxX = new Float64Array(numCells).fill(-Infinity);
  const boxMinY = new Float64Array(numCells).fill(Infinity), boxMaxY = new Float64Array(numCells).fill(-Infinity);
  const boxMinZ = new Float64Array(numCells).fill(Infinity), boxMaxZ = new Float64Array(numCells).fill(-Infinity);
  for (let i = 0; i < n; i++) {
    const ci = ptCell[i];
    cellPts[cellCursor[ci]++] = i;
    const x = px[i], y = py[i], z = pz[i];
    if (x < boxMinX[ci]) boxMinX[ci] = x; if (x > boxMaxX[ci]) boxMaxX[ci] = x;
    if (y < boxMinY[ci]) boxMinY[ci] = y; if (y > boxMaxY[ci]) boxMaxY[ci] = y;
    if (z < boxMinZ[ci]) boxMinZ[ci] = z; if (z > boxMaxZ[ci]) boxMaxZ[ci] = z;
  }
  const cellFar = new Float64Array(numCells).fill(Infinity);
  const cellFirst = new Int32Array(numCells);
  for (let c = 0; c < numCells; c++) cellFirst[c] = cellPts[cellStart[c]];

  let next = 0, width = 1;
  for (let i = 1; i < n; i++) if (py[i] > py[next]) next = i;
  for (let k = 0; k < want; k++) {
    seeds[k] = next;
    const x = px[next], y = py[next], z = pz[next];
    let far = -1, at = 0;
    for (let c = 0; c < numCells; c++) {
      const dx = x < boxMinX[c] ? boxMinX[c] - x : x > boxMaxX[c] ? x - boxMaxX[c] : 0;
      const dy = y < boxMinY[c] ? boxMinY[c] - y : y > boxMaxY[c] ? y - boxMaxY[c] : 0;
      const dz = z < boxMinZ[c] ? boxMinZ[c] - z : z > boxMaxZ[c] ? z - boxMaxZ[c] : 0;
      let cFar = cellFar[c], cFirst = cellFirst[c];
      // (With room for the rounding of what is kept.)
      if ((dx * dx + dy * dy + dz * dz) * (1 - 1e-6) <= cFar) {
        cFar = -1;
        const end = cellStart[c + 1];
        for (let p = cellStart[c]; p < end; p++) {
          const i = cellPts[p];
          const ux = px[i] - x, uy = py[i] - y, uz = pz[i] - z;
          const d = ux * ux + uy * uy + uz * uz;
          if (d < least[i]) least[i] = d;
          const li = least[i];
          if (li > cFar) { cFar = li; cFirst = i; }
        }
        cellFar[c] = cFar;
        cellFirst[c] = cFirst;
      }
      if (cFar > far || (cFar === far && cFirst < at)) { far = cFar; at = cFirst; }
    }
    next = at;
    width = Math.sqrt(far);
  }
  return { seeds, width };
}

/** Turn the clumps of each of the crown's great masses to face out of it, and draw in those that stand out of its round skin. (None is pushed out: that broke the crown's outline.) */
function billow(cl: Clumps, count: number): void {
  const masses = crownLobes(cl, count), mCount = masses.length;
  const of = new Int32Array(cl.count), far = new Float32Array(cl.count);
  const by: number[][] = new Array(mCount);
  for (let g = 0; g < mCount; g++) by[g] = [];
  const clx = cl.x, cly = cl.y, clz = cl.z;
  for (let i = 0; i < cl.count; i++) {
    far[i] = Infinity;
    const xi = clx[i], yi = cly[i], zi = clz[i];
    for (let g = 0; g < mCount; g++) {
      const m = masses[g];
      const d = Math.hypot(xi - m.x, yi - m.y, zi - m.z);
      if (d < far[i]) { far[i] = d; of[i] = g; }
    }
    by[of[i]].push(far[i]);
  }
  const skin = new Float64Array(mCount);
  for (let g = 0; g < mCount; g++) {
    const d = by[g];
    d.sort((p, q) => p - q);
    skin[g] = d[Math.floor(0.7 * d.length)] ?? 0;
  }
  for (let i = 0; i < cl.count; i++) {
    const g = of[i], m = masses[g], r = skin[g], d = far[i];
    // (Those in its middle stay there: they close the gaps between its outer ones.)
    if (!(r > 0) || d < 0.45 * r) continue;
    const s = d > r ? (d + 0.6 * (r - d)) / d : 1;
    const wx = (clx[i] - m.x) / d, wy = (cly[i] - m.y) / d, wz = (clz[i] - m.z) / d;
    clx[i] = m.x + (clx[i] - m.x) * s;
    cly[i] = Math.max(m.y + (cly[i] - m.y) * s, 0.96 * cl.radius[i] + 0.01);
    clz[i] = m.z + (clz[i] - m.z) * s;
    const nx = cl.nx[i] + 1.5 * wx, ny = cl.ny[i] + 1.5 * wy, nz = cl.nz[i] + 1.5 * wz, l = Math.hypot(nx, ny, nz) || 1;
    cl.nx[i] = nx / l; cl.ny[i] = ny / l; cl.nz[i] = nz / l;
  }
}

/** Two clumps make one crown whose middles are nearer than this share of their radii together. */
export const TOUCHES = 0.74;

/**
 * Clumps with none clear of the crown: a ball of leaves on a stick is a mistake to the eye in a look that draws clumps, where
 * the sprays themselves, on the same shoot, are none. Those that hang together with no more than a few others are drawn in to
 * the crown until they touch it, the nearest first, with the ones they hang together with.
 */
export function drawnTogether(cl: Clumps): Clumps {
  const n = cl.count, out = { ...cl, x: cl.x.slice(), y: cl.y.slice(), z: cl.z.slice() }, { x, y, z } = out, r = cl.radius;
  const gap = (i: number, k: number): number => Math.sqrt((x[i] - x[k]) ** 2 + (y[i] - y[k]) ** 2 + (z[i] - z[k]) ** 2) - TOUCHES * (r[i] + r[k]);
  const of = new Int32Array(n).fill(-1), groups: number[][] = [];
  for (let i = 0; i < n; i++) {
    if (of[i] >= 0) continue;
    const group = [i];
    of[i] = groups.length;
    for (const a of group) for (let b = 0; b < n; b++) if (of[b] < 0 && gap(a, b) < 0) { of[b] = of[i]; group.push(b); }
    groups.push(group);
  }
  groups.sort((a, b) => b.length - a.length || a[0] - b[0]);
  // (For each group how far it is from the crown, and by which two clumps: what joins the crown can only bring it nearer.)
  let joined = groups.shift() ?? [];
  const left = groups.map((of) => ({ of, d: Infinity, i: 0, k: 0 }));
  while (left.length) {
    for (const g of left) for (const i of g.of) for (const k of joined) { const d = gap(i, k); if (d < g.d) [g.d, g.i, g.k] = [d, i, k]; }
    const at = left.reduce((p, g, q) => (g.d < left[p].d ? q : p), 0), [{ of: group, d, i, k }] = left.splice(at, 1);
    const by = Math.max(0, d) / (Math.sqrt((x[i] - x[k]) ** 2 + (y[i] - y[k]) ** 2 + (z[i] - z[k]) ** 2) || 1), way = [(x[k] - x[i]) * by, (y[k] - y[i]) * by, (z[k] - z[i]) * by];
    for (const g of group) { x[g] += way[0]; y[g] = Math.max(y[g] + way[1], 0.96 * r[g] + 0.01); z[g] += way[2]; }
    joined = group;
  }
  return out;
}

/** How deep in the crown a clump in the open is said to be, and one with leaves all over it; and how much what is over it counts. */
const OPEN_DEPTH = 0.28, UNDER_DEPTH = 0.74, SHADES = 1.8;

/**
 * Clumps each as deep in the crown as the others over it make it: for a crown whose sprays know no more of their light than
 * that there is little, so that by them its top would be as dark as its middle.
 */
export function inItsShade(cl: Clumps): Clumps {
  const depth = Float32Array.from({ length: cl.count }, (_, i) => {
    let over = 0;
    for (let k = 0; k < cl.count; k++) {
      const up = cl.y[k] - cl.y[i], d2 = (cl.x[k] - cl.x[i]) ** 2 + up * up + (cl.z[k] - cl.z[i]) ** 2;
      if (k !== i && up > 0) over += (cl.radius[k] ** 2 / Math.max(d2, cl.radius[k] ** 2)) * (up / Math.sqrt(d2)) ** 2;
    }
    return OPEN_DEPTH + (UNDER_DEPTH - OPEN_DEPTH) * (1 - Math.exp(-SHADES * over));
  });
  return { ...cl, depth };
}

/** What each of these clumps has of what was said of others (`values`, by clump): the nearest one's. */
export function fromNearest(clumps: Clumps, others: Clumps, values: Float32Array): Float32Array {
  const n = clumps.count, m = others.count;
  const out = new Float32Array(n);
  const cx = clumps.x, cy = clumps.y, cz = clumps.z;
  const ox = others.x, oy = others.y, oz = others.z;
  for (let i = 0; i < n; i++) {
    const xi = cx[i], yi = cy[i], zi = cz[i];
    let best = 0, near = Infinity;
    for (let k = 0; k < m; k++) {
      const dx = ox[k] - xi, dy = oy[k] - yi, dz = oz[k] - zi;
      const d = dx * dx + dy * dy + dz * dz;
      if (d < near) { near = d; best = k; }
    }
    out[i] = values[best];
  }
  return out;
}
