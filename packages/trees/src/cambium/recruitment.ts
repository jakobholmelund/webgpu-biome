import type { ScaffoldNode } from "./scaffold.ts";

type Point = ScaffoldNode["point"];

/**
 * Assign whole secondary branch families to buds before the first growth
 * year. A crowded family can use a lower collar without gaining internodes
 * or reach. Annual wood and light tests still decide what establishes.
 */
export function recruitLaterals(nodes: ScaffoldNode[], scale: number, lift: number, strength: number, retention = 0): void {
  if (!(strength > 0)) return;

  const children = new Uint16Array(nodes.length);
  const family = new Int32Array(nodes.length).fill(-1);
  const groups: number[][] = [];
  for (let i = 1; i < nodes.length; i++) {
    const { parent, sideShoot } = nodes[i];
    children[parent]++;
    if (!sideShoot) continue;
    if (!nodes[parent].sideShoot) groups.push([]);
    family[i] = nodes[parent].sideShoot ? family[parent] : groups.length - 1;
    groups[family[i]].push(i);
  }

  if (!groups.length) return;

  // Each family competes for space around its centre of growth. Measure
  // crowding in 3D, including neighbours across an angular sector boundary.
  const centres: Point[] = groups.map(group => {
    let x = 0, y = 0, z = 0;
    for (const i of group) {
      const p = nodes[i].point;
      x += p[0]; y += p[1]; z += p[2];
    }
    return [x / group.length, y / group.length, z / group.length];
  });
  const height = (p: Point) => (p[1] - lift) / scale;
  const cell = 0.14 * scale;
  const density = new Map<number, number>();
  const key = (p: Point) => Math.round(p[0] / cell) + 256 * Math.round(p[2] / cell) + 65536 * Math.round(p[1] / cell);
  function change(p: Point, delta: number): void {
    const k = key(p);
    density.set(k, (density.get(k) ?? 0) + delta);
  }
  function pressure(p: Point): number {
    const k = key(p);
    let sum = density.get(k) ?? 0;
    for (const step of [1, 256, 65536]) {
      sum += 0.35 * ((density.get(k - step) ?? 0) + (density.get(k + step) ?? 0));
    }
    return sum;
  }
  for (const p of centres) change(p, 1);
  const sites: number[] = [];
  for (let i = 1; i < nodes.length; i++) {
    const n = nodes[i];
    if (!n.order || n.sideShoot || children[i] !== 1 || n.radius < scale * 0.003) continue;
    const p = n.point, h = height(p), radial = Math.hypot(p[0], p[2]) / scale;
    if (h > 0.14 && h < 0.50 && radial < 0.44) sites.push(i);
  }
  // A lower family can itself host a subordinate axis before its first
  // fork. Choose only a single unbranched run with room for a daughter.
  const selected = new Set<number>();
  if (retention) for (const [id, group] of groups.entries()) {
    const base = nodes[nodes[group[0]].parent];
    if (base.year >= nodes[group[0]].year || height(base.point) >= 0.55 || height(centres[id]) > 0.62) continue;
    const fork = group.findIndex(i => children[i] > 1);
    if (fork < 1 || group.some(i => children[i] > 1 && i !== group[fork])) continue;
    for (let k = 0; k < fork; k++) sites.push(group[k]);
  }

  if (!sites.length) return;

  // Prefer well-branched families in crowded upper cells. Always leave
  // a continuing shoot on the source and reserve each lower site once.
  const donors = groups.map((group, i) => ({ group, i, load: pressure(centres[i]) }))
    .filter(({ group, i }) => group.length >= 8 && height(centres[i]) > 0.63)
    .sort((a, b) => b.load * Math.sqrt(b.group.length) - a.load * Math.sqrt(a.group.length));
  let remaining = Math.round(groups.length * 0.20 * strength);
  const limit = Math.round(remaining * retention * 0.55);
  for (const { group, i } of donors) {
    if (!remaining) break;
    const root = nodes[group[0]], start = nodes[root.parent], centre = centres[i];
    if (children[root.parent] < 2) continue;
    const rise = centre[1] - start.point[1];
    if (rise < scale * 0.045) continue;
    const run = Math.hypot(centre[0] - start.point[0], centre[2] - start.point[2]);
    const azimuth = Math.atan2(centre[2] - start.point[2], centre[0] - start.point[0]);
    change(centre, -1);
    // Require a net reduction in crowding, even after reserving room
    // around the lower trunk and discounting sites near either tier.
    let best = pressure(centre) - 0.75, host = -1, rotation = 0;
    for (const j of sites) {
      const extending = nodes[j].sideShoot;
      if (extending && (selected.size >= limit || selected.has(family[j]))) continue;
      const n = nodes[j], p = n.point;
      if (j >= group[0] || children[j] !== 1 || n.radius < root.radius * (extending ? 1.16 : 1.5)) continue;
      const h = height(p) + rise / scale;
      if (h < 0.28 || h > 0.62) continue;
      const bearing = Math.atan2(p[2], p[0]);
      for (const offset of [-1.66, 1.66, -0.89, 0.89, 0]) {
        const angle = bearing + offset;
        const target: Point = [p[0] + run * Math.cos(angle), p[1] + rise, p[2] + run * Math.sin(angle)];
        const radial = Math.hypot(target[0], target[2]) / scale;
        if (radial < 0.13 || radial > 0.52) continue;
        // Retained branches can use more of the lower tier, but an
        // occupied opening never beats a less crowded source by default.
        const penalty = extending ? 3 * (1 - retention) : 3;
        const cost = pressure(target) + penalty * Math.abs(h - 0.45) + penalty * Math.abs(radial - 0.28);
        // Symmetric trials can differ by a rounding bit across runtimes.
        if (cost < best - 1e-9) { best = cost; host = j; rotation = angle - azimuth; }
      }
    }
    if (host < 0) { change(centre, 1); continue; }

    // Rotate around the new collar, preserving the pitch and length of
    // every internode in both the guide and the bent plan.
    const base = nodes[host], c = Math.cos(rotation), s = Math.sin(rotation);
    function place(p: Point, from = start.point, to = base.point): Point {
      const x = p[0] - from[0], z = p[2] - from[2];
      return [to[0] + c * x - s * z, to[1] + p[1] - from[1], to[2] + s * x + c * z];
    }
    change(place(centre), 1);
    children[root.parent]--;
    children[host]++;
    root.parent = host;
    for (const k of group) {
      const n = nodes[k];
      n.point = place(n.point);
      if (n.guide) n.guide = place(n.guide, start.guide, base.guide);
      n.order = Math.min(6, Math.max(base.order + 1, n.order + base.order - start.order));
    }
    if (base.sideShoot) selected.add(family[host]);
    remaining--;
  }
  if (selected.size) releaseLaterals(nodes, strength * retention, selected, family);
}

/**
 * Retained lower collars can break dormancy before the terminal fan that
 * supplied their buds. Trade places in the existing lateral calendar so
 * neither the annual internode count nor the main axis schedule changes.
 */
function releaseLaterals(nodes: ScaffoldNode[], strength: number, selected: Set<number>, family: Int32Array): void {
  const slots: number[] = [];
  const first = new Map<number, number>();
  const advance = new Int32Array(nodes.length);
  const rank = new Int32Array(nodes.length);
  let changed = false;
  for (let i = 1; i < nodes.length; i++) {
    const n = nodes[i];
    if (!n.sideShoot) continue;
    slots.push(i);
    if (!first.has(n.year)) first.set(n.year, i);
    const p = nodes[n.parent];
    if (p.sideShoot) {
      // Spend the lead on establishment. Later extensions fall back to
      // their original season instead of advancing the whole tip fan.
      advance[i] = Math.max(0, advance[n.parent] - (n.year - p.year));
    } else if (selected.has(family[i])) {
      advance[i] = Math.round((n.year - p.year) * strength);
    }
    // Rank by the first available slot in the preferred season. Ties
    // retain parent order. A collar must exist before its first shoot.
    rank[i] = i;
    if (!advance[i]) continue;
    const earliest = p.sideShoot ? rank[n.parent] : n.parent + 1;
    for (let year = n.year - advance[i]; year < n.year; year++) {
      const slot = first.get(year);
      if (slot !== undefined) {
        rank[i] = Math.max(earliest, slot);
        changed = true;
        break;
      }
    }
  }
  if (!changed) return;

  // Every rank is <= its original index, so sorting cannot assign a
  // shoot to a slot earlier than its rank, even across sparse seasons.
  const order = slots.slice().sort((a, b) => rank[a] - rank[b] || a - b);
  const placed = new Int32Array(nodes.length);
  const original = nodes.slice();
  for (let k = 0; k < slots.length; k++) {
    const i = slots[k], n = original[order[k]];
    placed[order[k]] = i;
    const parent = original[n.parent].sideShoot ? placed[n.parent] : n.parent;
    nodes[i] = { ...n, parent, year: original[i].year };
  }
}
