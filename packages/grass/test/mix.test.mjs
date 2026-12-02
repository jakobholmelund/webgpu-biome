// A mix's plain-number half (src/mixshare.ts): each grass of a mix takes its share of the stand, in
// patches of about its size, the same every time. (Its card half, `mixedMap`, works the same sums.)
//
//   pnpm test

import assert from "node:assert/strict";
import { test } from "node:test";
import { inColony, mixAt, mixChances, mostCover } from "../src/mixshare.ts";
import { hashCell } from "../src/rank.ts";

/** The share of each row over a square of places `side` metres across, `step` apart. */
function shares(mix, chances, side = 400, step = 0.37) {
  const count = new Map();
  let n = 0;
  for (let z = 0; z < side; z += step) {
    for (let x = 0; x < side; x += step) {
      const s = mixAt(mix, chances, x - 191.3, z + 57.9);
      count.set(s, (count.get(s) ?? 0) + 1);
      n++;
    }
  }
  return (row) => (count.get(row) ?? 0) / n;
}

const MIXES = {
  links: { species: 8, members: [{ species: 9, share: 0.3, patchSize: 1.5 }, { species: 10, share: 0.15, patchSize: 2 }] },
  heath: { species: 8, members: [{ species: 9, share: 0.35, patchSize: 1 }, { species: 10, share: 0.1, patchSize: 2 }] },
  meadow: { species: 8, members: [{ species: 9, share: 0.35, patchSize: 2.5 }, { species: 10, share: 0.2, patchSize: 1 }] },
};

for (const [name, mix] of Object.entries(MIXES)) {
  test(`each grass of the ${name} mix takes its share, within two points`, () => {
    const at = shares(mix, mixChances(mix));
    const lead = 1 - mix.members.reduce((a, m) => a + m.share, 0);
    assert.ok(Math.abs(at(mix.species) - lead) < 0.02, `lead ${at(mix.species).toFixed(3)} for ${lead}`);
    for (const m of mix.members) assert.ok(Math.abs(at(m.species) - m.share) < 0.02, `row ${m.species}: ${at(m.species).toFixed(3)} for ${m.share}`);
  });
}

test("a member's patches are about its patch size across", () => {
  // Along lines through the stand, the runs of the member's ground, as the eye takes them: a gap of a few
  // plants at a ragged edge (under 15 cm) is part of the patch. Their mean length is a patch's breadth cut
  // at random, which is pi/4 of a round patch's breadth, and less where patches are cut near their edge.
  for (const size of [1, 2.5]) {
    const mix = { species: 0, members: [{ species: 1, share: 0.2, patchSize: size }] };
    const chances = mixChances(mix);
    let runs = 0;
    let total = 0;
    for (let line = 0; line < 200; line++) {
      let run = 0;
      let gap = 0;
      for (let x = 0; x < 300; x += 0.02) {
        if (mixAt(mix, chances, x, line * 7.31) === 1) {
          run += gap + 0.02;
          gap = 0;
        } else if (run > 0) {
          gap += 0.02;
          if (gap > 0.15) {
            runs++;
            total += run;
            run = 0;
            gap = 0;
          }
        }
      }
    }
    const mean = total / runs;
    assert.ok(mean > size * 0.45 && mean < size * 1.1, `patches of ${size} m: runs ${mean.toFixed(2)} m long`);
  }
});

test("the same place is the same grass every time", () => {
  const mix = MIXES.links;
  const a = mixChances(mix);
  const b = mixChances(mix);
  assert.deepEqual(a, b);
  for (let k = 0; k < 500; k++) assert.equal(mixAt(mix, a, k * 1.7, k * -0.9), mixAt(mix, b, k * 1.7, k * -0.9));
});

test("a chance the host gives is the one used", () => {
  const given = { species: 0, members: [{ species: 1, share: 0.12, patchSize: 1, chance: 0.2 }, { species: 2, share: 0.3, patchSize: 1.5 }] };
  const plain = { species: 0, members: [{ species: 1, share: 0.12, patchSize: 1 }, { species: 2, share: 0.3, patchSize: 1.5 }] };
  const a = mixChances(given);
  assert.equal(a[0], 0.2);
  // (The others are worked out as they would be: by the shares left, not by the given chance's cover.)
  assert.equal(a[1], mixChances(plain)[1]);
});

test("a mix that cannot be had is refused", () => {
  assert.throws(() => mixChances({ species: 0, members: [{ species: 1, share: 0.7, patchSize: 1 }, { species: 2, share: 0.4, patchSize: 1 }] }), /whole stand/);
  assert.throws(() => mixChances({ species: 0, members: [{ species: 1, share: 0.9, patchSize: 1 }] }), /at most/);
  assert.throws(() => mixChances({ species: 0, members: [{ species: 1, share: 0.2, patchSize: 0 }] }));
  const most = mostCover(0);
  assert.ok(most > 0.5 && most < 0.75, `most cover ${most}`);
});

test("nearest-first bounded inColony twin matches mixshare inColony on 50,000 coordinates", () => {
  const f = Math.fround;
  function inColonyFast(x, z, size, kept, salt) {
    const px = f(x / size);
    const pz = f(z / size);
    const gx = Math.floor(px);
    const gz = Math.floor(pz);
    const fx = px - gx;
    const fz = pz - gz;
    const sx = fx < 0.5 ? -1 : 1;
    const sz = fz < 0.5 ? -1 : 1;
    const stepOf = (idx, s) => (idx === 0 ? 0 : idx === 1 ? s : -s);
    for (let i = 0; i < 9; i++) {
      const iz = Math.floor(i / 3);
      const ix = i - iz * 3;
      const dz = stepOf(iz, sz);
      const mz = Math.max(0, dz + 0.15 - fz, fz - (dz + 0.85));
      const dx = stepOf(ix, sx);
      const mx = Math.max(0, dx + 0.15 - fx, fx - (dx + 0.85));
      if (mx * mx + mz * mz >= 1.22) continue;
      const cx = gx + dx;
      const cz = gz + dz;
      const hx = f(f(((cx % 1024) + 1024) % 1024) + f(salt * 0.731));
      const hz = f(f(((cz % 1024) + 1024) % 1024) + f(salt * 0.317));
      if (hashCell(f(hx + f(2.9)), f(hz + f(2.9))) >= kept) continue;
      const ox = hashCell(f(hx + f(1.3)), f(hz + f(1.3)));
      const oz = hashCell(f(hx + f(7.9)), f(hz + f(7.9)));
      const offX = px - (cx + 0.15 + ox * 0.7);
      const offZ = pz - (cz + 0.15 + oz * 0.7);
      const d2 = offX * offX + offZ * offZ;
      if (d2 >= 1.22) continue;
      const reach = 0.5 * Math.exp((hashCell(f(hx + f(4.1)), f(hz + f(4.1))) - 0.5) * 0.8);
      if (d2 <= reach * 0.52 * (reach * 0.52)) return true;
      if (d2 > reach * 1.48 * (reach * 1.48)) continue;
      const grain = (hashCell(f(x * 29.7), f(z * 29.7)) * 2 - 1) * 0.16;
      const rLo = reach * (0.68 + grain);
      if (d2 <= rLo * rLo) return true;
      const rHi = reach * (1.32 + grain);
      if (d2 > rHi * rHi) continue;
      const d = Math.sqrt(d2);
      const nx = offX / Math.max(d, 1e-6);
      const nz = offZ / Math.max(d, 1e-6);
      const a = hashCell(f(hx + f(5.3)), f(hz + f(5.3))) * 6.2832;
      const b = hashCell(f(hx + f(6.7)), f(hz + f(6.7))) * 6.2832;
      const along = nx * Math.cos(a) + nz * Math.sin(a);
      const edge = 1 + (along * along * 2 - 1) * 0.2 + (nx * Math.cos(b) + nz * Math.sin(b)) * 0.12 + grain;
      if (d <= reach * edge) return true;
    }
    return false;
  }

  let seed = 0x51a7c3;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const configs = [
    { size: 1, kept: 0.25, salt: 11 },
    { size: 1.5, kept: 0.55, salt: 28 },
    { size: 2.5, kept: 0.85, salt: 45 },
  ];
  let checked = 0;
  for (const { size, kept, salt } of configs) {
    for (let k = 0; k < 17000; k++) {
      // Include negative coords, cell boundaries, and dense interior samples
      const x = k < 500 ? (k - 250) * size * 0.5 : (rnd() - 0.5) * 200;
      const z = k < 500 ? ((k * 7) % 500 - 250) * size * 0.25 : (rnd() - 0.5) * 200;
      const ref = inColony(x, z, size, kept, salt);
      const opt = inColonyFast(x, z, size, kept, salt);
      assert.equal(opt, ref, `mismatch at (${x}, ${z}) size=${size} kept=${kept}`);
      checked++;
    }
  }
  assert.ok(checked >= 50000);
});
