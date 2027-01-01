// What cook-grove.mjs does to a grown tree of the sets of woods (lab/places/made/woods.ts) before it is packed. The
// growing itself is the library's, and is kept as it came: this comes after, every time the pack is written, so a new
// version of the grower changes the trees and this still finds them. Each step only ever makes less of something, or adds
// where nothing is: once the library does the same by itself, it has nothing left to do here.

/** A number of its own for each step (0..1), the same every time. */
const dice = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

/**
 * A conifer that keeps one leader: its stem runs out to a tip as thin as a shoot, in a straight line from breast height,
 * and the last metres of it are set with short shoots all round. Grown, a larch's leader stays as thick as an arm up to
 * where it stops, and stands bare over the crown: against the sky, a sawn-off pole.
 */
export function spire(tree, seed = 1) {
  const { skeleton: s, cambium } = tree;
  if (!cambium) return tree;
  let top = -1;
  for (let i = 0; i < s.count; i++) if (s.order[i] === 0 && (top < 0 || s.y[i] > s.y[top])) top = i;
  if (top < 0) return tree;
  const stem = [];
  for (let i = top; i >= 0 && stem.length < s.count; i = s.parent[i]) { stem.push(i); if (s.parent[i] === i) break; }
  const high = s.y[top], breast = stem.find((i) => s.y[i] <= 1.4) ?? stem[stem.length - 1], from = s.y[breast], slope = (s.radius[breast] - 0.004) / Math.max(1, high - from);
  const radius = Float32Array.from(s.radius), onStem = new Uint8Array(s.count);
  for (const i of stem) { onStem[i] = 1; if (s.y[i] > from) radius[i] = Math.min(radius[i], 0.004 + slope * (high - s.y[i])); }
  // (No limb thicker than what it stands on. A node's parent always comes before it.)
  for (let i = 0; i < s.count; i++) { const p = s.parent[i]; if (p >= 0 && p < i && !onStem[i]) radius[i] = Math.min(radius[i], onStem[p] ? 0.72 * radius[p] : radius[p]); }

  const t = cambium.twigs, roll = dice(seed * 7919 + 13), more = [], begins = high - Math.min(4.2, 0.2 * high);
  // The shoot that is copied for what is not placed: the highest that hangs on the crown.
  let model = 0;
  for (let i = 0; i < t.count; i++) if (t.y[i] > t.y[model]) model = i;
  for (let k = 0, turn = roll() * 6.283; k + 1 < stem.length; k++) {
    const a = stem[k], b = stem[k + 1];
    if (s.y[a] < begins) break;
    const long = Math.hypot(s.x[a] - s.x[b], s.y[a] - s.y[b], s.z[a] - s.z[b]), many = Math.max(1, Math.round(long / 0.09));
    for (let n = 0; n < many; n++) {
      const f = (n + roll()) / many, y = s.y[a] + (s.y[b] - s.y[a]) * f, below = high - y;
      turn += 2.4 + 0.5 * (roll() - 0.5);
      // (Steep at the tip, level a metre or two down, as its boughs go on.)
      const rise = 1.25 * Math.exp(-below / 0.9) + 0.18 * (roll() - 0.3), flat = Math.cos(rise);
      more.push({ node: a, boneT: t.boneT?.[model] ?? 0, x: s.x[a] + (s.x[b] - s.x[a]) * f, y, z: s.z[a] + (s.z[b] - s.z[a]) * f, dx: Math.cos(turn) * flat, dy: Math.sin(rise), dz: Math.sin(turn) * flat, scale: (0.3 + 0.2 * Math.min(1, below / 2.2)) * (0.8 + 0.4 * roll()), variant: Math.floor(roll() * 3) });
    }
  }
  const N = t.count + more.length, grown = (key, of) => { const was = t[key], wide = was.length / t.count, now = new was.constructor(N * wide); now.set(was); more.forEach((m, i) => { for (let c = 0; c < wide; c++) now[(t.count + i) * wide + c] = of ? of(m, c) : was[model * wide + c]; }); return now; };
  const length = (m) => Math.hypot(m.dx, m.dz) || 1, twigs = {
    ...t, count: N, nodeIndex: grown("nodeIndex", (m) => m.node), ...(t.boneT && { boneT: grown("boneT", (m) => m.boneT) }),
    x: grown("x", (m) => m.x), y: grown("y", (m) => m.y), z: grown("z", (m) => m.z), dx: grown("dx", (m) => m.dx), dy: grown("dy", (m) => m.dy), dz: grown("dz", (m) => m.dz),
    // (What a shoot has above it is square to the way it grows, and as near to upright as that lets it.)
    upx: grown("upx", (m) => (-m.dx * m.dy) / length(m)), upy: grown("upy", (m) => length(m)), upz: grown("upz", (m) => (-m.dz * m.dy) / length(m)),
    lobeNx: grown("lobeNx", (m) => 0.8 * m.dx), lobeNy: grown("lobeNy", () => 0.6), lobeNz: grown("lobeNz", (m) => 0.8 * m.dz),
    scale: grown("scale", (m) => m.scale), sky: grown("sky", () => 0.9), crownShell: grown("crownShell", () => 1), variant: grown("variant", (m) => m.variant), sunVis4: grown("sunVis4", () => 0.9),
  };
  return { ...tree, skeleton: { ...s, radius }, cambium: { ...cambium, twigs } };
}

/**
 * A birch whose shoots do not all hang straight down: grown, they do, and it stands in ropes of leaves like a curtain of
 * beads. Here each goes some way out as well, some nearly level, and is a little shorter: only the long ones still hang.
 */
export function loosened(tree, seed = 1) {
  const { cambium } = tree;
  if (!cambium) return tree;
  const t = cambium.twigs, roll = dice(seed * 4099 + 3), copy = (a) => Float32Array.from(a), to = { dx: copy(t.dx), dy: copy(t.dy), dz: copy(t.dz), upx: copy(t.upx), upy: copy(t.upy), upz: copy(t.upz), scale: copy(t.scale) };
  for (let i = 0; i < t.count; i++) {
    const a = Math.atan2(t.z[i], t.x[i]) + 1.7 * (roll() - 0.5), by = 0.25 + 0.75 * roll(), rise = 0.35 * (roll() - 0.65);
    let x = t.dx[i] * (1 - by) + Math.cos(a) * by, y = t.dy[i] * (1 - by) + rise * by, z = t.dz[i] * (1 - by) + Math.sin(a) * by;
    const long = Math.hypot(x, y, z) || 1, flat = Math.hypot(x, z) || 1;
    x /= long; y /= long; z /= long;
    Object.entries({ dx: x, dy: y, dz: z, upx: (-x * y * long) / flat, upy: flat / long, upz: (-z * y * long) / flat }).forEach(([k, v]) => { to[k][i] = v; });
    to.scale[i] = t.scale[i] * (0.62 + 0.3 * roll());
  }
  return { ...tree, cambium: { ...cambium, twigs: { ...t, ...to } } };
}

/**
 * A young conifer with three small shoots for each large one. Grown, it carries shoots of an old tree's size on a stem of
 * five metres; from forty metres off, where the library draws a few needles of each and those broader, they closed to a
 * dark slab with a step for a top.
 */
export function bushier(tree, seed = 1, size = 0.6) {
  const { cambium } = tree;
  if (!cambium) return tree;
  const t = cambium.twigs, roll = dice(seed * 5503 + 11), N = t.count * 3;
  const twigs = Object.fromEntries(Object.entries(t).map(([key, was]) => {
    if (!ArrayBuffer.isView(was)) return [key, was];
    const wide = was.length / t.count, now = new was.constructor(N * wide);
    for (let i = 0; i < N; i++) for (let c = 0; c < wide; c++) now[i * wide + c] = was[Math.floor(i / 3) * wide + c];
    return [key, now];
  }));
  for (let i = 0; i < N; i++) {
    const from = Math.floor(i / 3), which = i % 3, scale = t.scale[from], d = [t.dx[from], t.dy[from], t.dz[from]], u = [t.upx[from], t.upy[from], t.upz[from]], side = [u[1] * d[2] - u[2] * d[1], u[2] * d[0] - u[0] * d[2], u[0] * d[1] - u[1] * d[0]];
    // (One goes on as the shoot did, from halfway out; one leaves it to each side, nearer in.)
    const out = scale * (which ? 0.1 + 0.18 * roll() : 0.26 + 0.12 * roll()), turn = which ? (which === 1 ? 1 : -1) * (0.5 + 0.5 * roll()) : 0.3 * (roll() - 0.5), dip = 0.24 * (roll() - 0.6);
    const now = d.map((v, k) => v * Math.cos(turn) + side[k] * Math.sin(turn) + u[k] * dip), long = Math.hypot(...now) || 1, dir = now.map((v) => v / long), up = u.map((v, k) => v - dir[k] * dir.reduce((a, w, q) => a + w * u[q], 0)), high = Math.hypot(...up) || 1;
    ["x", "y", "z"].forEach((k, c) => { twigs[k][i] = t[k][from] + d[c] * out; twigs[`d${k}`][i] = dir[c]; twigs[`up${k}`][i] = up[c] / high; });
    twigs.scale[i] = scale * size * (0.8 + 0.4 * roll());
  }
  return { ...tree, cambium: { ...cambium, twigs: { ...twigs, count: N } } };
}

/**
 * A tree that is only ever seen from far off, as a picture of a few dozen dots. Three things are done to its crown.
 * The light in it is evened out: the picture is taken of its outermost shoots, but between them one sees some deep in the
 * crown that lie in nearly full shade; at the crown's outline there are none behind, so each far tree had a bright rim all
 * round it, like a sticker. A broadleaf's comes down to the ground, as at a wood's edge, and goes in and out by a third in
 * boughs with bays between, for an even crown is an egg on a stick from there. And it keeps one twig in `one`, each larger
 * for it, which is a third of the file. (A wide low bush seen from near has a little of the same, with `much`, `one` and
 * `wild` turned down: a grey willow was one even green dome.)
 */
export function evened(tree, { seed = 1, height, crownRadius, spire: pointed }, broad = true, much = 0.9, one = 2.6, wild = 1) {
  const { cambium } = tree;
  if (!cambium) return tree;
  const { twigs: t, lightVolume: v } = cambium, data = Uint8Array.from(v.data), roll = dice(seed * 6211 + 5);
  const kept = Array.from({ length: t.count }, (_, i) => i).filter(() => roll() < 1 / one), larger = one ** 0.42;
  const twigs = Object.fromEntries(Object.entries(t).map(([key, was]) => {
    if (!ArrayBuffer.isView(was)) return [key, was];
    const wide = was.length / t.count, now = new was.constructor(kept.length * wide);
    kept.forEach((from, to) => { for (let c = 0; c < wide; c++) now[to * wide + c] = was[from * wide + c]; });
    return [key, now];
  }));
  for (let i = 0; i < kept.length; i++) {
    twigs.scale[i] *= larger; twigs.sky[i] = 0.8 * much + twigs.sky[i] * (1 - much);
    // (And each takes its light as from above more than as the side of a ball: at a ball's outline one looks along it, and
    // the light from behind drew a line round every crown there.)
    const own = 1 - 0.72 * much, x = own * twigs.lobeNx[i], y = own * twigs.lobeNy[i] + 1 - own, z = own * twigs.lobeNz[i], long = Math.hypot(x, y, z);
    twigs.lobeNx[i] = x / long; twigs.lobeNy[i] = y / long; twigs.lobeNz[i] = z / long;
  }
  // A slow pattern round the crown and up it, -1..1: where a bough stands out, and where there is a bay.
  const turns = Array.from({ length: 6 }, () => roll() * 6.283), waves = (a, h) => (Math.sin(2 * a + 3.1 * h + turns[0]) + Math.sin(3 * a - 7.3 * h + turns[1]) + 0.8 * Math.sin(5 * a + 9.7 * h + turns[2]) + 0.7 * Math.sin(11 * h + a + turns[3])) / 2.6;
  if (!pointed) {
    // (As wide as it was asked for: grown with few limbs, a broad crown comes out narrower than that, and is an egg.)
    const reach = Float32Array.from(twigs.x, (x, i) => Math.hypot(x, twigs.z[i])).sort()[Math.floor(0.93 * kept.length)], wider = broad ? Math.min(1.7, Math.max(1, crownRadius / reach)) : 1;
    let low = Infinity, high = 0;
    for (const y of twigs.y) { low = Math.min(low, y); high = Math.max(high, y); }
    const foot = broad ? 0.05 * height : low;
    for (let i = 0; i < kept.length; i++) {
      const x = twigs.x[i], z = twigs.z[i], h = twigs.y[i] / height, a = Math.atan2(z, x), out = wider * (1 - wild * (1 - Math.max(0.5, 0.84 + 0.27 * waves(a, h)))), up = Math.min(1, Math.hypot(x, z) / (0.2 * height));
      twigs.x[i] = x * out; twigs.z[i] = z * out;
      twigs.y[i] = foot + ((twigs.y[i] - low) / (high - low)) * (high - foot) * (1 - 0.1 * (1 + Math.sin(3 * a + turns[4])) * up);
    }
  }
  // The light, in the crown as it now is. (The sun's four ways lie in the upper half of the sheet; below, how open to the
  // sky it is, how deep in the crown, and two more. A little darker at the sides and below, so that one crown stands off
  // from the next.)
  const across = Math.max(...twigs.x.map(Math.abs), ...twigs.z.map(Math.abs)) + 0.3, least = Math.min(...twigs.y) - 0.3, most = Math.max(...twigs.y) + 0.3;
  for (let y = 0; y < v.ny; y++) for (let z = 0; z < v.nz; z++) for (let x = 0; x < v.nx; x++) {
    const at = ((y >> 3) * v.nz + z) * v.atlasWidth + (y & 7) * v.nx + x, sun = at * 4, meta = (at + (v.atlasHeight / 2) * v.atlasWidth) * 4, up = ((y + 0.5) / v.ny) * 2 - 1, out = Math.hypot(((x + 0.5) / v.nx) * 2 - 1, up, ((z + 0.5) / v.nz) * 2 - 1), rim = Math.min(1, Math.max(0, (out - 0.5) / 0.45)) * (1 - 0.85 * Math.max(0, up));
    // (And dark in the bays, and under a bough that stands out over what is below it: that is what one sees of a crown's
    // boughs from there. In one light all over it was a smooth drop, however its outline went.)
    const h = (least + ((y + 0.5) / v.ny) * (most - least)) / height, a = Math.atan2(((z + 0.5) / v.nz) * 2 - 1, ((x + 0.5) / v.nx) * 2 - 1), here = waves(a, h), bay = pointed ? 0 : Math.min(1, 0.5 * Math.max(0, 0.25 - here) + 0.55 * Math.max(0, waves(a, h + 0.09) - here));
    for (let c = 0; c < 4; c++) data[sun + c] = Math.round((235 - 50 * rim) * (1 - 0.62 * bay) * much + data[sun + c] * (1 - much));
    data[meta] = Math.round((215 - 85 * rim) * (1 - 0.5 * bay) * much + data[meta] * (1 - much));
    data[meta + 1] = Math.round(data[meta + 1] * (1 - much));
  }
  // (And a broadleaf's stem is thin there: behind leaves down to the ground it is a pale stroke that nobody sees at a wood's edge.)
  return { ...tree, ...(broad && !pointed && { skeleton: { ...tree.skeleton, radius: Float32Array.from(tree.skeleton.radius, (r) => 0.35 * r) } }), cambium: { ...cambium, twigs: { ...twigs, count: kept.length }, lightVolume: { ...v, data, min: [-across, least, -across], size: [2 * across, most - least, 2 * across] } } };
}
