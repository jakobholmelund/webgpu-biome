// Work on the fitted variant before placement yaw, mirror and lean.
import { shootCoverage } from "./coverage.mjs";
import { fillSprays } from "../../src/cambium/sprayFill.ts";
import { readFileSync } from "node:fs";
import { ALL_SPECIES, DEFAULT_VARIANT_OPTIONS, growCambiumTree, packTrees, planVariants } from "../../src/index.ts";
import { countBoughForks } from "../boughs.mjs";
import { grownOutline8Az, photoOutlineErr } from "../photo-outline.mjs";

const outlines = JSON.parse(readFileSync(new URL("../../test/outlines.json", import.meta.url))).trees;
export const traceFor = name => outlines.find(t => t.name === name);
export const mean = a => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
export const average = rows => Object.fromEntries(Object.keys(rows[0]).map(k => [k, mean(rows.map(r => r[k]))]));

export function variantFor(sp, seed) {
  const species = ALL_SPECIES.findIndex(s => s.name === sp.name);
  const plan = planVariants(packTrees([{ x: 0, y: 0, z: 0, species }]), ALL_SPECIES, { ...DEFAULT_VARIANT_OPTIONS, seed });
  return plan.variants[plan.placements[0].variant];
}

// Rasterise projected clump disks in four directions. Gaps are empty cells
// between the first and last hit on each row, not holes between mesh vertices.
function porosity(c, h) {
  const N = 80, W = N * 4;
  const hits = new Uint8Array(W * N);
  let slots = 0, filled = 0;
  for (let view = 0; view < 4; view++) {
    hits.fill(0);
    const a = Math.PI * view / 4;
    for (let i = 0; i < c.count; i++) {
      const cx = W / 2 + (c.x[i] * Math.cos(a) + c.z[i] * Math.sin(a)) * N / h;
      const cy = c.y[i] * N / h, r = Math.max(0.65, c.radius[i] * N / h);
      for (let y = Math.max(0, Math.ceil(cy - r)); y <= Math.min(N - 1, cy + r); y++) {
        const w = Math.sqrt(Math.max(0, r * r - (y - cy) ** 2));
        const left = Math.max(0, Math.ceil(cx - w)), right = Math.min(W - 1, Math.floor(cx + w));
        if (left <= right) hits.fill(1, y * W + left, y * W + right + 1);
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

export function measure(tree, trace) {
  const s = tree.skeleton, c = tree.clumps, h = tree.size.height;
  if (!s.count || !c.count || !(h > 0)) throw Error("Empty specimen");
  const kids = new Uint16Array(s.count), low = new Uint8Array(s.count);
  let stem = 0, start = 1, lowReach = 0, mid = 0, tips = 0, down = 0, dbh2 = 0;
  const angles = [], bends = [], daughters = [];
  const live = i => !tree.nodeState || tree.nodeState[i] === 1;
  for (let i = 1; i < s.count; i++) {
    if (s.parent[i] === -1 && !s.order[i]) continue; // A clump can have several root collars.
    if (s.parent[i] < 0 || s.parent[i] >= i || !(s.radius[i] > 0)) throw Error("Invalid branch attachment");
    if (live(i)) kids[s.parent[i]]++;
  }
  for (let i = 1; i < s.count; i++) {
    if (!live(i) || s.parent[i] < 0) continue;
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
  const width = Math.max(...bands);
  let base = 1, clump = 0;
  for (let i = 0; i < c.count; i++) {
    base = Math.min(base, (c.y[i] - c.radius[i]) / h);
    clump += c.radius[i] / h;
  }
  const metrics = {
    spread: width * 2, shoulder: mean(bands.slice(17, 21)) / width, balance: azBalance,
    dbh: 2 * Math.sqrt(dbh2) / h, stem, start, angle: mean(angles), bend: mean(bends),
    daughter: mean(daughters), lowReach, mid, tips, down: down / Math.max(1, tips),
    forks: countBoughForks(tree).substantialForks, base: Math.max(0, base),
    gap: porosity(c, h), clump: clump / c.count, clumps: c.count, nodes: s.count,
    ...(tree.cambium?.twigs ? shootCoverage(tree.cambium.twigs,h) : {}),
    ...(trace ? { outline: photoOutlineErr(bands, trace) } : {}),
  };
  if (!Object.values(metrics).every(Number.isFinite)) throw Error("Non-finite tree measurements");
  return metrics;
}

export function specimen(sp, dna, seed) {
  const variant = variantFor(sp, seed);
  const t = performance.now();
  const tree = growCambiumTree({ ...sp, dna }, variant.size, variant.seed);
  const ms = performance.now() - t;
  return { seed, variant: variant.seed, ms, metrics: measure(tree, traceFor(sp.name)) };
}

// The fill locus acts after branch growth. For a sweep, reuse the unfilled
// tree across candidate strengths on the fitting and selection sets only.
export function sweepSprays(sp, unfilled, seed, strengths) {
  const variant = variantFor(sp,seed);
  const start = performance.now();
  const tree = growCambiumTree({...sp,dna:unfilled},variant.size,variant.seed);
  const ms = performance.now() - start;
  const metrics = measure(tree,traceFor(sp.name));
  const source = tree.cambium.twigs;
  return strengths.map(strength => {
    const twigs = {...source,scale:source.scale.slice()};
    fillSprays(twigs,tree.skeleton,tree.size.height,strength);
    return {seed,variant:variant.seed,ms,metrics:{...metrics,...shootCoverage(twigs,tree.size.height)}};
  });
}
