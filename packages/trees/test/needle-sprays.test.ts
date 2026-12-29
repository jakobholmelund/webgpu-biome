// A needled conifer's shoots on Cambium's twigs, drawn needle by needle for every mip (cambium/needleSprays.ts). Its
// photographs, laid 35 cm long and averaged down, were smooth green lobes 6 to 12 cm wide from 3 to 12 m: an oak's leaf.
//
//   node --test test/needle-sprays.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { TWIG_CUT, drawNeedleSprays, needleSpraySteps, halfWidth, twigSize } from "../src/cambium/needleSprays.ts";
import { combSpan } from "../src/cambium/twigs.ts";
import { speciesToCambiumDna } from "../src/cambium/index.ts";
import { type LeafSet, type NeedleSpray, SCAN_LOOKS, leafSet, scanLookOf } from "../src/scans.ts";
import { createTrees } from "../src/index.ts";
import { ALL_SPECIES } from "../src/species.ts";

const S = 256;
/** A needled shoot's width in cm, from its needles' length and lean (conifers.org's lengths). */
const WIDTHS: Record<string, [number, number]> = {
  Spruce: [2, 3.5], "White spruce": [2, 3.5], "Sitka spruce": [2.6, 4.5], "Douglas fir": [3.2, 5.5],
  "Western hemlock": [1.8, 3], "Subalpine fir": [3, 4.5], "European larch": [3.5, 6],
};

/** How much of its rectangles each sheet's own photographs shut, full size (measured on the pictures, resampled to 256). */
const COVER: Record<string, number> = {
  Spruce: 0.33, "White spruce": 0.6, "Sitka spruce": 0.4, "Douglas fir": 0.6, "Western hemlock": 0.44, "Subalpine fir": 0.38, "European larch": 0.49,
};

/** A stand-in for a sheet's photographs (none is decoded here): a leading shoot and two beside it, combs of needles, as wide as shuts what the pictures do, and a larch's in tufts. */
function photograph(set: LeafSet, cover: number): { albedo: Uint8Array; normal: Uint8Array } {
  let least = 0, most = 0.5;
  const share = (px: Uint8Array) => set.sprites.reduce((sum, _, q) => sum + shown(set, q, px, 1).share, 0) / set.sprites.length;
  for (let i = 0; i < 8; i++) {
    const wide = (least + most) / 2;
    if (share(combs(set, wide).albedo) < cover) least = wide;
    else most = wide;
  }
  return combs(set, most);
}
function combs(set: LeafSet, across: number): { albedo: Uint8Array; normal: Uint8Array } {
  const albedo = new Uint8Array(S * S * 4), normal = new Uint8Array(S * S * 4).fill(255);
  const kx = set.size[0] / S, ky = set.size[1] / S;
  for (const s of set.sprites) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const px = (x + 0.5) * kx - s.x - s.base[0], py = s.y + s.base[1] - (y + 0.5) * ky, len = s.base[1] - s.tip[1];
    if (Math.abs(px) > s.w / 2 || py < 0 || py > len) continue;
    const wide = across * s.w * (set.id === "larchShoot" && py % 50 > 34 ? 0.35 : 1);
    const side = Math.abs(Math.abs(px) - 0.75 * (py - 0.3 * len)) < wide && py > 0.3 * len && py < 0.62 * len;
    // (Closed round its twig, a comb at its rim.)
    const comb = Math.abs(px) < 0.8 * wide || (py + 0.8 * Math.abs(px)) % 14 < 7;
    const i = (y * S + x) * 4;
    albedo.set([70, 110, 45, (Math.abs(px) < wide || side) && comb ? 255 : 0], i);
  }
  return { albedo, normal };
}

const averaged = (level0: Uint8Array): Uint8Array[] => {
  const out = [level0];
  for (let n = S; n > 1; n >>= 1) {
    const from = out[out.length - 1], m = n >> 1, to = new Uint8Array(m * m * 4);
    for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) for (let k = 0; k < 4; k++) {
      const o = (2 * y * n + 2 * x) * 4 + k;
      to[(y * m + x) * 4 + k] = Math.round((from[o] + from[o + 4] + from[o + n * 4] + from[o + n * 4 + 4]) / 4);
    }
    out.push(to);
  }
  return out;
};

/** A sprite at a mip as a card shows it, cut out: 4 places to a texel each way, in cm on a twig of size `twig`, laid as narrow as its species' are (`NeedleSpray.narrow`). */
function shown(set: LeafSet, q: number, mip: Uint8Array, twig: number, narrow = 1) {
  const s = set.sprites[q], n = Math.round(Math.sqrt(mip.length / 4));
  const cm = (100 * combSpan(set, s) * twig) / Math.hypot(s.tip[0] - s.base[0], s.tip[1] - s.base[1]);
  const step = 0.12, w = Math.floor((s.w * cm * narrow) / step), h = Math.floor((s.h * cm) / step), shut = new Uint8Array(w * h);
  const a = (x: number, y: number) => mip[(Math.min(n - 1, Math.max(0, y)) * n + Math.min(n - 1, Math.max(0, x))) * 4 + 3] / 255;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const u = ((s.x + ((i + 0.5) * step) / cm / narrow) / set.size[0]) * n - 0.5, v = ((s.y + ((j + 0.5) * step) / cm) / set.size[1]) * n - 0.5;
    const x = Math.floor(u), y = Math.floor(v), fx = u - x, fy = v - y;
    if ((a(x, y) * (1 - fx) + a(x + 1, y) * fx) * (1 - fy) + (a(x, y + 1) * (1 - fx) + a(x + 1, y + 1) * fx) * fy >= TWIG_CUT) shut[j * w + i] = 1;
  }
  return { w, h, step, shut, share: shut.reduce((sum, b) => sum + b, 0) / shut.length };
}

/** The widest disc that fits in what is shut (cm across): a lobe's breadth, a shoot's own where its needles close. */
function broadest({ w, h, step, shut }: ReturnType<typeof shown>): number {
  const d = new Float32Array(w * h);
  const get = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * w + x] = shut[y * w + x] ? Math.min(get(x - 1, y) + 1, get(x, y - 1) + 1, get(x - 1, y - 1) + 1.414, get(x + 1, y - 1) + 1.414) : 0;
  let most = 0;
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    d[y * w + x] = Math.min(d[y * w + x], get(x + 1, y) + 1, get(x, y + 1) + 1, get(x + 1, y + 1) + 1.414, get(x - 1, y + 1) + 1.414);
    most = Math.max(most, d[y * w + x]);
  }
  return 2 * most * step;
}

/** Its outline's length over the square root of its area: 4 for a square, more the more it is broken. */
function edgeOf({ w, h, shut }: ReturnType<typeof shown>): number {
  let edge = 0, area = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!shut[y * w + x]) continue;
    area++;
    for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (x + i < 0 || y + j < 0 || x + i >= w || y + j >= h || !shut[(y + j) * w + x + i]) edge++;
  }
  return edge / Math.sqrt(area);
}

/** Which mip shows a crown's twigs from this far, on a picture of 900 lines and 48 degrees. */
function mipAt(set: LeafSet, spray: NeedleSpray, metres: number): number {
  const s = set.sprites[0], cm = (100 * combSpan(set, s) * twigSize(spray)) / Math.hypot(s.tip[0] - s.base[0], s.tip[1] - s.base[1]);
  return Math.round(Math.log2(((metres * 100) / 1011) / ((Math.min(...set.size) * cm) / S)));
}

/** How much wider two shoots are where they part than one is. */
const FORK = 1.45;

const drawn = new Map(Object.keys(WIDTHS).map((name) => {
  const look = SCAN_LOOKS[name], set = leafSet(look.leaves)!, photo = photograph(set, COVER[name]);
  return [name, { set, spray: look.needleSpray!, photo, was: averaged(photo.albedo), now: drawNeedleSprays(set, look.needleSpray!, (s) => 100 * combSpan(set, s), S, photo.albedo, photo.normal) }] as const;
}));

test("every needled conifer whose twigs carry pictures of its shoots has them drawn, at its own shoots' width", () => {
  for (const sp of ALL_SPECIES) {
    const look = SCAN_LOOKS[sp.name];
    if (look?.spray !== "sprays" || speciesToCambiumDna(sp).twigForm !== "conifer-comb") {
      assert.equal(look?.needleSpray, undefined, `${sp.name} is no such conifer`);
      continue;
    }
    assert.ok(look.needleSpray, `${sp.name} has no needles drawn`);
    // (From the smallest twigs, half a prototype's size, to the largest.)
    const [least, most] = WIDTHS[sp.name], wide = 2 * halfWidth(look.needleSpray);
    assert.ok(wide > 0.8 * least && wide < most, `${sp.name}: its shoots are ${wide.toFixed(1)} cm wide`);
  }
});

test("pictures a host gives a conifer are left as they are", () => {
  const spruce = ALL_SPECIES.find((s) => s.name === "Spruce")!;
  assert.ok(scanLookOf(spruce, { Spruce: { leafCm: 20 } }).needleSpray);
  assert.equal(scanLookOf(spruce, { Spruce: { leaves: "mine" } }).needleSpray, undefined);
  assert.equal(scanLookOf(spruce, { Spruce: { needleSpray: undefined } }).needleSpray, undefined);
});

test("from 3 to 9 m a needled shoot is a slim brush with a broken edge, not a leaf's smooth lobe", () => {
  // (12 m too, where a crown's twigs show the last mip drawn: a shoot is a texel or two wide there and they run together
  // into lumps. No more is asked of that one than that it is more broken than the photographs' own: it is no cure.)
  for (const [name, { set, spray, was, now }] of drawn) for (const metres of [3, 6, 9, 12]) {
    const mip = mipAt(set, spray, metres), least = mip < 3 ? 10 : 7.6, twig = twigSize(spray);
    for (const q of set.sprites.keys()) {
      const a = shown(set, q, was[mip], twig), b = shown(set, q, now.albedo[mip], twig, spray.narrow);
      const told = `${name}, ${metres} m (mip ${mip}): ${broadest(b).toFixed(1)} cm across, outline ${edgeOf(b).toFixed(1)}; averaged ${broadest(a).toFixed(1)} cm, ${edgeOf(a).toFixed(1)}`;
      if (process.env.TELL) console.log(told);
      assert.ok(edgeOf(b) > 1.03 * edgeOf(a), told);
      if (mip > 3) {
        // (White spruce's twigs are so small that it is there from 9 m.)
        assert.ok(metres === 12 || name === "White spruce", told);
        continue;
      }
      // (Nothing in it broader than a fork, where a side shoot leaves its leader.)
      assert.ok(broadest(b) <= FORK * WIDTHS[name][1], told);
      assert.ok(edgeOf(b) >= least, told);
      // (What the measure is for: the photographs' own mips do not pass it. A larch's are tufts as wide as ours.)
      if (metres >= 6 && name !== "European larch") assert.ok(edgeOf(a) < 0.8 * edgeOf(b) && broadest(a) > FORK * WIDTHS[name][1], told);
    }
  }
});

test("a crown keeps its fullness from mip to mip, and far away has what its photographs cover", () => {
  for (const [name, { set, spray, was, now }] of drawn) for (const q of set.sprites.keys()) {
    const share = [0, 1, 2, 3, 4, 5].map((mip) => shown(set, q, now.albedo[mip], twigSize(spray), spray.narrow).share), photo = [0, 1, 2, 3, 4, 5].map((mip) => shown(set, q, was[mip], twigSize(spray)).share);
    const told = `${name}: ${share.map((v) => v.toFixed(2)).join(" ")}, averaged ${photo.map((v) => v.toFixed(2)).join(" ")}`;
    if (process.env.TELL) console.log(told);
    // (A mip to a doubling of the distance: a quarter more of a card, spread over 25 m of walking, is no flicker.)
    for (let i = 1; i < share.length; i++) assert.ok(Math.abs(share[i] - share[i - 1]) < 0.25, told);
    assert.ok(Math.abs(share[5] - photo[5]) < 0.06, told);
  }
});

test("its needles are as light as the photographs', at every mip, and none lies outside its rectangle", () => {
  const light = (px: Uint8Array) => {
    let sum = 0, n = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i + 3] >= 255 * TWIG_CUT) {
      n++;
      [0.2126, 0.7152, 0.0722].forEach((w, k) => (sum += w * Math.pow(px[i + k] / 255, 2.2)));
    }
    return sum / n;
  };
  for (const [name, { set, photo, now }] of drawn) {
    for (const mip of [0, 1, 2, 3, 4]) {
      const by = light(now.albedo[mip]) / light(photo.albedo);
      assert.ok(by > 0.93 && by < 1.07, `${name}, mip ${mip}: ${by.toFixed(2)} times as light`);
    }
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      if (now.albedo[0][(y * S + x) * 4 + 3] === 0) continue;
      const u = ((x + 0.5) * set.size[0]) / S, v = ((y + 0.5) * set.size[1]) / S, d = set.size[0] / S;
      assert.ok(set.sprites.some((s) => u > s.x - d && u < s.x + s.w + d && v > s.y - d && v < s.y + s.h + d), `${name}: a needle at ${x}, ${y}`);
    }
  }
});

test("Norway spruce's needles are its species' cool green at every mip, not the yellow of its photographs, on brown twigs", () => {
  // (The colours measured on its photographs: needles with a third of the green's blue, and an orange twig.)
  const { set, spray, photo } = drawn.get("Spruce")!, albedo = photo.albedo.slice();
  for (const s of set.sprites) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const across = ((x + 0.5) * set.size[0]) / S - s.x, down = ((y + 0.5) * set.size[1]) / S - s.y;
    if (across < 0 || across > s.w || down < 0 || down > s.h) continue;
    albedo.set(Math.abs(across - s.base[0]) < 0.07 * s.w ? [156, 108, 41] : [91, 116, 43], (y * S + x) * 4);
  }
  const mips = drawNeedleSprays(set, spray, (s) => 100 * combSpan(set, s), S, albedo, photo.normal).albedo.slice(0, 7);
  const own = new THREE.Color(ALL_SPECIES.find((s) => s.name === "Spruce")!.leafColor).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
  mips.forEach((px, mip) => {
    const sum = [0, 0, 0];
    for (let i = 0; i < px.length; i += 4) if (px[i + 3] >= 255 * TWIG_CUT) sum.forEach((_, k) => (sum[k] += px[i + k]));
    const blue = sum[2] / sum[1], told = `mip ${mip}: ${blue.toFixed(2)} as blue as green, its species ${(own.b / own.g).toFixed(2)}; ${(sum[0] / sum[1]).toFixed(2)} as red`;
    if (process.env.TELL) console.log(told);
    // (0.15: its brown twigs are in this, and a fifth of the photographs' own colour. As photographed it was 0.3 off.)
    assert.ok(Math.abs(blue - own.b / own.g) < 0.15 && sum[0] < sum[1], told);
  });
});

test("a sheet is drawn the same every time, down to one texel", () => {
  const { set, spray, photo, now } = drawn.get("Spruce")!;
  const again = drawNeedleSprays(set, spray, (s) => 100 * combSpan(set, s), S, photo.albedo, photo.normal);
  assert.deepEqual(again, now);
  assert.deepEqual(now.albedo.map((m) => m.length), [256, 128, 64, 32, 16, 8, 4, 2, 1].map((n) => n * n * 4));
});

test("a sheet can be drawn a sprite at a time, for a page to take its turn between", () => {
  const { set, spray, photo, now } = drawn.get("Spruce")!;
  const steps = needleSpraySteps(set, spray, (s) => 100 * combSpan(set, s), S, photo.albedo, photo.normal);
  let turns = 0, r = steps.next();
  for (; !r.done; r = steps.next()) turns++;
  assert.ok(turns >= 3 * set.sprites.length, `${turns} turns`);
  assert.deepEqual(r.value, now);
});

test("a needle's surface turns the way the needle points, up the sheet and to its own side, as a pine's stars do", () => {
  for (const [name, { set, now }] of drawn) for (const mip of [0, 1, 2]) {
    const px = now.normal[mip], n = S >> mip, sums = [0, 0, 0, 0, 0];
    for (const s of set.sprites) for (let y = Math.ceil((s.y * n) / set.size[1]); y < ((s.y + s.h) * n) / set.size[1] - 1; y++) for (let x = Math.ceil((s.x * n) / set.size[0]); x < ((s.x + s.w) * n) / set.size[0] - 1; x++) {
      const i = (y * n + x) * 4, out = (((x + 0.5) * set.size[0]) / n - s.x - s.base[0]) / s.w;
      if (now.albedo[mip][i + 3] < 255 * TWIG_CUT) continue;
      sums[0] += px[i + 1] - 128;
      sums[1]++;
      // (The rim's, to one side of the leading shoot and to the other.)
      if (Math.abs(out) < 0.2) continue;
      sums[2] += (px[i] - 128) * Math.sign(out);
      sums[3]++;
    }
    const told = `${name}, mip ${mip}: ${(sums[0] / sums[1]).toFixed(0)} up the sheet, ${(sums[2] / sums[3]).toFixed(0)} outwards at its rims`;
    if (process.env.TELL) console.log(told);
    // (A larch's rosettes point every way.)
    assert.ok(sums[0] / sums[1] > (name === "European larch" ? 5 : 25) && sums[2] / sums[3] > 15, told);
  }
});

test("a spruce's twigs get the drawn sheet and every mip of it, not the photograph's averages", async () => {
  // (Its pictures stand in as one green, shut everywhere, and the graphics card as a list of what is laid on it.)
  const g = globalThis as Record<string, unknown>, saved = ["fetch", "createImageBitmap", "OffscreenCanvas", "document"].map((k) => [k, g[k]] as const);
  Object.defineProperty(globalThis, "navigator", { value: { gpu: {} }, configurable: true });
  g.document = { createElementNS: () => ({ style: {}, getContext: () => ({}) }) };
  g.fetch = async (url: string | URL) => new Response(String(url));
  g.createImageBitmap = async (blob: Blob, o?: { resizeWidth?: number; resizeHeight?: number }) => {
    const size = leafSet(/leaves\/([^/]+)\.(albedo|normal)\.avif$/.exec(await blob.text())?.[1] ?? "")?.size ?? [1024, 1024];
    return { width: o?.resizeWidth ?? size[0], height: o?.resizeHeight ?? size[1], close() {} };
  };
  g.OffscreenCanvas = class {
    getContext() {
      return { drawImage() {}, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).map((_, i) => [90, 140, 70, 255][i % 4]), width: w, height: h }) };
    }
  };
  const renderer = new THREE.WebGPURenderer({ reversedDepthBuffer: true });
  const laid: { data: Uint8Array; level: number; into: THREE.Texture }[] = [];
  Object.assign(renderer, {
    _initialized: true, hasFeature: () => false, compute: () => {}, render: () => {}, clear: () => {},
    getDrawingBufferSize: (v: THREE.Vector2) => v.set(1280, 720),
    copyTextureToTexture: (from: THREE.DataTexture, into: THREE.Texture, _region: unknown, _at: unknown, _level: number, level: number) => laid.push({ data: from.image.data as Uint8Array, level, into }),
  });
  try {
    const spruce = ALL_SPECIES.find((s) => s.name === "Spruce")!, set = leafSet(SCAN_LOOKS.Spruce.leaves)!;
    const trees = createTrees({ species: [spruce], trees: [{ x: 0, y: 0, z: 0, species: 0 }], look: "real", growthModel: "cambium", scans: { barkSize: 32, leafCell: 64 } });
    assert.equal(await trees.ready, true, "the spruce took the stand-in pictures");
    const cam = new THREE.PerspectiveCamera(48, 1.5, 0.1, 2000);
    cam.position.set(0, 2, 10);
    trees.update(renderer, cam, 0);
    const green = new Uint8Array(S * S * 4).map((_, i) => [90, 140, 70, 255][i % 4]);
    const want = drawNeedleSprays(set, SCAN_LOOKS.Spruce.needleSpray!, (s) => 100 * combSpan(set, s), S, green, green);
    for (const [k, px] of [want.albedo, want.normal].entries()) {
      const mips = laid.filter(({ into }) => into === laid[k * (px.length - 1)]?.into);
      assert.deepEqual(mips.map(({ level }) => level), px.slice(1).map((_, i) => i + 1), `sheet ${k} has every mip after its first laid on it`);
      if (k === 0) for (const { data, level } of mips) for (let i = 3; i < data.length; i += 4) assert.equal(data[i], px[level][i], `mip ${level} is the drawn one`);
    }
    // (And the first is the drawn one too: sky between its shoots, where the stand-in has none.)
    const first = (laid[0].into.image as { data: Uint8Array }).data;
    for (let i = 3; i < S * S * 4; i += 4) assert.equal(first[i], want.albedo[0][i], "the sheet itself is the drawn one");
    trees.dispose();
  } finally {
    for (const [k, v] of saved) g[k] = v;
  }
});
