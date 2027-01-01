// The plants with a habit: what is grown of each (whole, lit, wound the right way, within its budget at every
// distance), the photographs they need, their year, and a plant that stands where the scatter rule says.

import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { test } from "node:test";
import { HERB_CELLS } from "../src/herbCells.ts";
import { HERB_VARIANTS, evalHerbYear } from "../src/herbLayer.ts";
import { herbSheetLevels, planHerbAtlas } from "../src/herbScans.ts";
import { growHerb, herbSheets } from "../src/herbs.ts";
import { BASE_CELLS } from "../src/herbs/baseCells.ts";
import { DRY_CELLS } from "../src/herbs/dryCells.ts";
import { habitOf } from "../src/engine.ts";
import { FOREST_HABITS } from "../src/herbs/forestSpecies.ts";
import { FOREST_CELLS } from "../src/herbs/forestCells.ts";
import { TROPIC_CELLS } from "../src/herbs/tropicCells.ts";
import { WILD_CELLS } from "../src/herbs/wildCells.ts";
import { WORLD_CELLS } from "../src/herbs/worldCells.ts";
import { ALL_FLORA_SPECIES, DRY_SPECIES, HERB_FLORA_SPECIES, FLORA_HABITS, FLORA_SPECIES, FLORA_STRIDE, TROPIC_SPECIES, WILD_SPECIES, WORLD_SPECIES, checkFloraSpecies, scatterFlora } from "../src/index.ts";

const withHabit = [...ALL_FLORA_SPECIES, ...HERB_FLORA_SPECIES].filter((s) => s.habit);

test("every habit has a shipped species, and a species with a habit is a sound preset", () => {
  for (const habit of FLORA_HABITS) {
    const sp = withHabit.find((s) => s.habit === habit);
    assert.ok(sp, `no species grows as ${habit}`);
    assert.equal(checkFloraSpecies(sp), null);
  }
  // (Hosts plant one of each of `ALL_FLORA_SPECIES`; those with pictures of their own are listed apart, group by group.)
  assert.equal(HERB_FLORA_SPECIES.length, 16 + [DRY_SPECIES, TROPIC_SPECIES, WILD_SPECIES, WORLD_SPECIES].reduce((n, g) => n + Object.keys(g).length, 0));
  assert.equal(ALL_FLORA_SPECIES.length + HERB_FLORA_SPECIES.length, Object.keys(FLORA_SPECIES).length);
  assert.match(checkFloraSpecies({ ...FLORA_SPECIES.cowParsley, habit: "oak" })!, /habit is not one of umbel/);
});

test("each habit's shapes are whole, differ from plant to plant, and keep to their triangles near, farther and far off", () => {
  // (A bramble, a rose or a patch of bilberry is a thicket as wide as four herbs; a rose has flowers, buds and hips on it besides, of which a season shows a part.)
  // (A lupin has two hundred pea flowers with wings and a standard each, a fireweed ninety open flowers and a leaf at every step; both next to nothing farther off.)
  const wide: Record<string, readonly number[]> = { bramble: [7600, 1600, 180], bilberry: [7600, 1600, 180], heather: [6500, 1600, 180], bellHeather: [6500, 1600, 180], rose: [11500, 1600, 180], lupin: [6500, 900, 90], fireweed: [6500, 900, 90] };
  for (const habit of FLORA_HABITS) {
    const seen = new Set<string>();
    for (const seed of [0, 1, 2, 3]) {
      const tiers = growHerb(habit, seed);
      const most = wide[habit] ?? [5400, 1650, 120];
      tiers.forEach((m, t) => {
        const n = m.position.length / 3, tris = m.index.length / 3, at = `${habit} ${seed}, distance ${t}`;
        assert.ok(tris > 0 && tris <= most[t], `${at}: ${tris} triangles, over ${most[t]}`);
        assert.equal(m.normal.length, n * 3);
        assert.equal(m.uv.length, n * 2);
        assert.equal(m.part.length, n * 4);
        for (const list of [m.position, m.normal, m.uv, m.part, m.sway]) assert.ok(list.every(Number.isFinite), `${at}: a number is not finite`);
        assert.ok(m.uv.every((v) => v >= 0 && v <= 1), `${at}: reads outside its sheet`);
        assert.ok(m.index.every((i) => i < n), at);
        for (let i = 0; i < n; i++) assert.ok(m.part[i * 4 + 2] > 0 && m.part[i * 4 + 2] <= 1.001, `${at}: sees ${m.part[i * 4 + 2]} of the sky`);
      });
      assert.ok(tiers[1].index.length < tiers[0].index.length && tiers[2].index.length < tiers[1].index.length, `${habit}: fewer triangles farther off`);
      seen.add(tiers[0].position.slice(0, 60).map((v) => v.toFixed(3)).join());
    }
    assert.equal(seen.size, 4, `${habit}: four different plants`);
  }
});

test("a set reads only the sheets its habits need, and every sheet is there and within its budget", () => {
  const umbel = planHerbAtlas(herbSheets("umbel"));
  assert.ok(umbel && herbSheets("umbel").length < new Set(Object.values(HERB_CELLS).map((c) => c.sheet)).size);
  // A set loads the sheets that the first shape reads: no other shape may need one more (it would silently wear another's picture).
  for (const h of FLORA_HABITS) { const loaded = new Set(herbSheets(h)); for (let seed = 1; seed <= HERB_VARIANTS; seed++) for (const m of growHerb(h, seed)) for (const s of new Set(m.sheet)) assert.ok(loaded.has(s), `${h} ${seed} reads ${s}, which is not loaded`); }
  // No two groups give a picture or a sheet the same name.
  const groups = { base: BASE_CELLS, dry: DRY_CELLS, forest: FOREST_CELLS, tropic: TROPIC_CELLS, wild: WILD_CELLS, world: WORLD_CELLS } as Record<string, Record<string, { sheet: string }>>;
  const names = Object.values(groups).flatMap((g) => Object.keys(g)), sheets = Object.values(groups).flatMap((g) => [...new Set(Object.values(g).map((c) => c.sheet))]);
  assert.equal(new Set(names).size, names.length);
  assert.equal(new Set(sheets).size, sheets.length);
  assert.equal(Object.keys(HERB_CELLS).length, names.length);
  for (const [group, cells] of Object.entries(groups)) {
    let sum = 0;
    for (const sheet of new Set(Object.values(cells).map((c) => c.sheet))) for (const map of ["albedo", "normal"]) {
      const size = statSync(new URL(`../src/assets/herb_${sheet}.${map}.avif`, import.meta.url)).size;
      assert.ok(size > 500 && size < 200_000, `herb_${sheet}.${map}: ${size} bytes`);
      sum += size;
    }
    assert.ok(sum < 2_200_000, `the ${group} plants' pictures are ${sum} bytes`);
  }
});

test("a fine flower head keeps its cover down the sheet's smaller copies", () => {
  // Rays one texel wide, four apart: plain averages would fall under the cut and vanish at the first step.
  const size = 512, albedo = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) albedo.set([200, 200, 190, x % 4 === 0 ? 255 : 0], (y * size + x) * 4);
  const levels = herbSheetLevels(albedo, size, [{ sheet: "test", x: 0, y: 0, w: size, h: size }], 6);
  const share = (a: Uint8Array) => { let n = 0; for (let i = 3; i < a.length; i += 4) n += Math.min(1, Math.max(0, a[i] / 255 * 2 - 0.5)); return n / (a.length / 4); };
  for (const [i, l] of levels.entries()) assert.ok(share(l) > 0.12 && share(l) < 0.6, `copy ${i} covers ${share(l).toFixed(2)}, the picture 0.25`);
});

test("tall herbs flower in July and are gone in January; canes stand bare in winter; reeds stand brown", () => {
  const july = 188, january = 15;
  for (const id of ["cowParsley", "redCampion", "oxeyeDaisy", "meadowsweet"] as const) {
    assert.ok(evalHerbYear(FLORA_SPECIES[id], july).bloom > 0.8, `${id} in flower`);
    assert.ok(evalHerbYear(FLORA_SPECIES[id], january).scale < 0.2, `${id} gone`);
  }
  for (const id of ["bramble", "hazelSapling", "dogRose"] as const) {
    const w = evalHerbYear(FLORA_SPECIES[id], january), s = evalHerbYear(FLORA_SPECIES[id], july);
    assert.equal(w.scale, 1, `${id}'s canes stand`);
    assert.ok(w.leaf < 0.5 && s.leaf > 0.95, `${id}'s leaves fall`);
  }
  for (const sp of withHabit) for (let d = 1; d <= 365; d++) {
    const a = evalHerbYear(sp, d), b = evalHerbYear(sp, d + 1);
    assert.ok(Math.abs(a.scale - b.scale) < 0.1 && Math.abs(a.leaf - b.leaf) < 0.1 && Math.abs(a.bloom - b.bloom) < 0.1, `${sp.id} jumps on day ${d}`);
  }
});

test("a scatter rule's standsAt sets how high a plant stands: a water-lily on the water", () => {
  const got = scatterFlora({
    x0: 0, z0: 0, width: 20, depth: 20, maxInstances: 200, seed: 3, species: [FLORA_SPECIES.waterLily, FLORA_SPECIES.yellowFlag],
    sampleAt: (x, z) => ({ x, z, height: -0.8, slopeDeg: 0, moisture: 1, soilPh: 6, fertility: 0.5, exposure: 1, shelter: 0, litter: 0, coniferShare: 0, mycorrhiza: 0 }),
    rules: [
      { speciesIndex: 0, spacing: 1.5, colonyRadius: 0, standsAt: () => 0.02, suitability: () => 1 },
      { speciesIndex: 1, spacing: 1.5, colonyRadius: 0, suitability: () => 1 },
    ],
  });
  assert.ok(got.count > 20);
  for (let i = 0; i < got.count; i++) assert.ok(Math.abs(got.instances[i * FLORA_STRIDE + 1] - (got.instances[i * FLORA_STRIDE + 3] === 0 ? 0.02 : -0.8)) < 1e-6);
});

test("a species of a host's own with a forest plant's traits and no habit still grows as that plant", () => {
  for (const id of Object.keys(FOREST_HABITS) as (keyof typeof FOREST_HABITS)[]) {
    if (id === "heather" || id === "bellHeather") continue; // (Below: without their habit they are the simple cushions they were.)
    const { habit, ...own } = FLORA_SPECIES[id];
    assert.equal(habitOf({ ...own, id: "mine" }), habit, id);
  }
  // Those that keep a simple shape are left alone.
  for (const id of ["heather", "bellHeather"] as const) { const { habit: _, ...simple } = FLORA_SPECIES[id]; assert.equal(habitOf(simple), undefined, id); }
  for (const id of ["bracken", "ladyFern", "royalFern", "swordFern", "hartstongueFern"] as const) assert.equal(habitOf(FLORA_SPECIES[id]), undefined, id);
  for (const id of ["forestSedge", "flyAgaric", "climbingIvy"] as const) { const { habit: _, ...plain } = FLORA_SPECIES[id]; assert.equal(habitOf(plain), undefined, id); }
  const { habit: _, ...foxglove } = FLORA_SPECIES.foxglove;
  assert.equal(habitOf(foxglove), undefined, "a foxglove without its habit is the simple spire");
});
