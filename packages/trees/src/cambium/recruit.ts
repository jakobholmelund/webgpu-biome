import { Random, hashSeed } from "../random.ts";
import type { CambiumDna } from "./dna.ts";
import type { SkyGrid } from "./sky.ts";

interface Crown {
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  radius: Float32Array;
  order: Uint8Array;
  state: Uint8Array;
  kids: Int32Array;
  stress: Float32Array;
  azimuth: Float32Array;
}

type Add = (p: number, x: number, y: number, z: number, r: number, order: number,
  sky: number, azimuth: number, young: number, taper: number) => number;

interface Bid {
  parent: number;
  x: number;
  y: number;
  z: number;
  score: number;
}

export const MAX_RECRUITS = 512;

/**
 * Last flush on the settled skeleton. Live buds compete for light pockets.
 * Terminal density is independent of the coarser shared sky grid, which also
 * includes neighbouring trees. A winner consumes space for the whole family
 * of shoots it produces. All dimensions here are pre-fit, in tree space.
 */
export function recruitCrown(
  dna: CambiumDna, seed: number, origin: readonly [number, number, number], grid: SkyGrid,
  wood: Crown, count: number, height: number, extent: number, add: Add,
): void {
  const { x, y, z, radius, order, state, kids, stress, azimuth } = wood;
  const budget = Math.floor(Math.min(count * 0.12, MAX_RECRUITS) * (dna.crownRecruitment ?? 0));
  if (budget < 5) return;

  // Estimate the crown envelope from live terminal wood. Span missing
  // levels between tiers, but never extend a lower skirt up into a spire.
  const levels = 18;
  const band = (h: number) => Math.max(0, Math.min(levels - 1, Math.floor(levels * h / Math.max(0.1, height))));
  const width = new Float32Array(levels);
  const tips = new Uint32Array(levels);
  let gridHeight = Math.max(0.1, height);
  let gridExtent = Math.max(0.1, extent);
  for (let i = 1; i < count; i++) {
    if (state[i] !== 1 || y[i] < 0) continue;
    if (y[i] > gridHeight) gridHeight = y[i];
    const ax = Math.abs(x[i]), az = Math.abs(z[i]);
    if (ax > gridExtent) gridExtent = ax;
    if (az > gridExtent) gridExtent = az;
  }
  const cell = Math.max(0.05, height * 0.04, extent * 0.15);
  const yRows = Math.ceil(gridHeight / cell) + 6;
  const stride = Math.ceil(2 * gridExtent / cell) + 6;
  const space = new Float32Array(stride * stride * yRows);
  const clampCoord = (v: number, lim: number) => Math.max(0, Math.min(lim - 1, v));
  const coords = (a: number, b: number, c: number): [number, number, number] => [
    clampCoord(Math.floor((a + gridExtent) / cell) + 2, stride),
    clampCoord(Math.floor(b / cell) + 2, yRows),
    clampCoord(Math.floor((c + gridExtent) / cell) + 2, stride),
  ];
  const index = (a: number, b: number, c: number) => {
    const [gx, gy, gz] = coords(a, b, c);
    return (gy * stride + gx) * stride + gz;
  };
  function shade(a: number, b: number, c: number, weight: number) {
    const [gx, gy, gz] = coords(a, b, c);
    for (let u = -1; u <= 1; u++) {
      const ny = gy + u;
      if (ny < 0 || ny >= yRows) continue;
      for (let v = -1; v <= 1; v++) {
        const nx = gx + v;
        if (nx < 0 || nx >= stride) continue;
        for (let w = -1; w <= 1; w++) {
          const nz = gz + w;
          if (nz < 0 || nz >= stride) continue;
          space[(ny * stride + nx) * stride + nz] += weight / (1 + 3 * (u * u + v * v + w * w));
        }
      }
    }
  }
  let total = 0;
  for (let i = 1; i < count; i++) {
    if (state[i] !== 1 || kids[i] || !order[i] || y[i] < 0 || stress[i] > 0.88) continue;
    const k = band(y[i]);
    width[k] = Math.max(width[k], Math.hypot(x[i], z[i]));
    tips[k]++;
    total++;
    shade(x[i], y[i], z[i], 1);
  }
  if (total < 6) return;
  let low = 0, high = levels - 1;
  for (let n = 0; low < high && n + tips[low] < 0.03 * total; low++) n += tips[low];
  while (high > low && !tips[high]) high--;
  if (high <= low) return;
  const floor = Math.max(dna.clearStemFraction ?? 0, low / levels) * height;
  const dominance = dna.apicalDominance ** 3;
  const upper = width.slice();
  for (let i = high - 1; i >= low; i--) upper[i] = Math.max(upper[i], upper[i + 1]);
  let lower = 0;
  for (let i = low; i <= high; i++) {
    lower = Math.max(lower, width[i]);
    const shoulder = Math.min(upper[i], lower);
    width[i] = Math.min(extent, shoulder + cell * 0.65 * (1 - dominance));
  }

  const rng = new Random(hashSeed(seed) ^ 0x365ad8c5);
  const sky = (a: number, b: number, c: number) => grid.sampleSky(a + origin[0], b + origin[1], c + origin[2]);
  const minLight = 0.055 + 0.24 * (1 - dna.shadeTolerance);
  const reach = Math.min(height * 0.34, extent * 0.91, 11 * dna.internodeLen);
  const bids: Bid[] = [];
  for (let i = 1; i < count; i++) {
    if (state[i] !== 1 || kids[i] !== 1 || order[i] > 4 || y[i] < floor || stress[i] > 0.8) continue;
    // Dormant trunk buds are confined to the existing crown break.
    if (!order[i] && (dna.scaffoldPlanForks || y[i] < floor + dominance * (height - floor))) continue;
    const radial = Math.hypot(x[i], z[i]);
    const angle = radial > 0.12 * extent ? Math.atan2(z[i], x[i]) : azimuth[i];
    const support = Math.min(1, 40 * radius[i] / height);
    const length = reach * Math.min(1, 0.32 + 4.8 * support);
    let best: Bid | undefined;
    for (let k = 0; k < 12; k++) {
      const az = angle + rng.range(-1, 1) * (radial > 0.12 * extent ? 1.55 : Math.PI);
      const lift = (k % 4 + rng.next()) * 0.24 * (1 - 0.62 * dominance);
      const run = length * rng.range(0.47, 1);
      const horizontal = run * Math.sqrt(1 - lift * lift);
      const a = x[i] + horizontal * Math.cos(az), b = y[i] + lift * run, c = z[i] + horizontal * Math.sin(az);
      const j = band(b), r = Math.hypot(a, c);
      if (b > (0.985 - 0.19 * dominance) * height || j > high || r > width[j] || r < 0.18 * width[j]) continue;
      const crowd = space[index(a,b,c)];
      if (crowd > 2) continue;
      const light = sky(a,b,c);
      if (light < minLight) continue;
      const gap = 1 / (1 + tips[j] * (high - low + 1) / total);
      const exposure = Math.pow(light, 0.45 + dna.phototropism);
      // A strong parent can supply a long branch across a shaded gap.
      // Higher-order, weaker axes compete for shorter extensions.
      const supply = (0.58 + 0.42 * support) * (1 - 0.08 * order[i]);
      const score = exposure * supply * (0.18 + gap * gap) * (0.4 + 0.6 * run / reach) *
        (0.68 + 0.32 * r / width[j]) * (1 - stress[i]) / (1 + crowd);
      if (!best || score > best.score) best = {parent:i, x:a, y:b, z:c, score};
    }
    if (best) bids.push(best);
  }
  bids.sort((a,b) => b.score - a.score || a.parent - b.parent);

  let remaining = budget;
  const blocked = (i: number, a: number, b: number, c: number) => {
    if (!grid.hasObstacles) return false;
    for (let t = 0.25; t <= 1; t += 0.25) {
      if (grid.obstacleForce(origin[0] + x[i] + t * (a - x[i]), origin[1] + y[i] + t * (b - y[i]),
        origin[2] + z[i] + t * (c - z[i])).blocked) return true;
    }
    return false;
  };
  for (const bid of bids) {
    if (remaining < 5) break;
    if (space[index(bid.x, bid.y, bid.z)] > 2) continue;
    const p = bid.parent;
    const dx = bid.x - x[p], dy = bid.y - y[p], dz = bid.z - z[p];
    const run = Math.hypot(dx, dy, dz);
    const az = Math.atan2(dz, dx);
    const steps = Math.max(3, Math.min(7, Math.round(run / dna.internodeLen), remaining - 2));
    const step = run / steps;
    // Only fine wood is eligible. No retroactive pipe growth on the scaffold.
    const base = Math.min(0.0022 * height, radius[p] * 0.57);
    const bend = rng.range(-0.13, 0.13) * run;
    const start = Math.ceil(0.45 * steps);
    let parent = p;
    for (let s = 1; s <= steps; s++) {
      const f = s / steps, offset = bend * Math.sin(Math.PI * f);
      const a = x[p] + f * dx - offset * Math.sin(az);
      const b = y[p] + f * dy - 0.32 * run * f * (1 - f);
      const c = z[p] + f * dz + offset * Math.cos(az);
      if (b < floor || blocked(parent,a,b,c)) break;
      const j = add(parent,a,b,c,base * (1 - 0.6*f),order[p]+1,sky(a,b,c),az,+(s >= start),0.94);
      if (j < 0) return;
      parent = j;
      remaining--;
      if (s < start || s === steps || remaining <= steps - s) continue;
      // Stagger daughters around the same opening. Compact crowns keep
      // them closer to the shared axis. Respect the light at each exit.
      const side = az + (s % 2 ? 1 : -1) * rng.range(0.75, 1.5);
      const d = step * rng.range(0.85, 1.55) * (1 - 0.45 * dna.subCrownClumping);
      const u = a + d * Math.cos(side), v = b + d * (0.65 - 0.55 * dna.lateralPlagiotropism), w = c + d * Math.sin(side);
      if (v > height || Math.hypot(u,w) > extent || blocked(j,u,v,w)) continue;
      const light = sky(u,v,w);
      if (light < minLight) continue;
      if (add(j,u,v,w,radius[j]*0.52,order[j]+1,light,side,1,0.6) < 0) return;
      remaining--;
    }
    if (parent !== p) shade(x[parent],y[parent],z[parent],16);
  }
}

interface Sprays {
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  dx: Float32Array;
  dy: Float32Array;
  dz: Float32Array;
  scale: Float32Array;
  sky: Float32Array;
  priority: Uint8Array;
}

/**
 * Spend the shoot budget on distinct lit patches before overlapping sprays.
 * Keep terminal shoots ahead of optional secondaries when pruning. Disperse
 * patch representatives across the power-of-two strides used at distance.
 * Return source indices so every attachment, light and wind attribute follows.
 */
export function competeForLight(s: Sprays, count: number, established: number, limit: number): Int32Array {
  if (count <= 0 || limit <= 0) return new Int32Array(0);
  let length = 0;
  for (let i = 0; i < count; i++) length += s.scale[i];
  const cell = Math.max(0.1, length / count * 0.65);
  const score = new Float32Array(count);
  const patch = new Int32Array(count);
  const order = new Int32Array(count);
  let primary = 0;
  for (let i = 0; i < count; i++) {
    const mid = 0.44 * s.scale[i];
    const a = Math.floor((s.x[i] + mid * s.dx[i]) / cell);
    const b = Math.floor((s.y[i] + mid * s.dy[i]) / cell);
    const c = Math.floor((s.z[i] + mid * s.dz[i]) / cell);
    patch[i] = (a * 1024 + b) * 1024 + c;
    score[i] = s.scale[i] * (0.55 + 0.45 * s.sky[i]);
    if (s.priority[i] === 2) primary++;
    order[i] = i;
  }
  order.sort((i,j) => score[j] - score[i] || i - j);
  let vCap = 256;
  while (vCap < count * 2) vCap <<= 1;
  const vMask = vCap - 1;
  const vUsed = new Uint8Array(vCap);
  const vKeys = new Int32Array(vCap);
  const vCnt = new Int32Array(vCap);
  for (let q = 0; q < count; q++) {
    const i = order[q], pk = patch[i];
    let slot = Math.imul(pk, 0x9e3779b1) & vMask;
    while (vUsed[slot] && vKeys[slot] !== pk) slot = (slot + 1) & vMask;
    let n = 0;
    if (!vUsed[slot]) { vUsed[slot] = 1; vKeys[slot] = pk; vCnt[slot] = 1; }
    else { n = vCnt[slot]; vCnt[slot] = n + 1; }
    score[i] /= 1 + n * 0.65;
  }
  const capacity = Math.min(limit, count, Math.max(primary, Math.floor(1.12 * established)));
  const byLight = (i: number, j: number) => score[j] - score[i] || i - j;
  if (capacity < count) {
    order.sort((i,j) => +(s.priority[j] === 2) - +(s.priority[i] === 2) || byLight(i,j));
  }
  // Give equally populated layers the same share at each distance. A
  // global light sort would discard whole shaded lower boughs at once.
  const kept = order.subarray(0, capacity).sort((i,j) => s.y[i] - s.y[j] || i - j);
  const result = new Int32Array(capacity);
  for (let start = 0; start < capacity; start += 32) {
    const end = Math.min(capacity, start + 32);
    // Keep the apex visible even when the leader ends in a short spray.
    const apex = kept[end - 1];
    if (end === capacity) score[apex] = Infinity;
    kept.subarray(start, end).sort(byLight);
    let next = start;
    for (let stride = 8; stride >= 1; stride /= 2) {
      const first = stride === 8 ? start : start + stride;
      for (let i = first; i < end; i += stride === 8 ? 8 : 2 * stride) result[i] = kept[next++];
    }
  }
  return result;
}

/**
 * Cluster shoot centres around well-lit neighbours, with a minimum
 * separation between centres. Anchor points and lengths stay on the
 * skeleton. The light vector and gravity turn the whole group together.
 */
export function shootTargets(
  dna: CambiumDna, origin: readonly [number,number,number], grid: SkyGrid,
  s: Sprays, nodes: Int32Array, order: Uint8Array, count: number, selected: Int32Array | null,
): Float32Array {
  if (count <= 0) return new Float32Array(0);
  const target = new Float32Array(3 * count);
  const queue = new Int32Array(count);
  let total = 0;
  for (let k = 0; k < count; k++) {
    queue[k] = k;
    total += s.scale[selected ? selected[k] : k];
  }
  const patch = Math.max(0.12, total / count * (0.85 + 0.9 * dna.subCrownClumping));
  const light = new Float64Array(4);
  const next = new Int32Array(count);
  let hCap = 256;
  while (hCap < count * 2) hCap <<= 1;
  const hMask = hCap - 1;
  const hUsed = new Uint8Array(hCap);
  const hKeys = new Float64Array(hCap);
  const hHead = new Int32Array(hCap);
  const key = (a: number, b: number, c: number) => (a * 4096 + b) * 4096 + c;
  // Descending light with a stable tie break, independent of the distance tiers.
  queue.sort((k,l) => {
    const i = selected ? selected[k] : k, j = selected ? selected[l] : l;
    return s.sky[j] - s.sky[i] || i - j;
  });
  const cx = new Float32Array(count), cy = new Float32Array(count), cz = new Float32Array(count);
  const patch2 = patch * patch;
  for (let qi = 0; qi < count; qi++) {
    const k = queue[qi];
    const i = selected ? selected[k] : k;
    if (!order[nodes[i]]) continue;
    const mid = 0.55 * s.scale[i];
    const x = s.x[i] + mid * s.dx[i], y = s.y[i] + mid * s.dy[i], z = s.z[i] + mid * s.dz[i];
    const a = Math.floor(x / patch), b = Math.floor(y / patch), c = Math.floor(z / patch);
    let best = patch2, centre = -1;
    for (let u = a - 1; u <= a + 1; u++) {
      const hu = Math.imul(u, 73856093);
      for (let v = b - 1; v <= b + 1; v++) {
        const huv = hu ^ Math.imul(v, 19349663);
        for (let w = c - 1; w <= c + 1; w++) {
          const id = key(u, v, w);
          let slot = (huv ^ Math.imul(w, 83492791)) & hMask;
          while (hUsed[slot] && hKeys[slot] !== id) slot = (slot + 1) & hMask;
          if (!hUsed[slot]) continue;
          for (let j = hHead[slot]; j >= 0; j = next[j]) {
            const dx = x - cx[j], dy = y - cy[j], dz = z - cz[j];
            const d = dx * dx + dy * dy + dz * dz;
            if (d < best) { best = d; centre = j; }
          }
        }
      }
    }
    if (centre < 0) {
      const id = key(a, b, c);
      let slot = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & hMask;
      while (hUsed[slot] && hKeys[slot] !== id) slot = (slot + 1) & hMask;
      if (!hUsed[slot]) { hUsed[slot] = 1; hKeys[slot] = id; next[k] = -1; hHead[slot] = k; }
      else { next[k] = hHead[slot]; hHead[slot] = k; }
      cx[k] = x; cy[k] = y; cz[k] = z;
      grid.sampleInto(x+origin[0], y+origin[1], z+origin[2], light);
      const pull = 0.2 + 0.45 * dna.phototropism;
      target[3*k] = 0.42 * s.dx[i] + pull * light[1];
      target[3*k+1] = 0.46 * s.dy[i] + pull * light[2] - 0.9 * dna.sprayHang;
      target[3*k+2] = 0.42 * s.dz[i] + pull * light[3];
    } else {
      const convergence = 0.46 / patch;
      target[3*k] = target[3*centre] + convergence * (cx[centre]-x);
      target[3*k+1] = target[3*centre+1] + convergence * (cy[centre]-y);
      target[3*k+2] = target[3*centre+2] + convergence * (cz[centre]-z);
    }
  }
  return target;
}
