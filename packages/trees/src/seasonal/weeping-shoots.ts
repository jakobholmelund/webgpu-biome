import { Random } from "../random.ts";
import type { TreeSpecies } from "../species.ts";
import type { TreeSize } from "../tree.ts";
import type { SeasonalGrowthOptions } from "./types.ts";

type Wood = { parent: number; order: number; x: number; y: number; z: number; radius: number };
type Site = { node: number; priority: number; radius: number };
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));

/** Extend branches established by the seasonal simulation into arching sprays.
 * Gravity increasingly dominates outward extension along the slender hanging shoots. */
export function growWeepingShoots(
  wood: Wood[],
  leaves: Site[],
  size: TreeSize,
  floor: number,
  seed: number,
  species: TreeSpecies,
  mode: Exclude<SeasonalGrowthOptions["pendulousShoots"], false | undefined>,
): boolean {
  const outerWhips = mode === "outer-whips";
  const overlapping = mode === "overlapping" || mode === "sunlit" || outerWhips;
  const layered = mode !== true, reiterated = overlapping || mode === "reiterated";
  const depth = size.height - floor;
  if (size.height < 1.5 || depth < 0.45 || size.crownRadius < 0.3 || leaves.length < 5) return false;
  const rng = new Random(seed ^ 0x53574159);
  const unit = Math.min(size.crownRadius / 7.5, depth / 10);
  const brush = Math.min(0.74, 0.67 * unit);
  let candidates = leaves.filter((s) => wood[s.node].order > 0);
  if (candidates.length < 4) return false;
  // In the wood-bearing crown the limbs climb before they arch. The live
  // crown base measures the hanging foliage, which can be well below its origin.
  const sky = rng.range(0, 2 * Math.PI);
  const openSide = sky + 1.37;
  for (const n of wood) {
    const r = Math.hypot(n.x, n.z) / size.crownRadius;
    const t = clamp(n.y / size.height, 0, 1);
    const lift = depth * 0.49 * (1 - t) * Math.min(1, r * 2.5) * t / (0.12 + t);
    if (n.order > 0) {
      const az = Math.atan2(n.z, n.x);
      const shoulder = 0.5 + 0.5 * Math.sin(2 * az + sky);
      const raised = n.y + lift;
      const roof = size.height - depth * (0.34 * r ** 1.9 + 0.12 * r * shoulder);
      const band = depth * 0.085;
      n.y = raised - band * Math.log1p(Math.exp((raised - roof) / band));
      if (reiterated) {
        const side = Math.cos(az - openSide);
        const arm = clamp(r * 1.5, 0, 1);
        n.y = clamp(n.y + depth * 0.085 * arm * side, 0, size.height - 0.5 * brush);
        const breadth = Math.min(1 + 0.15 * arm * side, 0.99 / Math.max(0.01, r));
        n.x *= breadth;
        n.z *= breadth;
      }
    }
  }
  if (reiterated) {
    // A mature bough starts inside the crown. Trace the surviving leaf sites back
    // onto their supporting wood, keeping a shared shoulder once per junction.
    const shoulders = new Map<number, Site>();
    // A mature willow bears its curtains on the ramified part of a bough.
    // A high, inward-reaching bough can be exposed above the trunk as well.
    const stemRadius = wood.reduce((r, n) => n.order === 0 ? Math.max(r, n.radius) : r, 0);
    const crownBud = (n: Wood) => n.order > 0 && n.radius <= 0.30 * stemRadius
      && n.y > floor + 0.40 * depth
      && (n.y > floor + 0.70 * depth || Math.hypot(n.x, n.z) > 0.39 * size.crownRadius);
    for (const site of candidates) {
      if (outerWhips && !crownBud(wood[site.node])) continue;
      let at = site.node, distance = 0;
      while (distance < unit * 1.65 && wood[at].parent >= 0) {
        const parent = wood[at].parent, a = wood[at], b = wood[parent];
        if (!b.order || (outerWhips && !crownBud(b))) break;
        distance += Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
        at = parent;
      }
      if (site.priority > (shoulders.get(at)?.priority ?? -Infinity)) {
        shoulders.set(at, { ...site, node: at });
      }
    }
    if (outerWhips && !shoulders.size) {
      // A young or suppressed scaffold can lie entirely below the mature
      // crown band. Keep the highest actual living end as its growing point.
      candidates = [candidates.reduce((a, b) => wood[a.node].y >= wood[b.node].y ? a : b)];
    } else if (outerWhips || shoulders.size >= 4) candidates = [...shoulders.values()];
  }
  // Choose families from living shoots in three dimensions. Preserve isolated
  // limbs as well as dense banks of neighbouring shoots.
  const selected: Site[] = [];
  const distance2 = new Float64Array(candidates.length).fill(Infinity);
  let next = rng.int(candidates.length);
  const maturity = Math.min(1, size.crownRadius / 6);
  const families = reiterated ? 13 : layered ? 54 : 76;
  const count = Math.min(
    Math.round(6 + families * maturity ** 1.4),
    Math.max(6, Math.round(3.5 * Math.sqrt(candidates.length))),
  );
  while (selected.length < count) {
    const last = candidates[next], n = wood[last.node];
    selected.push(last);
    let best = 0;
    for (let j = 0; j < candidates.length; j++) {
      const q = wood[candidates[j].node];
      const d = ((n.x - q.x) ** 2 + (n.z - q.z) ** 2) / size.crownRadius ** 2 + ((n.y - q.y) / depth) ** 2;
      distance2[j] = Math.min(distance2[j], d);
      const merit = distance2[j] * (0.75 + 0.25 * candidates[j].priority);
      if (merit > best) {
        best = merit;
        next = j;
      }
    }
    if (best < 0.009) break;
  }
  const keep = new Uint8Array(wood.length), remap = new Int32Array(wood.length);
  function retainPath(node: number) {
    for (let i = node; i >= 0 && !keep[i]; i = wood[i].parent) keep[i] = 1;
  }
  for (const site of selected) retainPath(site.node);
  // A shaded stem can have no chosen spray while still owning a host root collar.
  for (let i = 0; i < wood.length; i++) {
    if (wood[i].order === 0 && wood[i].y <= 1.4) retainPath(i);
  }
  const scaffold = wood.filter((_, i) => keep[i]);
  let kept = 0;
  for (let i = 0; i < wood.length; i++) if (keep[i]) remap[i] = kept++;
  for (const n of scaffold) if (n.parent >= 0) n.parent = remap[n.parent];
  wood.length = 0;
  wood.push(...scaffold);
  leaves.length = 0;

  function extend(parent: number, dx: number, dy: number, dz: number, side: boolean, radius: number) {
    const p = wood[parent], x = p.x + dx, z = p.z + dz;
    if (reiterated) {
      // Preserve distance between sisters, even beyond the requested silhouette.
      // Fit the family together once all its forks have opened.
      const y = Math.max(floor + 0.6 * brush, p.y + dy);
      if (Math.hypot(dx, y - p.y, dz) < 1e-5) return parent;
      wood.push({ parent, order: p.order + Number(side), x, y, z, radius });
      return wood.length - 1;
    }
    // Reserve a little room for the leaves, easing outward travel at the rim.
    const radial = Math.hypot(x, z);
    const fromRadius = Math.hypot(p.x, p.z);
    let limit = Math.max(fromRadius, size.crownRadius - 0.55 * brush);
    if (layered && radial > fromRadius) {
      // Tangential travel is free. Outward travel gradually slows as the fan
      // fills its own sector; long shoots need not trace a common cylinder.
      const lobe = 0.5 + 0.5 * Math.cos(3 * Math.atan2(z, x) + sky);
      const room = Math.max(0, limit - fromRadius - size.crownRadius * 0.065 * lobe);
      limit = room > 0 ? fromRadius - room * Math.expm1((fromRadius - radial) / room) : fromRadius;
    }
    const scale = radial > limit ? limit / radial : 1;
    let rise = dy;
    if (layered && radial > 0) {
      // Where a fan reaches the outer dome, let its arc roll down a shoulder.
      // Limit the turn per internode so a crown boundary cannot kink the shoot.
      const r = radial / size.crownRadius;
      const azimuth = Math.atan2(z, x);
      const shoulder = 0.5 + 0.5 * Math.sin(2 * azimuth + sky);
      const roof = size.height - depth * (0.24 * r * r + 0.10 * r * shoulder);
      rise -= Math.min(Math.max(0, p.y + dy - roof), 0.48 * Math.hypot(dx, dy, dz));
    }
    const y = clamp(p.y + rise, floor + 0.6 * brush, size.height - 0.55 * brush);
    if (Math.hypot(x * scale - p.x, y - p.y, z * scale - p.z) < 1e-5) return parent;
    wood.push({
      parent,
      order: p.order + Number(side),
      x: x * scale,
      y,
      z: z * scale,
      radius,
    });
    return wood.length - 1;
  }
  function leaf(node: number, radius: number) {
    if (reiterated) {
      leaves.push({ node, radius, priority: 1 });
      return;
    }
    const p = wood[node];
    const room = Math.min(size.height - p.y, 2 * (p.y - floor), size.crownRadius - Math.hypot(p.x, p.z));
    if (room > 0.025 * unit) leaves.push({ node, priority: 1, radius: Math.min(radius, room) });
  }
  const phase = rng.range(0, Math.PI * 2);
  function pendant(base: number, az: number, length: number, width: number, split: boolean) {
    const root = wood[base];
    const steps = clamp(Math.ceil(length / (0.65 * unit)), 3, 8);
    const curl = rng.range(-0.85, 0.85), sway = rng.range(-0.12, 0.12);
    const finalPitch = rng.range(-1.53, -1.18);
    const startPitch = rng.range(0.05, 0.65);
    const bendRate = rng.range(3.3, 5.8);
    const leafPhase = rng.int(2);
    let at = base;
    for (let k = 1; k <= steps; k++) {
      const t = (k - 0.5) / steps, stride = length / steps;
      const tilt = finalPitch + (startPitch - finalPitch) * Math.exp(-bendRate * t);
      const bearing = az + curl * t;
      const across = Math.cos(tilt), drift = sway * Math.sin(Math.PI * 2 * t);
      const tip = extend(
        at,
        stride * (across * Math.cos(bearing) - drift * Math.sin(az)),
        stride * Math.sin(tilt),
        stride * (across * Math.sin(bearing) + drift * Math.cos(az)),
        k === 1,
        unit * (0.0015 + 0.006 * (1 - t) ** 1.3),
      );
      if (tip === at) break;
      at = tip;
      if (k === steps || k % 2 === leafPhase || (k === 1 && length > 2.1 * unit)) {
        leaf(at, width * (0.52 + 0.58 * Math.sin(Math.PI * t)) * rng.range(0.88, 1.13));
      }
      if (split && k === Math.ceil(0.45 * steps) && root.y - floor > 2 * unit) {
        pendant(
          at,
          az + (curl < 0 ? -1 : 1) * rng.range(0.65, 1.03),
          length * rng.range(0.28, 0.50),
          width * 0.64,
          false,
        );
      }
    }
  }
  // Inherit a plane of growth from one fork to the next. A strong continuation
  // and a smaller lateral divide the available buds; only the last units lengthen into whips.
  const divergence = species.branchAngle * Math.PI / 180;
  const droop = species.weep ?? 0.85;
  function shootStep(base: number, az: number, pitch: number, length: number, side: boolean, radius: number) {
    const run = length * Math.cos(pitch);
    return extend(base, run * Math.cos(az), length * Math.sin(pitch), run * Math.sin(az), side, radius);
  }
  function hangingTip(base: number, az: number, pitch: number, length: number, roll: number, split: boolean, fineForks = 0) {
    const clearance = wood[base].y - floor - 0.65 * brush;
    const room = Math.max(0, clearance) * 1.12;
    if (reiterated && room > 0 && length > 0.55 * room) {
      // Let several generations approach the ground at different heights.
      const spare = 0.45 * room;
      length = room - spare * Math.exp(-(length - 0.55 * room) / spare);
    } else {
      length = Math.min(length, room);
    }
    if (length < 0.07 * unit) {
      leaf(base, 0.40 * brush);
      return;
    }
    const steps = clamp(Math.ceil(length / (0.81 * unit)), 2, 7);
    const endPitch = -rng.range(1.52, 1.76) * (0.62 + 0.38 * droop);
    const bend = rng.range(2.8, 4.8);
    const width = brush * rng.range(0.70, 1.05) * (reiterated ? clamp(length / (1.55 * unit), 0.22, 0.81) : 1);
    const forkAt = Math.ceil(steps * rng.range(0.33, 0.59));
    const sideAngle = roll * rng.range(0.60, 1.0) * divergence;
    let at = base;
    for (let j = 1; j <= steps; j++) {
      const t = (j - 0.5) / steps;
      const tilt = endPitch + (pitch - endPitch) * Math.exp(-bend * t);
      const heading = az + roll * 0.34 * Math.sin(Math.PI * t);
      const tip = shootStep(at, heading, tilt, length / steps, j === 1, unit * (0.0016 + 0.006 * (1 - t)));
      if (at === tip) break;
      at = tip;
      const carriesDaughter = reiterated && j === forkAt && fineForks > 0 && length > 0.36 * unit;
      // Short whips carry a tip spray. Longer runs can also afford foliage between forks.
      const interiorSprayLength = (overlapping ? 2.30 : 0.95) * unit;
      const leafHere = j === steps || (j % 2 === 1 && (!reiterated || length > interiorSprayLength));
      if (leafHere && !carriesDaughter) leaf(at, width * (0.51 + 0.58 * Math.sin(Math.PI * t)));
      // The daughter shares the parent's falling tangent and then opens a
      // finer fringe. Re-starting every side shoot upright produces hooks.
      if (carriesDaughter) {
        // A short lateral reaches sideways into daylight before its free end
        // falls. It can bear a smaller copy of this arch at its own shoulder.
        hangingTip(at, heading + sideAngle * 1.35, tilt * 0.32 + 0.24,
          length * rng.range(0.34, 0.50), -roll, false, fineForks - 1);
      } else if (split && j === forkAt && length > 1.1 * unit) {
        hangingTip(at, heading + sideAngle, tilt + 0.40, length * rng.range(0.24, 0.42), -roll, false);
      }
    }
  }
  // The inner buds grow after the leading boughs have claimed their space;
  // their shorter secondary fans sit behind the outer curtains.
  const innerBuds: { node: number; az: number; pitch: number; span: number; drop: number; side: number }[] = [];
  function fan(
    base: number,
    az: number,
    pitch: number,
    span: number,
    drop: number,
    buds: number,
    side: number,
    lateral: boolean,
  ): number {
    const radius = reiterated
      ? Math.max(unit * 0.0035, span * (0.012 + 0.0035 * Math.sqrt(buds)))
      : unit * (0.004 + 0.0045 * Math.sqrt(buds));
    const tipPitch = pitch - (reiterated ? droop * rng.range(0.54, 0.96) : rng.range(0.20, 0.44));
    const tipAz = az + side * rng.range(0.08, 0.29);
    let knee: number;
    if (reiterated) {
      // The rising back, shoulder and falling tip form one arch at every
      // scale. The smaller daughter emerges before the parent finishes turning.
      const back = shootStep(base, az, pitch, 0.26 * span, lateral, radius);
      knee = shootStep(back, 0.5 * (az + tipAz), pitch * 0.65 + tipPitch * 0.35, 0.33 * span, false, radius * 0.91);
      if (buds >= 20 && span > 1.2 * unit) {
        innerBuds.push({ node: back, az: az + side * divergence, pitch: pitch + 0.18,
          span: span * 0.44, drop: drop * 0.58, side: -side });
      }
    } else {
      knee = shootStep(base, az, pitch, 0.54 * span, lateral, radius);
    }
    const tip = shootStep(knee, tipAz, tipPitch, (reiterated ? 0.41 : 0.46) * span, false, radius * 0.76);
    if (buds <= 2) {
      // A second attached whip already dresses the fork. Keep its junction
      // readable and reserve the shoulder spray for a single continuation.
      const shoulderWidth = brush * rng.range(0.78, 1.10);
      if (!reiterated || buds === 1) leaf(knee, shoulderWidth);
      hangingTip(tip, tipAz, tipPitch, drop * rng.range(0.68, 1.23), side, true, reiterated ? 2 : 0);
      if (buds === 2) {
        hangingTip(knee, tipAz - side * divergence, pitch - 0.28, drop * rng.range(0.40, 0.84), -side, false);
      }
      return knee;
    }
    const sideBuds = clamp(Math.round(buds * rng.range(0.28, 0.46)), 1, buds - 1);
    const spread = divergence * rng.range(0.78, 1.26);
    const bank = rng.range(-0.21, 0.28);
    // Older wood carries shorter pendants behind the advancing fan. Their
    // overlapping curtains occupy the gaps between the long outer whips.
    if (buds >= 4 && (!reiterated || buds <= 9)) {
      hangingTip(knee, az + side * spread * 0.8, pitch - 0.35, drop * rng.range(0.52, 0.94), side, false);
    }
    fan(
      tip,
      tipAz + side * 0.24 * spread,
      clamp(tipPitch + (reiterated ? 0.46 : 0.20) + bank, -0.32, 0.8),
      span * rng.range(0.66, 0.84),
      drop,
      buds - sideBuds,
      -side,
      false,
    );
    fan(
      knee,
      az - side * spread,
      clamp(pitch + 0.10 - bank, -0.26, 0.95),
      span * rng.range(0.53, 0.73),
      drop * (reiterated ? rng.range(0.78, 1.02) : rng.range(0.54, 0.85)),
      sideBuds,
      side,
      true,
    );
    return knee;
  }
  // Reserve buds for interior arches before extending the outer curtains.
  // Each arch starts on living wood. Its shoulder seeks a gap in projection
  // between the other crowns, where it can intercept overhead light.
  const secondary: { node: number; span: number; drop: number; buds: number; roll: number }[] = [];
  const claims: { x: number; z: number }[] = [];
  const placement = new Random(seed ^ 0x43524f57);
  for (const s of selected) {
    const origin = remap[s.node], host = wood[origin], parent = wood[host.parent];
    const az = Math.atan2(host.z, host.x);
    const outward = Math.atan2(
      host.z - parent.z + unit * 0.35 * Math.sin(az),
      host.x - parent.x + unit * 0.35 * Math.cos(az),
    );
    const bearing = outward + rng.range(-0.45, 0.45);
    const reach = Math.hypot(host.x, host.z) / size.crownRadius;
    if (layered) {
      const sector = 0.54 + 0.29 * Math.cos(az - phase) + 0.13 * Math.sin(3 * az + phase);
      const exposure = clamp(0.33 * (host.y - floor) / depth + 0.56 * reach + 0.24 * sector, 0.15, 1);
      const span = unit * rng.range(1.15, 1.95) * (0.78 + 0.37 * exposure);
      const drop = depth * (0.115 + reach * (0.25 + 0.68 * sector));
      const tips = Math.max(
        3,
        Math.round((4 + 7 * species.branchiness) * (0.66 + 0.60 * exposure) * rng.range(0.75, 1.30)),
      );
      const pitch = clamp(
        Math.atan2(host.y - parent.y, Math.hypot(host.x - parent.x, host.z - parent.z)),
        -0.25,
        0.85,
      );
      if (reiterated) {
        // Reinvest a comparable supply of buds in fewer persistent scaffold
        // boughs. Their axes carry several successively smaller daughter crowns.
        const roll = rng.chance(0.5) ? 1 : -1;
        const vigor = clamp(0.72 + 0.46 * sector + rng.range(-0.18, 0.18), 0.60, 1.25);
        const budget = Math.max(5, Math.round(tips * (1 + 2.65 * maturity) * vigor));
        const arch = span * (1 + 0.82 * maturity) * vigor;
        const hanging = depth * (0.12 + 0.63 * sector + 0.12 * reach) * rng.range(0.78, 1.22);
        let outerBuds = budget;
        let lateralBud: (typeof secondary)[number] | undefined;
        if (overlapping && budget >= 8) {
          // Outer shoulders carry the long curtains. Keep a smaller share of
          // buds for the upward arches that cover the middle of the crown.
          const share = outerWhips ? placement.range(0.29, 0.41) : placement.range(0.44, 0.59);
          const insideBuds = Math.round(budget * share);
          let anchor = origin;
          const radiusAtBud = Math.hypot(host.x, host.z) * placement.range(0.38, 0.68);
          while (!outerWhips && wood[anchor].parent >= 0 && wood[wood[anchor].parent].order > 0
            && Math.hypot(wood[anchor].x, wood[anchor].z) > radiusAtBud) {
            anchor = wood[anchor].parent;
          }
          lateralBud = { node: anchor, span: arch * placement.range(0.58, 0.90),
            drop: hanging * (outerWhips ? placement.range(0.24, 0.42) : placement.range(0.34, 0.61)), buds: insideBuds, roll: -roll };
          outerBuds -= insideBuds;
          claims.push({ x: host.x + 1.6 * arch * Math.cos(bearing), z: host.z + 1.6 * arch * Math.sin(bearing) });
        }
        const shoulder = fan(origin, bearing, 0.42 + 0.63 * pitch, arch, hanging, outerBuds, roll, false);
        if (lateralBud) {
          if (outerWhips) lateralBud.node = shoulder;
          secondary.push(lateralBud);
        }
        continue;
      }
      fan(origin, bearing, 0.25 + 0.62 * pitch, span, drop, tips, rng.chance(0.5) ? 1 : -1, false);
      continue;
    }
    const span = unit * rng.range(0.78, 1.45);
    const topRoom = Math.max(0, size.height - host.y - brush);
    let at = origin;
    const sway = rng.chance(0.5) ? -1 : 1;
    for (let j = 0; j < 4; j++) {
      const turn = bearing + sway * 0.12 * j;
      const stride = span * (0.49 - 0.06 * j);
      const rise = j < 2 ? Math.min(topRoom * 0.22, stride * (0.82 - 0.31 * j)) : stride * (0.65 - 0.35 * j);
      at = extend(
        at,
        stride * Math.cos(turn),
        rise,
        stride * Math.sin(turn),
        false,
        unit * (0.026 - 0.004 * j),
      );
      if (j === 0 || j === 2) {
        // Short leafy shoots crest each arch. Only the older, longer extensions form the skirt.
        const light = turn - sway * rng.range(0.48, 1.26);
        const run = span * rng.range(0.40, 0.88);
        const up = Math.min(wood[at].y - floor, size.height - wood[at].y - brush);
        const crest = extend(
          at,
          run * 0.48 * Math.cos(light),
          Math.min(Math.max(0, up), run * 0.72),
          run * 0.48 * Math.sin(light),
          true,
          unit * 0.008,
        );
        leaf(crest, brush * rng.range(1.20, 1.78));
        const end = extend(
          crest,
          run * 0.64 * Math.cos(light + 0.22 * sway),
          -run * rng.range(0.15, 0.50),
          run * 0.64 * Math.sin(light + 0.22 * sway),
          false,
          unit * 0.003,
        );
        leaf(end, brush * rng.range(0.8, 1.1));
      }
      const lateral = turn + (j % 2 ? 1 : -1) * sway * rng.range(0.56, 1.10);
      const arm = span * rng.range(0.35, 0.82);
      const start = extend(
        at,
        arm * Math.cos(lateral),
        0.22 * arm,
        arm * Math.sin(lateral),
        true,
        unit * 0.012,
      );
      const sector = 0.53 + 0.31 * Math.cos(az - phase) + 0.12 * Math.sin(3 * az + phase);
      const drop = depth * (0.065 + reach * (0.19 + 0.78 * sector)) * rng.range(0.63, 1.37);
      const length = Math.min(drop * 1.2, (wood[start].y - floor - 0.6 * brush) * 1.16);
      if (length > 0.15 * unit) {
        pendant(start, lateral, length, brush * rng.range(0.85, 1.38), j % 2 === 0 && rng.chance(0.65));
      }
    }
  }
  for (const bud of secondary) {
    const base = wood[bud.node];
    const reach = bud.span * 1.55;
    const phase = placement.range(0, Math.PI * 2);
    let heading = phase, highest = -Infinity;
    for (let i = 0; i < 12; i++) {
      const az = phase + i * Math.PI / 6;
      const x = base.x + reach * Math.cos(az), z = base.z + reach * Math.sin(az);
      const clearance = Math.min(...claims.map(p => Math.hypot(x - p.x, z - p.z)));
      const excess = Math.max(0, Math.hypot(x, z) - 0.60 * size.crownRadius);
      const score = clearance - 2 * excess;
      if (score > highest) { highest = score; heading = az; }
    }
    claims.push({ x: base.x + reach * Math.cos(heading), z: base.z + reach * Math.sin(heading) });
    fan(bud.node, heading, placement.range(0.71, 1.22), bud.span, bud.drop, bud.buds, bud.roll, true);
  }
  for (const bud of innerBuds) fan(bud.node, bud.az, bud.pitch, bud.span, bud.drop, 3, bud.side, true);
  if (reiterated) fitBoughs(wood, leaves, size, floor, outerWhips ? 2.0 : overlapping ? 1.4 : 4);
  if (mode === "sunlit" || outerWhips) exposeWillowSprays(wood, leaves, size, floor, kept, unit);
  // Carry each spray's section into its supporting fork. Slender willow twigs
  // can span a long distance under their own weight without becoming thick limbs.
  const area = new Float64Array(wood.length);
  for (let i = wood.length - 1; i >= 0; i--) {
    const n = wood[i];
    // The original bole already supports the surveyed tree. Only the new shoots
    // contribute additional pipe area to it.
    if (i < kept) n.radius = Math.hypot(n.radius, Math.sqrt(area[i]));
    else n.radius = Math.max(n.radius, Math.sqrt(area[i]));
    if (n.parent >= 0) area[n.parent] += i < kept ? area[i] : n.radius ** 2;
  }
  return true;
}

/** Fit the completed crown as a whole. Keep each lower stem where its host
 * placed it, including on a multi-stem tree. A whip can fall below its anchor. */
function fitBoughs(wood: Wood[], leaves: Site[], size: TreeSize, floor: number, shoulderSpread: number): void {
  const anchor = new Int32Array(wood.length);
  const extent = new Float64Array(wood.length);
  for (const site of leaves) extent[site.node] = Math.max(extent[site.node], site.radius);
  const footHeight = Math.min(1.3716, 0.45 * size.height);
  const pivotY = Math.max(footHeight, floor);
  let across = 1, up = 1;
  for (let i = 0; i < wood.length; i++) {
    const n = wood[i];
    anchor[i] = n.parent < 0 || (n.order === 0 && n.y <= footHeight) ? i : anchor[n.parent];
    const foot = wood[anchor[i]];
    const reach = Math.hypot(n.x - foot.x, n.z - foot.z) + extent[i];
    if (reach > 0) across = Math.min(across, Math.max(0, size.crownRadius - Math.hypot(foot.x, foot.z)) / reach);
    const rise = n.y - pivotY + extent[i];
    if (rise > 0) up = Math.min(up, (size.height - pivotY) / rise);
  }
  for (let i = 0; i < wood.length; i++) {
    const n = wood[i], foot = wood[anchor[i]];
    // Preserve the room occupied by inner boughs when one long limb sets the
    // crown diameter. This map stays strictly increasing through the outer fan.
    const reach = Math.hypot(n.x - foot.x, n.z - foot.z);
    const room = Math.max(1e-6, size.crownRadius - Math.hypot(foot.x, foot.z));
    const fraction = across * reach / room;
    const spread = Math.min(1, across * (1 + shoulderSpread) / (1 + shoulderSpread * fraction));
    n.x = foot.x + spread * (n.x - foot.x);
    n.z = foot.z + spread * (n.z - foot.z);
    if (n.y > pivotY) n.y = pivotY + up * (n.y - pivotY);
  }
  let retained = 0;
  for (const site of leaves) {
    const n = wood[site.node];
    site.radius = Math.min(site.radius, size.height - n.y, 2 * (n.y - floor), size.crownRadius - Math.hypot(n.x, n.z));
    if (site.radius > 0) leaves[retained++] = site;
  }
  leaves.length = retained;
}

/** Allocate one flush of foliage against the standing canopy. Each projection
 * records the highest live spray seen from a different patch of sky. Lower
 * curtains can still receive side light, especially at the edge of a bough. */
function exposeWillowSprays(wood: Wood[], leaves: Site[], size: TreeSize, floor: number, scaffold: number, unit: number) {
  const cell = Math.max(0.09 * size.crownRadius, 0.32 * unit);
  const slopes = [[0, 0], [0.75, 0], [-0.75, 0], [0, 0.75], [0, -0.75]];
  const roofs = slopes.map(() => new Map<string, number>());
  const occupied = new Set(leaves.map(site => site.node));
  function column(n: Wood, dx: number, dz: number) {
    return Math.floor((n.x - n.y * dx) / cell) + "," + Math.floor((n.z - n.y * dz) / cell);
  }
  for (const site of leaves) {
    const n = wood[site.node];
    slopes.forEach(([dx, dz], i) => {
      const key = column(n, dx, dz);
      roofs[i].set(key, Math.max(roofs[i].get(key) ?? -Infinity, n.y + site.radius));
    });
  }
  function light(n: Wood) {
    let sky = 0;
    slopes.forEach(([dx, dz], i) => {
      const depth = (roofs[i].get(column(n, dx, dz)) ?? n.y) - n.y;
      sky += 1 - clamp((depth - 0.35 * unit) / (1.8 * unit), 0, 1);
    });
    return sky / slopes.length;
  }
  const sources = leaves.map(site => ({ site, light: light(wood[site.node]) }))
    .filter(({ site, light }) => light < 0.46 && Math.hypot(wood[site.node].x, wood[site.node].z) < 0.76 * size.crownRadius)
    .sort((a, b) => a.light - b.light);
  const buds: { node: number; score: number; room: number }[] = [];
  for (let i = scaffold; i < wood.length; i++) {
    const n = wood[i], reach = Math.hypot(n.x, n.z) / size.crownRadius;
    if (occupied.has(i) || n.radius > 0.014 * unit || reach < 0.58) continue;
    const sky = light(n);
    if (sky < 0.54) continue;
    const room = Math.min(size.height - n.y, 2 * (n.y - floor), size.crownRadius * (1 - reach));
    if (room > 0.10 * unit) buds.push({ node: i, score: sky + 0.45 * reach, room });
  }
  buds.sort((a, b) => b.score - a.score);
  const count = Math.min(sources.length, buds.length, Math.round(leaves.length * 0.24));
  for (let i = 0; i < count; i++) {
    const site = sources[i].site, bud = buds[i];
    site.node = bud.node;
    site.radius = Math.min(site.radius, bud.room);
  }
}
