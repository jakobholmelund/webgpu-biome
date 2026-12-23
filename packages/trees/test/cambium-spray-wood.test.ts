// The wood inside a leafy spray: twigs that leave one by one, bend, taper, join, and reach the leaves.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_SPECIES, buildTwigPrototypesLod, leafSet, speciesToCambiumDna } from "../src/index.ts";
import { scanLookOf } from "../src/scans.ts";

type V3 = [number, number, number];
const sprays = (name: string) => {
  const sp = ALL_SPECIES.find((s) => s.name === name)!, dna = speciesToCambiumDna(sp), look = scanLookOf(sp);
  const options = {
    leafScaleCm: look.leafCm || dna.leafScaleCm, tipRadiusM: dna.tipRadiusMm * 0.001, leafDroop: dna.leafDroop,
    seed: 713 + ALL_SPECIES.indexOf(sp) * 31, leafSet: leafSet(look.leaves), lobeDensity: dna.foliageLobeDensity ?? 0,
    pairedTwigs: dna.phyllotaxis === "opposite",
  };
  const near = buildTwigPrototypesLod(dna.twigForm, 0, 3, options);
  return { leafCm: options.leafScaleCm, near, mid: buildTwigPrototypesLod(dna.twigForm, 1, 3, options, near), far: buildTwigPrototypesLod(dna.twigForm, 2, 3, options, near) };
};
const far = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** How far `p` is from the line through `a` and `b`. */
const off = (p: V3, a: V3, b: V3) => {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const t = (v[0] * d[0] + v[1] * d[1] + v[2] * d[2]) / (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
  return Math.hypot(v[0] - t * d[0], v[1] - t * d[1], v[2] - t * d[2]);
};

const BROAD = ["Oak", "Beech", "Plane", "Hornbeam", "Small-leaved lime", "Rowan"];

test("a broadleaf spray's side twigs leave its shoot one by one, bend, and are no two alike", () => {
  for (const name of BROAD) {
    for (const [v, proto] of sprays(name).near.entries()) {
      const [axis, ...twigs] = proto.stems!;
      assert.equal(twigs.length, 6, `${name} ${v}`);
      // Each twig starts at a node of the axis, and no two at the same one.
      const nodes = twigs.map((t) => axis.pts.findIndex((p) => far(p, t.pts[0]) < 1e-6));
      assert.ok(nodes.every((n) => n > 0), `${name} ${v}: a twig starts off the shoot`);
      assert.equal(new Set(nodes).size, twigs.length, `${name} ${v}: twigs share a node`);
      // The nodes are unevenly spaced, and the twigs leave to alternate sides.
      const along = [...nodes].sort((a, b) => a - b).map((n) => axis.pts[n][2]);
      const gaps = along.slice(1).map((z, i) => z - along[i]);
      assert.ok(Math.max(...gaps) > 1.25 * Math.min(...gaps), `${name} ${v}: nodes evenly spaced (${gaps.map((g) => g.toFixed(3))})`);
      const sides = [...twigs].sort((a, b) => a.pts[0][2] - b.pts[0][2]).map((t) => Math.sign(t.pts[t.pts.length - 1][0] - t.pts[0][0]));
      assert.ok(sides.every((s, i) => i === 0 || s !== sides[i - 1]), `${name} ${v}: twigs not alternate (${sides})`);
      // No twig is a ruler: its middle stands off the line from foot to tip. And the shoot itself gives at each node.
      for (const t of twigs) {
        const bow = Math.max(...t.pts.slice(1, -1).map((p) => off(p, t.pts[0], t.pts[t.pts.length - 1]))) / far(t.pts[0], t.pts[t.pts.length - 1]);
        assert.ok(bow > 0.03 && bow < 0.25, `${name} ${v}: a twig bows ${bow.toFixed(3)} of its length`);
      }
      const sway = Math.max(...axis.pts.slice(1, -1).map((p) => off(p, axis.pts[0], axis.pts[axis.pts.length - 1])));
      assert.ok(sway > 0.004 && sway < 0.06, `${name} ${v}: the shoot strays ${sway.toFixed(4)} m from straight`);
      // Their lengths and their angles to the shoot differ.
      const lengths = twigs.map((t) => far(t.pts[0], t.pts[t.pts.length - 1]));
      assert.ok(Math.max(...lengths) > 1.2 * Math.min(...lengths), `${name} ${v}: twigs of one length`);
    }
  }
});

test("where the leaves are opposite, the twigs leave in pairs", () => {
  for (const name of ["Sugar maple", "Ash", "Norway maple"]) {
    for (const [v, proto] of sprays(name).near.entries()) {
      const [axis, ...twigs] = proto.stems!;
      const nodes = twigs.map((t) => axis.pts.findIndex((p) => far(p, t.pts[0]) < 1e-6));
      assert.equal(new Set(nodes).size, 3, `${name} ${v}: ${nodes}`);
      for (const n of new Set(nodes)) {
        const pair = twigs.filter((_, i) => nodes[i] === n).map((t) => Math.sign(t.pts[t.pts.length - 1][0] - t.pts[0][0]));
        assert.deepEqual(pair.sort(), [-1, 1], `${name} ${v}`);
      }
    }
  }
});

test("spray wood tapers, joins the shoot it leaves, and reaches the leaves", () => {
  for (const name of [...BROAD, "Sugar maple", "Silver birch", "Weeping willow", "White willow", "Eucalyptus"]) {
    const { near, leafCm } = sprays(name);
    for (const [v, proto] of near.entries()) {
      const stems = proto.stems!;
      for (const [k, s] of stems.entries()) {
        assert.ok(s.radii.every((r, i) => i === 0 || r <= s.radii[i - 1] + 1e-9), `${name} ${v}: wood thickens outward`);
        assert.ok(s.radii[s.radii.length - 1] < 0.45 * s.radii[0], `${name} ${v}: a twig does not taper`);
        // Every shoot but the first starts on another, and is no thicker there than what it leaves.
        if (k === 0) continue;
        const joins = stems.some((o, j) => j !== k && o.pts.some((p, i) => i < o.pts.length - 1 && off(s.pts[0], p, o.pts[i + 1]) < 0.004 && far(s.pts[0], p) <= far(p, o.pts[i + 1]) + 0.004 && s.radii[0] <= o.radii[i] + 1e-9));
        assert.ok(joins, `${name} ${v}: twig ${k} hangs in the air`);
      }
      const p = proto.position;
      let woodReach = 0, leafReach = 0;
      for (const s of stems) for (const q of s.pts) woodReach = Math.max(woodReach, Math.hypot(q[0], q[1], q[2]));
      for (let k = 0; k < proto.vertexCount; k++) if (proto.aLeafMeta[k * 4] > 0.5) leafReach = Math.max(leafReach, Math.hypot(p[k * 3], p[k * 3 + 1], p[k * 3 + 2]));
      // (Wood ran to 0.57–0.72 of the leaves' reach before 2026-12-23, and to 0.51–0.57 where leaves are over 14 cm. What
      // is left is the last leaf itself.)
      assert.ok(woodReach > (leafCm > 14 ? 0.64 : 0.74) * leafReach, `${name} ${v}: wood to ${woodReach.toFixed(2)} m of ${leafReach.toFixed(2)} m of leaf`);
    }
  }
});

test("a reduced spray draws its wood as ribbons along the same twigs, and the far one none", () => {
  for (const name of [...BROAD, "Silver birch", "Weeping willow", "Western red cedar"]) {
    const { near, mid, far: distant } = sprays(name);
    for (const [v, proto] of mid.entries()) {
      const woodVerts = [...Array(proto.vertexCount).keys()].filter((k) => proto.aLeafMeta[k * 4] < 0.5);
      assert.ok(woodVerts.length >= 2 * near[v].stems!.length, `${name} ${v}`);
      // A ribbon's radius is told as a negative number (the engine turns it to the eye), and both of its edges are kept.
      assert.ok(woodVerts.every((k) => proto.aLeafMeta[k * 4 + 1] < 0), `${name} ${v}: wood that is not a ribbon`);
      assert.equal(woodVerts.filter((k) => proto.uv[k * 2] === 0).length, woodVerts.length / 2, `${name} ${v}`);
      // Each ribbon ends where its twig ends.
      const p = proto.position;
      for (const s of near[v].stems!) {
        const end = s.pts[s.pts.length - 1];
        assert.ok(woodVerts.some((k) => Math.hypot(p[k * 3] - end[0], p[k * 3 + 1] - end[1], p[k * 3 + 2] - end[2]) < 0.01), `${name} ${v}: a ribbon stops short`);
      }
      assert.ok(woodVerts.length < near[v].vertexCount - near[v].aLeafMeta.filter((m, i) => i % 4 === 0 && m > 0.5).length, `${name} ${v}: no lighter than the near wood`);
    }
    for (const proto of distant) assert.ok(proto.aLeafMeta.every((m, i) => i % 4 !== 0 || m > 0.5), `${name}: far wood`);
  }
});

test("each shoot of a rebuilt spray carries its number for thinning, the axis the lowest, near and reduced alike", () => {
  for (const name of [...BROAD, "Silver birch", "Weeping willow", "Eucalyptus"]) {
    const { near, mid } = sprays(name);
    for (const [v, proto] of near.entries()) {
      const stems = proto.stems!;
      assert.ok(stems.every((s) => s.keep! > 0 && s.keep! < 1), `${name} ${v}`);
      // (A hanging strand is told as one more than its number: it thins sooner.)
      assert.ok(stems.every((s) => !!s.soon === !BROAD.includes(name)), `${name} ${v}`);
      assert.ok(stems.slice(1).every((s) => s.keep! > 2 * stems[0].keep!), `${name} ${v}: the axis would go before a twig`);
      assert.equal(new Set(stems.map((s) => s.keep)).size, stems.length, `${name} ${v}: two shoots with one number`);
      // The number is what the fourth slot of the wood's vertices tells, in both.
      for (const p of [proto, mid[v]]) {
        const told = new Set<number>();
        for (let k = 0; k < p.vertexCount; k++) if (p.aLeafMeta[k * 4] < 0.5) told.add(Math.round(-p.aLeafMeta[k * 4 + 3] * 1e5));
        assert.deepEqual([...told].sort((a, b) => a - b), stems.map((s) => Math.round(Math.fround(s.keep! + (s.soon ? 1 : 0)) * 1e5)).sort((a, b) => a - b), `${name} ${v}`);
      }
    }
  }
  // Wood that was not rebuilt keeps a fourth slot of 0 or more, and so is never thinned.
  for (const name of ["Spruce", "Scots pine", "Hawthorn", "Western red cedar"]) {
    const { near, mid } = sprays(name);
    for (const p of [...near, ...mid]) for (let k = 0; k < p.vertexCount; k++) assert.ok(p.aLeafMeta[k * 4 + 3] >= 0, name);
  }
});
