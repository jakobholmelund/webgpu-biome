import assert from "node:assert/strict";
import { test } from "node:test";
import { FERN_BLADE_KIND, FERN_FORMS, FERN_STALK_KIND, makeFernGeometry } from "../src/ferns.ts";
import { FERN_OUTLINES } from "../src/fernOutline.ts";
import { FERN_SHEETS, FERN_SHEET_IDS } from "../src/fernSheet.ts";
import { ALL_FLORA_SPECIES, FLORA_LOOKS, FLORA_SPECIES, createFlora, packFlora } from "../src/index.ts";

const forms = Object.keys(FERN_FORMS).map(Number), QUALITIES = ["low", "medium", "high", "hero"] as const;

test("every fern plant is sound geometry in all three tiers and qualities", () => {
  for (const form of forms) for (const quality of QUALITIES) for (const tier of [0, 1, 2] as const) for (const variant of [0, 1, 2]) {
    const g = makeFernGeometry(form, variant, tier, quality), say = `form ${form} ${quality} tier ${tier} plant ${variant}`;
    const n = g.attributes.position.count, sheet = FERN_SHEET_IDS.indexOf(FERN_FORMS[form].sheet);
    for (const name of ["position", "normal", "uv", "aFloraPart", "aFloraPivot", "aFloraSkin", "aFloraAo"]) {
      const a = g.attributes[name].array;
      assert.equal(g.attributes[name].count, n, `${say}: ${name}`);
      for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) assert.fail(`${say}: ${name}[${i}] is ${a[i]}`);
    }
    for (let i = 0; i < n; i++) {
      const N = g.attributes.normal, l = Math.hypot(N.getX(i), N.getY(i), N.getZ(i));
      if (Math.abs(l - 1) > 1e-3) assert.fail(`${say}: normal ${i} is ${l} long`);
      const kind = g.attributes.aFloraPart.getX(i), u = g.attributes.uv.getX(i), v = g.attributes.uv.getY(i);
      if (kind !== FERN_BLADE_KIND + sheet && kind !== FERN_STALK_KIND) assert.fail(`${say}: kind ${kind}`);
      if (kind < FERN_STALK_KIND && !(u >= 0 && u <= 1 && v >= 0 && v <= 1)) assert.fail(`${say}: uv ${u}, ${v} is off the sheet`);
      const ao = g.attributes.aFloraAo.getX(i);
      if (!(ao >= 0.1 - 1e-6 && ao <= 1.1)) assert.fail(`${say}: sky light ${ao}`);
    }
    const idx = g.index!.array;
    for (let i = 0; i < idx.length; i++) if (idx[i] >= n) assert.fail(`${say}: index ${idx[i]} of ${n}`);
  }
});

test("a fern's three tiers keep to their triangle budgets and to one shape", () => {
  for (const form of forms) for (let variant = 0; variant < 8; variant++) {
    const tiers = ([0, 1, 2] as const).map((t) => makeFernGeometry(form, variant, t, "high")), tris = tiers.map((g) => g.index!.count / 3), say = `form ${form} plant ${variant}: ${tris}`;
    assert.ok(tris[0] <= 5200 && tris[1] <= 600 && tris[2] <= 130, say);
    assert.ok(tris[1] < tris[0] && tris[2] < tris[1] * 0.5, say);
    // What is drawn from afar stands as tall and as wide as what is drawn close by.
    const size = tiers.map((g) => { g.computeBoundingBox(); const b = g.boundingBox!; return [b.max.x - b.min.x, b.max.y, b.max.z - b.min.z]; });
    for (const t of [1, 2]) for (const k of [0, 1, 2]) assert.ok(Math.abs(size[t][k] / size[0][k] - 1) < 0.2, `${say}: tier ${t} axis ${k}: ${size[t][k].toFixed(2)} for ${size[0][k].toFixed(2)}`);
  }
});

test("two fern plants of one species are not one plant", () => {
  for (const form of forms) {
    const a = makeFernGeometry(form, 0, 1, "high"), b = makeFernGeometry(form, 1, 1, "high"), again = makeFernGeometry(form, 0, 1, "high");
    assert.notEqual(a.attributes.position.count, b.attributes.position.count, `form ${form}`);
    assert.deepEqual(a.attributes.position.array, again.attributes.position.array, `form ${form} is not the same plant twice`);
  }
});

test("every cell of a fern sheet has its outline, inside the cell", () => {
  for (const id of FERN_SHEET_IDS) for (const [name, cell] of Object.entries(FERN_SHEETS[id].cells)) {
    const o = FERN_OUTLINES[id][name];
    assert.ok(o, `${id}.${name}`);
    assert.ok(o.run > 0 && o.run <= cell.w, `${id}.${name}: run ${o.run}`);
    for (const r of [...o.up, ...o.down]) assert.ok(r >= 0 && r * o.run <= cell.h / 2 + 1e-3, `${id}.${name}: reach ${r}`);
  }
});

test("photographed ferns and foxgloves come only when asked for, and only in the realistic look", () => {
  const species = [FLORA_SPECIES.bracken, FLORA_SPECIES.ladyFern, FLORA_SPECIES.foxglove];
  const rows = packFlora(species.map((_, i) => ({ x: i, z: 0, species: i })), species);
  for (const look of FLORA_LOOKS) for (const photographed of [true, undefined]) {
    const flora = createFlora({ instances: rows, species, scans: false, look, photographed }), real = look === "real" && photographed === true;
    const blades = () => {
      let n = 0;
      flora.object.traverse((o) => {
        const part = (o as { geometry?: { attributes: Record<string, { count: number; getX(i: number): number }> } }).geometry?.attributes.aFloraPart;
        for (let i = 0; i < (part?.count ?? 0); i++) if (part!.getX(i) >= FERN_BLADE_KIND) n++;
      });
      return n;
    };
    const herbs = () => flora.object.getObjectByName("flora-herbs") !== undefined;
    assert.equal(blades() > 0, real, `${look}: ferns' leaflets`);
    assert.equal(herbs(), real, `${look}: a layer for herbs`);
    flora.setInstances(rows, ALL_FLORA_SPECIES.filter((s) => !s.habit).slice(0, 3));
    flora.setInstances(rows, species);
    assert.equal(herbs(), real, `${look}: a layer for herbs, once the species were given again`);
    assert.equal(flora.totalCount, 3, look);
    flora.dispose();
  }
});
