// Geometry measurements used by the bare-tree gallery review. Run from packages/trees with
// node tools/boughs.mjs "Stone pine" 7 17 89
import { pathToFileURL } from "node:url";

const mean = values => values.reduce((a, b) => a + b, 0) / values.length;

/** Trace the three thickest side boughs from the main stem to their outermost live wood. */
export function measureBoughSweep(tree) {
  const s = tree.skeleton, h = tree.size.height;
  const children = Array.from({ length: s.count }, () => []);
  const tip = Uint32Array.from({ length: s.count }, (_, i) => i);
  const radiusFromStem = Float64Array.from(s.x, (x, i) => Math.hypot(x, s.z[i]));
  const point = i => [s.x[i], s.y[i], s.z[i]];
  for (let i = s.count - 1; i > 0; i--) {
    const p = s.parent[i];
    if (p < 0 || (tree.nodeState && tree.nodeState[i] !== 1)) continue;
    children[p].push(i);
    if (radiusFromStem[tip[i]] > radiusFromStem[tip[p]]) tip[p] = tip[i];
  }

  const branches = [];
  for (let stem = 0; children[stem].length;) {
    const [next, ...sides] = children[stem].sort((a, b) => s.radius[b] - s.radius[a] || a - b);
    for (const side of sides) {
      if (s.radius[side] < Math.max(0.065, 0.32 * s.radius[stem]) || radiusFromStem[tip[side]] < 0.15 * h) continue;
      const path = [];
      for (let i = tip[side]; i !== stem; i = s.parent[i]) path.push(point(i));
      path.push(point(stem));
      path.reverse();
      const arc = [0];
      for (let i = 1; i < path.length; i++) {
        const [x, y, z] = path[i - 1];
        arc.push(arc[i - 1] + Math.hypot(path[i][0] - x, path[i][1] - y, path[i][2] - z));
      }
      const length = arc.at(-1);
      if (length < 2.5) continue;
      const along = distance => {
        const i = arc.findIndex(l => l >= distance);
        if (i <= 0) return i === 0 ? path[0] : path.at(-1);
        const t = (distance - arc[i - 1]) / (arc[i] - arc[i - 1]);
        return path[i - 1].map((v, k) => v + t * (path[i][k] - v));
      };
      const pitch = (a, b) => Math.atan2(b[1] - a[1], Math.hypot(b[0] - a[0], b[2] - a[2])) * 180 / Math.PI;
      const [x, y, z] = path[0], rise = 0.075 * h;
      const crossing = path.findIndex(p => p[1] >= y + rise);
      const reached = crossing > 0;
      let end = path.at(-1);
      if (reached) {
        const a = path[crossing - 1], b = path[crossing];
        const t = (y + rise - a[1]) / (b[1] - a[1]);
        end = a.map((v, k) => v + t * (b[k] - v));
      }
      branches.push({ radius: s.radius[side], reached, run: Math.hypot(end[0] - x, end[2] - z),
        inner: pitch(along(0.25), along(Math.min(2, 0.38 * length))), outer: pitch(along(0.58 * length), along(0.90 * length)) });
    }
    stem = next;
  }
  return branches.sort((a, b) => b.radius - a.radius).slice(0, 3);
}

/** Count live junctions, with a separate count for sizeable boughs above the trunk.
 * Accumulate each live daughter's longest remaining path before testing its parent.
 */
export function countBoughForks(tree) {
  const s = tree.skeleton, h = tree.size.height;
  const arms = new Uint16Array(s.count), substantial = new Uint16Array(s.count), longest = new Float64Array(s.count);
  let liveForks = 0, substantialForks = 0;
  for (let i = s.count - 1; i >= 0; i--) {
    if (tree.nodeState && tree.nodeState[i] !== 1) continue;
    if (arms[i] >= 2) liveForks++;
    if (s.order[i] > 0 && substantial[i] >= 2) substantialForks++;
    const p = s.parent[i];
    if (p < 0) continue;
    const reach = longest[i] + Math.hypot(s.x[i] - s.x[p], s.y[i] - s.y[p], s.z[i] - s.z[p]);
    longest[p] = Math.max(longest[p], reach);
    arms[p]++;
    if (s.radius[i] >= Math.max(0.0029 * h, 0.29 * s.radius[p]) && reach >= Math.max(1.5, 0.08 * h)) substantial[p]++;
  }
  return { liveForks, substantialForks };
}

/** Measure crown-feeding side branches on thick lower wood, without consulting planner metadata. */
export function measureBoughLaterals(tree) {
  const s = tree.skeleton, h = tree.size.height, twigs = tree.cambium.twigs;
  const children = Array.from({ length: s.count }, () => []);
  const top = new Float64Array(s.count);
  for (let i = 0; i < twigs.count; i++) {
    const node = twigs.nodeIndex[i];
    top[node] = Math.max(top[node], twigs.y[i]);
  }
  for (let i = s.count - 1; i > 0; i--) {
    const p = s.parent[i];
    if (p < 0 || (tree.nodeState && tree.nodeState[i] !== 1)) continue;
    children[p].push(i);
    top[p] = Math.max(top[p], top[i]);
  }
  const thick = 0.0029 * h;
  let feeding = 0, smaller = 0, longestGap = 0;
  const gap = new Float64Array(s.count);
  for (let i = 1; i < s.count; i++) {
    const p = s.parent[i];
    if (p < 0 || !s.order[i] || s.radius[i] < thick || s.y[i] > 0.63 * h ||
        (tree.nodeState && tree.nodeState[i] !== 1)) continue;
    gap[i] = gap[p] + Math.hypot(s.x[i] - s.x[p], s.y[i] - s.y[p], s.z[i] - s.z[p]);
    longestGap = Math.max(longestGap, gap[i]);
    const [, ...sides] = children[i].sort((a, b) => s.radius[b] - s.radius[a] || a - b);
    for (const child of sides) {
      if (top[child] < Math.max(0.60 * h, s.y[i] + 0.10 * h)) continue;
      feeding++;
      if (s.radius[child] < thick) smaller++;
      gap[i] = 0;
    }
  }
  return { feeding, smaller, longestGap };
}

/** Follow each sizeable order-two arm from a primary axis up to its next
 * substantial division. Arc/chord measures curvature independently of length. */
export function measureSecondaryArms(tree) {
  const s = tree.skeleton;
  const children = Array.from({ length: s.count }, () => []);
  for (let i = 1; i < s.count; i++) {
    const p = s.parent[i];
    if (p < 0 || (tree.nodeState && tree.nodeState[i] !== 1)) continue;
    if (s.radius[i] >= Math.max(0.0029 * tree.size.height, 0.29 * s.radius[p])) children[p].push(i);
  }
  const distance = (i, j) => Math.hypot(s.x[i] - s.x[j], s.y[i] - s.y[j], s.z[i] - s.z[j]);
  const arms = [];
  for (let p = 0; p < s.count; p++) {
    if (s.order[p] !== 1) continue;
    for (const first of children[p]) {
      if (s.order[first] !== 2) continue;
      let i = first, length = distance(i, p);
      while (children[i].length === 1) {
        const next = children[i][0];
        length += distance(i, next);
        i = next;
      }
      const chord = distance(i, p);
      if (chord > 1e-6) arms.push({ radius: s.radius[first], arcRatio: length / chord });
    }
  }
  return {
    arms: arms.length,
    armRadiusM: arms.length ? mean(arms.map(a => a.radius)) : null,
    arcRatio: arms.length ? mean(arms.map(a => a.arcRatio)) : null,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { ALL_SPECIES, growCambiumTree } = await import("../src/index.ts");
  const { packTrees, planVariants, DEFAULT_VARIANT_OPTIONS } = await import("../src/variants.ts");
  const name = process.argv[2] ?? "Stone pine";
  const id = ALL_SPECIES.findIndex(sp => sp.name === name);
  if (id < 0) throw Error(`Unknown species ${name}`);
  const args = process.argv.slice(3);
  const species = { ...ALL_SPECIES[id] };
  if (args[0] === "--dna") {
    args.shift();
    const code = args.shift();
    if (!code?.startsWith("CDNA1-")) throw Error("Expected --dna CDNA1-… before the seeds");
    species.dna = code;
  }
  const seeds = args.length ? args.map(Number) : [7, 17, 89];
  if (!seeds.every(Number.isSafeInteger)) throw Error("Expected integer seeds");
  const rows = seeds.map(seed => {
    // One unmeasured open tree, as in the side and underside gallery views.
    const plan = planVariants(packTrees([{ x: 0, y: 0, z: 0, species: id }]), ALL_SPECIES, { ...DEFAULT_VARIANT_OPTIONS, seed });
    const variant = plan.variants[plan.placements[0].variant];
    const tree = growCambiumTree(species, variant.size, variant.seed);
    const boughs = measureBoughSweep(tree);
    const avg = key => boughs.length ? +mean(boughs.map(b => b[key])).toFixed(2) : null;
    return { seed, variantSeed: variant.seed, boughs: boughs.length, reached: boughs.filter(b => b.reached).length,
      horizontalRunM: avg("run"), innerPitchDeg: avg("inner"), outerPitchDeg: avg("outer"),
      ...tree.cambium?.scaffold, ...countBoughForks(tree), ...measureSecondaryArms(tree) };
  });
  console.table(rows);
}
