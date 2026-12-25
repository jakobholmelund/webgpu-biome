// A terminal spray in shoot space. +Z continues its parent axis, +Y faces the sky.
// The same seed defines the forks at all distances. Only their representation changes.
import { Random, hashSeed } from "../random.ts";

type V3 = [number, number, number];
type Form = "pine-tuft" | "conifer-comb" | "shrub-sprig";

interface Stem {
  a: V3;
  b: V3;
  r0: number;
  r1: number;
}

interface Bud {
  origin: V3;
  axis: V3;
  roll: number;
  size: number;
  folded: boolean;
}

export interface Shoot {
  stems: Stem[];
  buds: Bud[];
  /** A pine's: the ends of its twigs, the leader's first, each where its brush stands. The same at every distance. */
  brushes: { at: V3; axis: V3 }[];
}

function along(a: V3, b: V3, t: number): V3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function direction(a: V3, b: V3): V3 {
  const d = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  return [(b[0] - a[0]) / d, (b[1] - a[1]) / d, (b[2] - a[2]) / d];
}

// A pine candle carries an older whorl below the current flush. Build all
// attachment points before thinning so every tier shares the same leaders.
function pineShoot(seed: number, droop: number, lod: 0 | 1 | 2, lobeDensity = 0): Shoot {
  const rng = new Random(hashSeed(seed) ^ 0x41ac2b);
  const root: V3 = [0, 0, 0];
  const bow = rng.range(-0.085, 0.085);
  const lift = rng.range(0.10, 0.20) - 0.15 * droop;
  const heel: V3 = [bow * 0.24, lift * 0.24, rng.range(0.19, 0.25)];
  const tip: V3 = [bow, lift, rng.range(0.54, 0.64)];
  const stems: Stem[] = [], buds: Bud[] = [];
  if (lod < 2) {
    stems.push({ a: root, b: heel, r0: 1, r1: 0.78 }, { a: heel, b: tip, r0: 0.78, r1: 0.36 });
  }
  const sides = [];
  const hand = rng.next() < 0.5 ? 1 : -1;
  for (let i = 0; i < 5; i++) {
    const distal = i >= 2, dorsal = i === 4;
    const sign = (i % 2 ? 1 : -1) * hand;
    const a = distal ? along(heel, tip, rng.range(0.24, 0.53)) : along(root, heel, rng.range(0.66, 1));
    const b: V3 = [
      a[0] + sign * (dorsal ? 0.05 : distal ? 0.22 : 0.36) * rng.range(0.83, 1.15),
      a[1] + rng.range(-0.04, 0.07) + (dorsal ? 0.19 : distal ? 0.08 : 0.02),
      tip[2] * (distal && !dorsal ? 0.91 : 0.65) + rng.range(-0.065, 0.065),
    ];
    sides.push({ a, b });
    if (lod === 0) stems.push({ a, b, r0: distal ? 0.49 : 0.63, r1: 0.24 });
  }
  // (A long-needled pine's twigs turn up at their ends.)
  const brushes = [{ a: heel, b: tip }, ...sides].map(({ a, b }) => {
    const d = direction(a, b);
    return { at: b, axis: direction(root, [d[0], d[1] * 0.7 + 0.42 - 0.3 * droop, d[2]]) };
  });
  function fan(a: V3, b: V3, count: number, scale: number) {
    const roll = rng.range(-1.5, 1.5);
    const d = direction(a, b);
    for (let i = 0; i < count; i++) {
      const t = i / count;
      const angle = roll + t * 2 * Math.PI;
      const axis = direction(root, [
        d[0] + 0.31 * Math.cos(angle),
        d[1] * 0.64 + 0.29 + 0.26 * Math.sin(angle),
        d[2] + rng.range(-0.10, 0.15),
      ]);
      buds.push({
        origin: along(a, b, 1 - t * 0.48), axis, roll: roll + t * Math.PI,
        size: scale * rng.range(0.88, 1.10), folded: i < 2,
      });
    }
  }
  if (lod === 0) {
    fan(heel, tip, 4, 1.04);
    for (const { a, b } of sides) fan(a, b, 3, 1);
    fan(root, heel, 3, 0.88);
  } else {
    // The side shoots now include their own stems in the brush image.
    for (const { a, b } of sides.slice(0, lod === 1 ? 5 : 2)) {
      const axis = direction(a, b);
      axis[1] += 0.18;
      buds.push({ origin: a, axis: direction(root, axis), roll: rng.range(-1, 1), size: 1.08, folded: false });
    }
    fan(heel, along(heel, tip, lod === 1 ? 0.70 : 0.30), lod === 1 ? 3 : 2, 0.96);
    if (lod === 1) fan(root, heel, 1, 0.94);
  }
  if (lobeDensity > 0) {
    const cRng = new Random(hashSeed(seed) ^ 0x5c3e1a9d);
    if (lod === 0) {
      const clusters = Math.max(1, Math.round(4 * lobeDensity));
      for (let i = 0; i < clusters; i++) {
        const ang = (i / clusters) * Math.PI * 2 + cRng.range(-0.35, 0.35);
        const rad = cRng.range(0.14, 0.30);
        const a: V3 = [Math.cos(ang) * rad * 0.45, cRng.range(0.06, 0.14), 0.30 + cRng.range(-0.08, 0.18)];
        const b: V3 = [Math.cos(ang) * rad, a[1] + cRng.range(0.08, 0.18), a[2] + cRng.range(0.12, 0.24)];
        fan(a, b, 3, 1.02);
      }
    } else if (lod === 1) {
      const extra = Math.max(1, Math.round(5 * lobeDensity));
      for (let i = 0; i < extra; i++) {
        const ang = (i / extra) * Math.PI * 2 + cRng.range(-0.35, 0.35);
        const org: V3 = [Math.cos(ang) * cRng.range(0.10, 0.26), cRng.range(0.04, 0.16), cRng.range(0.18, 0.48)];
        const axis = direction(root, [Math.cos(ang) * 0.55, cRng.range(0.24, 0.56), cRng.range(0.62, 0.95)]);
        buds.push({ origin: org, axis, roll: cRng.range(-1.2, 1.2), size: cRng.range(0.96, 1.12), folded: false });
      }
    } else {
      const extra = Math.max(1, Math.round(3 * lobeDensity));
      for (let i = 0; i < extra; i++) {
        const ang = (i / extra) * Math.PI * 2 + cRng.range(-0.35, 0.35);
        const org: V3 = [Math.cos(ang) * cRng.range(0.08, 0.22), cRng.range(0.04, 0.14), cRng.range(0.16, 0.44)];
        const axis = direction(root, [Math.cos(ang) * 0.52, cRng.range(0.22, 0.50), cRng.range(0.65, 0.96)]);
        buds.push({ origin: org, axis, roll: cRng.range(-1.2, 1.2), size: cRng.range(0.98, 1.14), folded: false });
      }
    }
  }
  return { stems, buds, brushes };
}

export function planShoot(form: Form, seed: number, droop: number, lod: 0 | 1 | 2, lobeDensity = 0): Shoot {
  if (form === "pine-tuft") return pineShoot(seed, droop, lod, lobeDensity);
  const comb = form === "conifer-comb";
  const rng = new Random(hashSeed(seed) ^ 0x2d76ac1b);
  const length = (comb ? 0.74 : 0.54) * rng.range(0.94, 1.06);
  const spread = (comb ? 0.27 : 0.36) * rng.range(0.92, 1.06);
  const lean = rng.range(-0.095, 0.095);
  const pitch = (comb ? 0.14 : 0.24) - 0.42 * droop;
  const bow = (comb ? -0.28 : 0.09) * rng.range(0.75, 1.25);
  const root: V3 = [0, 0, 0];
  const leader = (t: number): V3 => [
    length * (lean * t + rng.range(-0.025, 0.025)),
    length * (pitch * t + bow * t * (1 - t) + rng.range(-0.02, 0.02)),
    length * t,
  ];
  const heel = leader(rng.range(0.17, 0.24));
  const waist = leader(rng.range(0.41, 0.49));
  const neck = leader(rng.range(0.66, 0.75));
  const tip = leader(1);

  // Alternate the fork heights and give each side its own load and roll.
  // The proximal arms split again at the elbow. Shorter arms carry a spur.
  const arms = [];
  const hand = rng.next() < 0.5 ? -1 : 1;
  for (let k = 0; k < 4; k++) {
    const distal = k >= 2;
    const side = (k % 2 ? -1 : 1) * hand;
    const offset = (k % 2 ? 0.61 : 0.14) + rng.range(-0.11, 0.11);
    const start = distal ? along(waist, neck, offset) : along(heel, waist, offset);
    const reach = side * spread * (distal ? 0.65 : 1) * rng.range(0.82, 1.12);
    const rise = (distal ? 0.11 : -0.03) + rng.range(-0.23, 0.23) - droop * 0.72;
    const end: V3 = [
      start[0] + reach,
      start[1] + rise * Math.abs(reach),
      length * ((distal ? 0.91 : 0.63) + rng.range(-0.07, 0.07)),
    ];
    const elbow = along(start, end, rng.range(0.43, 0.64));
    if (!distal) {
      elbow[0] += reach * 0.1;
      elbow[1] -= Math.abs(reach) * (comb ? 0.15 : 0.07);
    }
    const spur: V3 = [
      elbow[0] + reach * (distal ? 0.61 : 0.23),
      elbow[1] + Math.abs(reach) * (comb ? -0.23 : 0.35) * rng.range(0.58, 1.22),
      elbow[2] + length * (distal ? 0.05 : 0.31),
    ];
    arms.push({ start, elbow, end, spur, side, distal, offset });
  }

  const stems: Stem[] = [], buds: Bud[] = [];
  const stem = (a: V3, b: V3, r0: number, r1: number) => stems.push({a, b, r0, r1});
  // Sprays turn relative to their supporting internode. Their attachment
  // is sampled on the wood, even when a fork is simplified to one chord.
  function bud(a: V3, b: V3, t: number, yaw: number, lift: number, size: number, folded = true) {
    const d = direction(a, b);
    const angle = yaw + rng.range(-0.12, 0.12);
    const c = Math.cos(angle), s = Math.sin(angle);
    const axis: V3 = [d[0] * c + d[2] * s, d[1] * 0.58 + lift + rng.range(-0.1, 0.1), d[2] * c - d[0] * s];
    const roll = (yaw < 0 ? -1 : 1) * rng.range(0.1, comb ? 0.71 : 1.02);
    buds.push({ origin: along(a, b, t), axis: direction(root, axis), roll, size: size * rng.range(0.90, 1.09), folded });
  }

  const lift = (comb ? 0.16 : 0.23) - droop * 0.53;
  if (lod === 0) {
    const shaft = [root, heel, waist, neck, tip];
    const radii = [1, 0.84, 0.69, 0.48, 0.22];
    for (let i = 0; i < 4; i++) {
      const a = shaft[i], b = shaft[i+1];
      stem(a, b, radii[i], radii[i+1]);
      const side = (i % 2 ? -1 : 1) * hand;
      bud(a, b, 0.54, -side * 0.72, lift - 0.24, 0.91, !comb && i > 1);
      bud(a, b, 1, side * (i === 3 ? 0.04 : 0.53), lift, 1.06);
    }
    for (const {start, elbow, end, spur, side, distal} of arms) {
      if (distal) {
        stem(start, end, 0.39, 0.18);
      } else {
        stem(start, elbow, 0.54, 0.42);
        stem(elbow, end, 0.33, 0.17);
        bud(start, elbow, 0.72, side * 0.45, lift - 0.23, 0.9, false);
        bud(start, elbow, 1, -side * 0.46, lift + 0.12, 0.97, !comb);
      }
      stem(elbow, spur, distal ? 0.2 : 0.27, 0.12);
      bud(elbow, end, 1, -side * 0.18, lift, 1.04);
      bud(elbow, spur, 1, side * 0.09, lift, 0.93);
      if (!comb) {
        bud(elbow, end, 0.57, side * 0.54, lift - 0.35, 0.95, !distal);
        bud(elbow, spur, 0.65, -side * 0.63, lift + 0.19, 0.95);
      }
    }
  } else if (lod === 1) {
    stem(root, waist, 1, 0.69);
    stem(waist, tip, 0.69, 0.22);
    bud(root, waist, 0.8, 0.1, lift + 0.24, 1.02);
    bud(waist, tip, 0.93, 0, lift, 1);
    for (const {end, side, distal, offset} of arms) {
      const t = distal ? offset * (neck[2] - waist[2]) / (tip[2] - waist[2])
        : (heel[2] + offset * (waist[2] - heel[2])) / waist[2];
      const start = distal ? along(waist, tip, t) : along(root, waist, t);
      stem(start, end, distal ? 0.39 : 0.54, 0.17);
      bud(start, end, 0.42, side * 0.29, lift - 0.25, 0.96);
      bud(start, end, 0.86, -side * 0.44, lift + 0.08, 1);
    }
  } else {
    // Four aggregate sprays follow the two shoulders, leader and lower fan.
    for (const {end, side} of arms.slice(0, 2)) bud(heel, end, 0, -side * 0.16, lift, 1.02);
    bud(waist, tip, 0, 0, lift + 0.22, 1.04);
    bud(heel, neck, 0.74, -lean * 2, lift - 0.39, 0.98);
  }
  return {stems, buds, brushes: []};
}
