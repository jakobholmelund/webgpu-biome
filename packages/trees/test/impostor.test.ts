import assert from "node:assert/strict";
import { test } from "node:test";
import {
  IMPOSTOR_COLLAR,
  bakeImpostorCpu,
  dirToHemiOct,
  hemiOctBlend,
  hemiOctToDir,
  impostorBounds,
  impostorLayout,
  octDecodeNormal,
  octEncodeNormal,
  sampleImpostorCpu,
} from "../src/impostor.ts";
import { growTree } from "../src/grow.ts";
import { growCambiumTree } from "../src/cambium.ts";
import { bakeLight, leafAreaIndex } from "../src/light.ts";
import { ALL_SPECIES, STARTER_SPECIES } from "../src/species.ts";
import { linearRgb } from "../src/variants.ts";

test("extended hemi-octahedral direction encoding is a bijective round-trip down to -IMPOSTOR_COLLAR", () => {
  for (let i = 0; i < 500; i++) {
    const t = (i + 0.5) / 500;
    const phi = i * 2.399963229728653; // golden angle
    const dy = -IMPOSTOR_COLLAR + (1 + IMPOSTOR_COLLAR) * t;
    const r = Math.sqrt(Math.max(0, 1 - dy * dy));
    const dx = r * Math.cos(phi);
    const dz = r * Math.sin(phi);
    const [u, v] = dirToHemiOct(dx, dy, dz);
    assert.ok(u >= 0 && u <= 1 && v >= 0 && v <= 1, `uv in bounds: ${u}, ${v}`);
    const [rx, ry, rz] = hemiOctToDir(u, v);
    const err = Math.hypot(rx - dx, ry - dy, rz - dz);
    assert.ok(err < 1e-6, `round-trip error ${err} at (${dx}, ${dy}, ${dz})`);
  }
});

test("hemiOctBlend weights sum to 1, stay non-negative, and are continuous across cell diagonals", () => {
  for (let j = 0; j < 20; j++) {
    for (let i = 0; i < 20; i++) {
      const u = i / 19;
      const v = j / 19;
      const b = hemiOctBlend(u, v, 8);
      const sum = b.w0 + b.w1 + b.w2;
      assert.ok(Math.abs(sum - 1) < 1e-9, `weights sum ${sum}`);
      assert.ok(b.w0 >= -1e-9 && b.w1 >= -1e-9 && b.w2 >= -1e-9, "non-negative weights");
      for (const idx of [b.i0, b.j0, b.i1, b.j1, b.i2, b.j2]) {
        assert.ok(idx >= 0 && idx < 8, `grid index ${idx} in 0..7`);
      }
    }
  }
  // Just below vs just above diagonal inside cell (2, 3).
  const u0 = (2.5 + 0.4) / 8;
  const vLo = (3.5 + 0.3999) / 8;
  const vHi = (3.5 + 0.4001) / 8;
  const bLo = hemiOctBlend(u0, vLo, 8);
  const bHi = hemiOctBlend(u0, vHi, 8);
  assert.ok(Math.abs(bLo.w0 - bHi.w0) < 1e-3);
  assert.ok(Math.abs(bLo.w2 - bHi.w2) < 1e-3);
});

test("octEncodeNormal / octDecodeNormal round-trip angular error is under 0.015 rad across the sphere", () => {
  for (let i = 0; i < 400; i++) {
    const dy = -1 + (2 * (i + 0.5)) / 400;
    const phi = i * 2.399963229728653;
    const r = Math.sqrt(Math.max(0, 1 - dy * dy));
    const nx = r * Math.cos(phi);
    const nz = r * Math.sin(phi);
    const [u, v] = octEncodeNormal(nx, dy, nz);
    assert.ok(u >= 0 && u <= 1 && v >= 0 && v <= 1);
    const [rx, ry, rz] = octDecodeNormal(u, v);
    const cosAng = Math.min(1, Math.max(-1, nx * rx + dy * ry + nz * rz));
    const ang = Math.acos(cosAng);
    assert.ok(ang < 0.015, `angular error ${ang} rad`);
  }
});

test("impostorLayout keeps layer counts within WebGPU's 256-layer limit up to 1000 variants", () => {
  for (const n of [1, 8, 32, 64, 150, 500, 1000]) {
    const l = impostorLayout(n);
    assert.ok(l.layers >= 1 && l.layers <= 256, `variants=${n}: layers=${l.layers}`);
    assert.ok(l.layers * l.perLayer >= n, `variants=${n}: capacity ${l.layers * l.perLayer}`);
  }
});

test("impostorBounds strictly encloses every wood node, clump, and palm frond across starter species", () => {
  for (const sp of STARTER_SPECIES) {
    const tree = growTree(sp, { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius }, 1);
    const b = impostorBounds(tree);
    assert.ok(b.radius >= 0.25);
    const sk = tree.skeleton;
    for (let i = 0; i < sk.count; i++) {
      const d = Math.hypot(sk.x[i] - b.cx, sk.y[i] - b.cy, sk.z[i] - b.cz) + sk.radius[i];
      assert.ok(d <= b.radius + 1e-4, `${sp.name} wood node ${i}: ${d} > ${b.radius}`);
    }
    const cl = tree.clumps;
    for (let i = 0; i < cl.count; i++) {
      const d = Math.hypot(cl.x[i] - b.cx, cl.y[i] - b.cy, cl.z[i] - b.cz) + cl.radius[i] * 1.45;
      assert.ok(d <= b.radius + 1e-4, `${sp.name} clump ${i}: ${d} > ${b.radius}`);
    }
    if (tree.palm) {
      for (const f of tree.palm.fronds) {
        const pad = Math.max(0.2, f.width);
        for (const p of f.points) {
          const d = Math.hypot(p[0] - b.cx, p[1] - b.cy, p[2] - b.cz) + pad;
          assert.ok(d <= b.radius + 1e-4, `${sp.name} palm frond: ${d} > ${b.radius}`);
        }
      }
    }
  }
});

test("bakeImpostorCpu + sampleImpostorCpu produce valid silhouettes, sky AO, and halo-free unpremultiplied edges", () => {
  for (const name of ["Oak", "Stone pine"]) {
    const sp = ALL_SPECIES.find((s) => s.name === name)!;
    const tree = growTree(sp, { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius }, 2);
    const vol = bakeLight(tree, { lai: leafAreaIndex(sp.openness) });
    const sheet = bakeImpostorCpu(tree, sp, vol, 8, 24);

    let hits = 0;
    let edgeChecked = 0;
    const leafCol = linearRgb(sp.leafColor);
    const barkCol = linearRgb(sp.barkColor);
    const minChan = Math.min(...leafCol, ...barkCol) * 0.85;

    for (let j = 0; j < 15; j++) {
      for (let i = 0; i < 15; i++) {
        const lx = -0.8 + (1.6 * i) / 14;
        const ly = -0.8 + (1.6 * j) / 14;
        const s = sampleImpostorCpu(sheet, 0.8, 0.35, 0.45, lx, ly);
        if (s.alpha > 0.5) {
          hits++;
          const normLen = Math.hypot(...s.normal);
          assert.ok(Math.abs(normLen - 1) < 0.05, `${name}: normal unit length ${normLen}`);
          assert.ok(s.sky > 0 && s.sky <= 1.01, `${name}: sky AO ${s.sky}`);
        }
        if (s.alpha > 0.08 && s.alpha < 0.9) {
          edgeChecked++;
          const lum = 0.2126 * s.albedo[0] + 0.7152 * s.albedo[1] + 0.0722 * s.albedo[2];
          assert.ok(lum >= minChan * 0.5, `${name}: dark fringe on edge sample (lum=${lum}, alpha=${s.alpha})`);
        }
      }
    }
    assert.ok(hits > 10, `${name}: expected >= 10 crown hits, got ${hits}`);
    assert.ok(edgeChecked >= 1, `${name}: expected boundary samples`);
  }
});

test("impostorBounds strictly encloses every Cambium twig origin and reach", () => {
  for (const name of ["Oak", "Scots pine", "Silver birch", "Spruce"]) {
    const sp = ALL_SPECIES.find((s) => s.name === name)!;
    const tree = growCambiumTree(
      sp,
      { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius },
      42,
    );
    const tw = tree.cambium?.twigs;
    assert.ok(tw && tw.count > 0, `${name}: expected Cambium twigs`);
    const b = impostorBounds(tree);
    for (let i = 0; i < tw.count; i++) {
      const pad = Math.max(0.25, tw.scale[i] * 0.58);
      const d = Math.hypot(tw.x[i] - b.cx, tw.y[i] - b.cy, tw.z[i] - b.cz) + pad;
      assert.ok(d <= b.radius + 1e-4, `${name} twig ${i}: ${d} > ${b.radius}`);
    }
  }
});
