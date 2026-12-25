// A long-needled pine's brushes on Cambium's twigs, and the bare wires a perfected pine drops.
import assert from "node:assert/strict";
import { test } from "node:test";
import { drawStars, starSet } from "../src/cambium/needleStars.ts";
import { buildTwigPrototypes } from "../src/cambium/twigs.ts";
import { growCambiumTree } from "../src/cambium.ts";
import { leafSet, SCAN_LOOKS } from "../src/scans.ts";
import { ALL_SPECIES } from "../src/species.ts";

const look = SCAN_LOOKS["Torrey pine"];
const set = starSet(leafSet(look.leaves)!, look.needleCm!);

test("a brush's needles stand all round it, with sky between their ends", () => {
  const S = 256, albedo = new Uint8Array(S * S * 4), normal = new Uint8Array(S * S * 4);
  drawStars(set, S, albedo, normal);
  for (const s of set.sprites.slice(2)) {
    const at = (a: number, r: number) => albedo[(Math.round(s.y + s.base[1] + Math.sin(a) * r) * S + Math.round(s.x + s.base[0] + Math.cos(a) * r)) * 4 + 3] > 51;
    let inner = 0, outer = 0, gaps = 0;
    for (let k = 0; k < 360; k++) {
      const a = (k * Math.PI) / 180;
      if (at(a, 8)) inner++;
      if (at(a, 42)) outer++;
      if (at(a, 42) && !at(a + Math.PI / 180, 42)) gaps++;
    }
    assert.ok(inner > 330, `its heart is closed (${inner})`);
    assert.ok(outer > 90 && outer < 290, `its ends are neither a disc nor a few hairs (${outer})`);
    assert.ok(gaps >= 12, `${gaps} spokes`);
  }
});

test("a Torrey pine's twig carries its needles at their own length", () => {
  for (const p of buildTwigPrototypes("pine-tuft", 3, { leafSet: set, leafScaleCm: look.leafCm, seed: 5 })) {
    assert.ok(p.vertexCount > 0 && p.position.every(Number.isFinite) && p.normal.every(Number.isFinite));
    let longest = 0;
    for (let i = 0; i + 3 < p.vertexCount; i++) if (p.aLeafMeta[i * 4] > 0.5) longest = Math.max(longest, Math.hypot(...[0, 1, 2].map((c) => p.position[(i + 3) * 3 + c] - p.position[i * 3 + c])));
    assert.ok(longest > 0.5, `a brush ${longest.toFixed(2)} m across`);
  }
});

test("a perfected Torrey pine has no thin bare branch with a few sprays at its end", () => {
  const sp = ALL_SPECIES.find((s) => s.name === "Torrey pine")!;
  const tree = growCambiumTree(sp, { height: 12, crownRadius: 8, crownBase: 2.5, trunkRadius: 0.38 }, 5, undefined, { ideal: 1 });
  const sk = tree.skeleton, t = tree.cambium!.twigs, bears = new Int32Array(sk.count), bare = new Float32Array(sk.count);
  for (const j of t.nodeIndex) bears[j]++;
  for (let i = sk.count - 1; i >= 0; i--) if (sk.parent[i] >= 0) bears[sk.parent[i]] += bears[i];
  for (let i = 0; i < sk.count; i++) {
    const p = sk.parent[i];
    if (p < 0 || !sk.order[i] || sk.radius[i] > 0.012) continue;
    let clothed = false;
    for (let q = 0; q < t.count && !clothed; q++) clothed = Math.hypot(t.x[q] + 0.4 * t.scale[q] * t.dx[q] - sk.x[i], t.y[q] + 0.4 * t.scale[q] * t.dy[q] - sk.y[i], t.z[q] + 0.4 * t.scale[q] * t.dz[q] - sk.z[i]) < 0.5;
    if (!clothed) bare[i] = bare[p] + Math.hypot(sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p]);
    assert.ok(bare[i] < 1.2 || bears[i] >= 20, `${bare[i].toFixed(1)} m of bare wire to ${bears[i]} sprays at ${sk.x[i].toFixed(1)}, ${sk.y[i].toFixed(1)}, ${sk.z[i].toFixed(1)}`);
  }
});
