import type { LeafSet, LeafSprite } from "../scans.ts";
import { Random, hashSeed } from "../random.ts";

/**
 * A long-needled pine's brushes as Cambium's twigs carry them (`ScanLook.needleStars`): the needles of one shoot's end
 * standing out all round it, 20 cm and more, drawn one by one. Four pictures to a sheet: two of a brush from the side,
 * two of one end-on. Its shoot photographs laid small and many to a card (`clusterTufts`) were a fern's fronds from
 * under the tree and a broad leaf's lobes from the tee.
 */
const CELL = 128;
/** A needle's length and where a brush stands in its picture (px of a 128 px cell). */
const NEEDLE = 58;
const SIDE_FOOT = 46;
const SHOOT = 20;
/**
 * Spokes to a brush, and needles to a spoke: few enough for sky between them once a brush is some twenty pixels wide, as
 * it is from a tee (its fourth mip, 8 px of these to a texel). Three times as many, thinner, were a disc there.
 */
const SPOKES = 19;
const PER = 7;

const side = (x: number, y: number): LeafSprite => ({ x, y, w: CELL, h: CELL, base: [CELL / 2, SIDE_FOOT], tip: [CELL / 2, SIDE_FOOT + NEEDLE], size: 1 });
const end = (x: number, y: number): LeafSprite => ({ x, y, w: CELL, h: CELL, base: [CELL / 2, CELL / 2], tip: [CELL / 2, CELL / 2 + NEEDLE], size: 1 });
const made = new Map<string, LeafSet>();

/** The sheet of brushes drawn for a shoot sheet, `needleCm` long: one object to a sheet, so two species share its layer. */
export function starSet(from: LeafSet, needleCm: number): LeafSet {
  const id = `${from.id}:${needleCm}`;
  let set = made.get(id);
  if (!set) {
    set = { ...from, size: [2 * CELL, 2 * CELL], lengthCm: needleCm, stars: true, sprites: [side(0, 0), side(CELL, 0), end(0, CELL), end(CELL, CELL)] };
    made.set(id, set);
  }
  return set;
}

/** Draws a star sheet's four brushes over `albedo` and `normal` (`size` square, RGBA), in its photographs' own hue. */
export function drawStars(set: LeafSet, size: number, albedo: Uint8Array, normal: Uint8Array): void {
  const k = size / (2 * CELL);
  const hue = set.meanLinear.map((c) => 255 * Math.pow(c, 1 / 2.2));
  for (let i = 0; i < size * size * 4; i += 4) {
    albedo[i + 3] = 0;
    normal[i] = normal[i + 1] = 128;
    normal[i + 2] = 128;
    normal[i + 3] = 255;
  }
  set.sprites.forEach((s, cell) => {
    const rng = new Random(hashSeed(9176 + cell * 131));
    const endOn = s.base[1] === CELL / 2;
    const needles: { x: number; y: number; dx: number; dy: number; front: number; tone: number }[] = [];
    for (let b = 0; b < SPOKES; b++) {
      const t = (b + rng.next()) / SPOKES;
      // (From the shoot's tip, where they point on, back along it, where they stand square and fall behind.)
      const open = endOn ? 0.75 + 0.8 * Math.sqrt(t) : 0.1 + 1.75 * t;
      // (End-on they go round it evenly; from the side to either hand in turn, more of them out to its edge than at the eye.)
      const round = endOn ? (b * 7 * 2 * Math.PI) / SPOKES + rng.range(-0.1, 0.1) : (b % 2) * Math.PI + rng.range(-1.05, 1.05);
      for (let q = 0; q < PER; q++) {
        const th = open + rng.range(-0.07, 0.07), ph = round + rng.range(-0.07, 0.07), len = NEEDLE * rng.range(0.78, 1.02);
        const out = Math.sin(th), on = Math.cos(th);
        const dx = out * Math.cos(ph) * len, dy = (endOn ? out * Math.sin(ph) : on) * len;
        needles.push({ x: s.base[0], y: s.base[1] + (endOn ? 0 : SHOOT * (0.5 - t)), dx, dy, front: endOn ? on : out * Math.sin(ph), tone: rng.range(0.88, 1.12) });
      }
    }
    needles.sort((a, b) => a.front - b.front);
    for (const n of needles) {
      const len = Math.hypot(n.dx, n.dy);
      if (len < 6) continue;
      const ux = n.dx / len, uy = n.dy / len, droop = -0.07 * len;
      for (let y = Math.max(0, Math.floor((Math.min(n.y, n.y + n.dy) - 6) * k)); y < Math.min(CELL * k, (Math.max(n.y, n.y + n.dy) + 6) * k); y++) {
        for (let x = Math.max(0, Math.floor((Math.min(n.x, n.x + n.dx) - 6) * k)); x < Math.min(CELL * k, (Math.max(n.x, n.x + n.dx) + 6) * k); x++) {
          const px = (x + 0.5) / k - n.x, py = (y + 0.5) / k - n.y;
          const t = (px * ux + py * uy) / len;
          if (t < 0 || t > 1) continue;
          // (Each a little bowed, and as wide as a texel to its last third: finer, its mips lost it.)
          const across = Math.abs(px * -uy + py * ux - droop * t * t * ux);
          const cover = Math.min(1, Math.max(0, (t < 0.65 ? 0.95 : 0.95 - 0.9 * (t - 0.65)) + 0.5 - across));
          if (cover <= 0) continue;
          const i = ((Math.round(s.y * k) + y) * size + Math.round(s.x * k) + x) * 4;
          // (Dark in the brush's heart, light at its needles' ends, those behind in the shade of those before.)
          const light = n.tone * (0.36 + 0.92 * Math.min(1, t * 1.2)) * (0.86 + 0.2 * n.front);
          const was = albedo[i + 3] / 255, alpha = cover + (1 - cover) * was, w = cover / alpha;
          for (let c = 0; c < 3; c++) albedo[i + c] = Math.min(255, Math.round((1 - w) * albedo[i + c] + w * hue[c] * light));
          normal[i] = Math.round((1 - w) * normal[i] + w * (128 + 70 * ux));
          normal[i + 1] = Math.round((1 - w) * normal[i + 1] + w * (128 + 70 * uy));
          albedo[i + 3] = Math.round(255 * alpha);
        }
      }
    }
  });
}
