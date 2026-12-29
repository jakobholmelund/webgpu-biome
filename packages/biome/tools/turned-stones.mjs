// How a scanned stone lies when it is turned onto another side: what lab/places/turned.ts keeps of it.
//
//   node --import ./test/dedupe-three.mjs tools/turned-stones.mjs limestoneBoulder boulderErratic ...     (in packages/biome)
//
// The scans are closed all round, so a boulder has more faces than the one it was photographed on. Each line it prints is
// one way to lie: how far it is leaned and toward where (its own axes), how high over its own middle the ground comes (`rise`), how
// far out it meets it, and where the middle of that foot is. A scan that was closed with a flat cut underneath keeps the cut
// in the ground: turned up, it is a sawn face.

import { readFileSync } from "node:fs";
import { SCANNED, SCANNED_COAST } from "../../rocks/src/scanned/index.ts";
import { inflate, readScannedMesh } from "../../rocks/src/scanned/mesh.ts";

const ALL = { ...SCANNED, ...SCANNED_COAST }, DEEP = 0.17, DEEPER = 0.3;
for (const name of process.argv.slice(2)) {
  const a = ALL[name], mesh = readScannedMesh(await inflate(new Uint8Array(readFileSync(new URL(a.mesh)))), a), l = mesh.levels[0], k = a.size / 32767;
  const at = Array.from({ length: a.levels[0].vertices }, (_, v) => [0, 1, 2].map((c) => mesh.place[(l.firstVertex + v) * 4 + c] * k)), found = [];
  // The largest flat patch that faces down, as a share of the whole skin.
  let skin = 0, cut = 0;
  for (let t = 0; t < l.corners; t += 3) {
    const [p, q, r] = [0, 1, 2].map((j) => at[mesh.index[l.firstCorner + t + j]]), u = q.map((v, c) => v - p[c]), w = r.map((v, c) => v - p[c]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], area = Math.hypot(...n) / 2;
    skin += area;
    if (n[1] < -1.97 * area) cut += area;
  }
  const sawn = cut / skin > 0.06;
  for (const lean of [0.45, 0.6, 0.8, 1.2, 1.57, 1.95, 2.4, 2.8, Math.PI]) for (let j = 0; j < (lean === Math.PI ? 1 : 12); j++) {
    // (The quaternion that `packScannedRocks` makes of a lean, as a turn of a point.)
    const to = (j / 12) * 2 * Math.PI, s = Math.sin(lean / 2), q = [Math.sin(to) * s, 0, -Math.cos(to) * s, Math.cos(lean / 2)];
    const turned = at.map(([x, y, z]) => {
      const [qx, , qz, w] = q, cx = -qz * y + w * x, cy = qz * x - qx * z + w * y, cz = qx * y + w * z;
      return [x + 2 * (-qz * cy), y + 2 * (qz * cx - qx * cz), z + 2 * (qx * cy)];
    });
    const low = Math.min(...turned.map((p) => p[1])), high = Math.max(...turned.map((p) => p[1])), ground = low + (sawn ? DEEPER : DEEP) * (high - low), foot = turned.filter((p) => Math.abs(p[1] - ground) < 0.03 * (high - low));
    const x = (Math.min(...foot.map((p) => p[0])) + Math.max(...foot.map((p) => p[0]))) / 2, z = (Math.min(...foot.map((p) => p[2])) + Math.max(...foot.map((p) => p[2]))) / 2;
    // (On the whole as wide at the foot as this; and how far the widest of it hangs over.)
    const wide = foot.reduce((r, p) => r + Math.hypot(p[0] - x, p[2] - z), 0) / foot.length, over = Math.max(...turned.map((p) => Math.hypot(p[0] - x, p[2] - z))), mass = turned.reduce((r, p) => [r[0] + p[0], r[1] + p[2]], [0, 0]).map((v) => v / turned.length);
    if (sawn && lean > 0.95) continue;
    found.push({ lean, to, foot: wide, top: high - ground, under: ground, x, z, over, off: Math.hypot(mass[0] - x, mass[1] - z) / wide });
  }
  const good = found.filter((p) => p.off < 0.35 && p.over / p.foot < 1.75).sort((p, q) => p.over / p.foot + p.off + 0.4 * (p.top / p.foot) - (q.over / q.foot + q.off + 0.4 * (q.top / q.foot)));
  // (No two alike: the ways up are to differ by some 50 degrees.)
  const up = (p) => [Math.sin(p.lean) * Math.cos(p.to), Math.cos(p.lean), Math.sin(p.lean) * Math.sin(p.to)], kept = [];
  for (const p of good) if (kept.length < 5 && kept.every((o) => up(o).reduce((s, v, i) => s + v * up(p)[i], 0) < 0.64)) kept.push(p);
  console.log(`${name}: ${good.length} of ${found.length} ways stand${sawn ? `, cut flat underneath (${Math.round((100 * cut) / skin)}% of it)` : ""}`);
  for (const p of kept) console.log(`  { lean: ${p.lean.toFixed(2)}, to: ${p.to.toFixed(2)}, rise: ${p.under.toFixed(2)}, foot: ${p.foot.toFixed(2)}, x: ${p.x.toFixed(2)}, z: ${p.z.toFixed(2)} },  // top ${p.top.toFixed(2)}, over ${(p.over / p.foot).toFixed(2)}, off ${p.off.toFixed(2)}`);
}
