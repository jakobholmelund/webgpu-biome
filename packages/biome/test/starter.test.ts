// The grove starter (examples/grove): made from the lab's grove by tools/make-starter.mjs, packed by tools/starter-zip.ts.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { float, vec3 } from "three/tsl";
import * as THREE from "three/webgpu";
import { ALL_SPECIES, leastCrownRadius } from "webgpu-trees";
import { CLEARINGS, SHAPES, SPECIES, bareAt, heightAt, isCleared, plant, staleShapes } from "../lab/grove/layout.ts";
import { layStones } from "../lab/grove/stones.ts";
import { FILES, STARTER, starterFile } from "../tools/make-starter.mjs";
import { starterFiles, starterZip } from "../tools/starter-zip.ts";

// (The starter is no part of the workspace and has nothing installed: here its packages are this one's.)
registerHooks({ resolve: (what, context, next) => next(what, !/^[./]|:/.test(what) && context.parentURL?.includes("/examples/grove/") ? { ...context, parentURL: import.meta.url } : context) });

const inStarter = (path: string) => readFileSync(resolve(STARTER, path));

test("the starter has the grove's code as it is now", () => {
  for (const name of FILES) assert.equal(inStarter(`src/grove/${name}`).toString(), starterFile(name), `src/grove/${name} has fallen behind: node tools/make-starter.mjs`);
});

test("it has the trees the site draws", { skip: !existsSync(resolve(import.meta.dirname, "../public/grove/small/trees.ctrees")) && "the site's trees are not made here" }, () => {
  assert.ok(inStarter("src/grove/trees.ctrees").equals(readFileSync(resolve(import.meta.dirname, "../public/grove/small/trees.ctrees"))), "node tools/make-starter.mjs");
});

test("it asks for every package it uses and for no other, and reads nothing outside its folder", () => {
  const code = starterFiles().filter((p) => /\.(ts|mjs)$/.test(p)).map((p) => inStarter(p).toString()).join("\n"), { dependencies } = JSON.parse(inStarter("package.json").toString());
  const used = new Set([...code.matchAll(/from "((?:webgpu-|three)[^/"]*)/g)].map((m) => m[1]));
  assert.deepEqual([...used].sort(), Object.keys(dependencies).sort());
  assert.ok(!/from "(\.\.\/){2}/.test(code));
});

test("the README names files and names that are there", () => {
  const says = inStarter("README.md").toString();
  for (const [, path] of says.matchAll(/`(src\/[\w./]+|dist\/)`/g)) assert.ok(path === "dist/" || existsSync(resolve(STARTER, path)), path);
  const layout = starterFile("layout.ts");
  for (const name of ["SET", "STANDS", "SHAPES", "SPECIES", "heightAt", "CLEARINGS"]) assert.match(layout, new RegExp(`(const|function) ${name}\\b`));
});

test("the zip opens, and holds the folder", () => {
  const zip = starterZip();
  assert.ok(zip.equals(starterZip()) && zip.length < 25 * 2 ** 20, `${zip.length} bytes`);
  const to = mkdtempSync(join(tmpdir(), "starter-"));
  try {
    writeFileSync(join(to, "a.zip"), zip);
    execFileSync("unzip", ["-q", "a.zip"], { cwd: to });
    assert.deepEqual(starterFiles(join(to, "grove-starter")), starterFiles());
    for (const path of starterFiles()) assert.ok(readFileSync(join(to, "grove-starter", path)).equals(inStarter(path)), path);
  } finally {
    rmSync(to, { recursive: true });
  }
});

test("a clearing takes out what stands in it, and nothing else moves", () => {
  const all = plant(), stones = layStones({ half: 40, canopyAt: () => 0.5, nearTrunk: () => false }).instances.length;
  CLEARINGS.push({ x: 27, z: 24, r: 4 }, { x: 11.4, z: 31.6, r: 3 });
  try {
    const left = plant();
    assert.deepEqual(left, all.filter((t) => Math.hypot(t.x - 27, t.z - 24) > 4.9 && Math.hypot(t.x - 11.4, t.z - 31.6) > 3.9), "every other tree is where it was");
    assert.ok(all.some((t) => SHAPES[t.shape].id === "oakOld" && t.x === 27) && !left.some((t) => t.x === 27 && t.z === 24));
    assert.ok(layStones({ half: 40, canopyAt: () => 0.5, nearTrunk: () => false }).instances.length < stones);
    assert.equal(bareAt(27, 24), 1);
    assert.equal(bareAt(27, 29), 0);
  } finally {
    CLEARINGS.length = 0;
  }
  assert.deepEqual(plant(), all);
});

test("a big stone or log keeps its whole foot out of a clearing", () => {
  const site = { half: 40, canopyAt: () => 0.5, nearTrunk: () => false }, one = { x: 11.4 + 2.8, z: 31.6, r: 2.5 };
  assert.ok(!isCleared(11.4, 31.6, 0.3));
  const before = layStones(site).collider.push(11.4 + 0.6, 31.6, 0.3, 0, 0.35);
  assert.ok(Math.hypot(before[0] - 12, before[1] - 31.6) > 0.05, "the great stone by the path is there");
  CLEARINGS.push(one);
  try {
    const { collider } = layStones(site);
    for (let a = 0; a < 40; a++) for (const r of [0.5, 1.2, 2]) {
      const x = one.x + r * Math.cos(a), z = one.z + r * Math.sin(a), [px, pz] = collider.push(x, z, 0.05, heightAt(x, z), 0.35);
      assert.ok(Math.hypot(px - x, pz - z) < 0.01, `something stands at ${x.toFixed(1)}, ${z.toFixed(1)}`);
    }
  } finally {
    CLEARINGS.length = 0;
  }
});

const least = (s: (typeof SHAPES)[number]) => leastCrownRadius(ALL_SPECIES.find((q) => q.name === SPECIES[s.species])!, s.height, s.crownBase);

test("the page can say which shapes its trees' file does not have", () => {
  const file = SHAPES.map((s) => ({ speciesName: SPECIES[s.species], card: { seed: s.seed, size: { ...s, crownRadius: Math.max(s.crownRadius, least(s)) } } }));
  assert.deepEqual(staleShapes(file, least), []);
  const oak = SHAPES.find((s) => s.id === "oakTall")!, grown = SHAPES.map((s) => (s === oak ? { ...s, height: s.height + 3 } : s));
  assert.deepEqual(staleShapes(file, least, [{ ...oak, id: "oakNew", seed: 999 }, ...grown]), ["oakNew", "oakTall"]);
});

test("a walker pushed into the pond by a stone gets out again", async () => {
  const listeners: Record<string, (e: unknown) => void> = {}, was = globalThis.addEventListener, html = (globalThis as { HTMLElement?: unknown }).HTMLElement, field = (globalThis as { HTMLInputElement?: unknown }).HTMLInputElement;
  const canvas = { addEventListener() {} } as unknown as HTMLCanvasElement;
  class Thing {}
  Object.assign(globalThis, { addEventListener: (kind: string, f: (e: unknown) => void) => { listeners[kind] = f; }, HTMLElement: Thing, HTMLInputElement: Thing });
  try {
    const { createWalk } = await import("../../../examples/grove/src/walk.ts");
    const wet = { x: 27.629, z: 7.251 };
    for (const code of ["KeyW", "KeyA", "KeyS", "KeyD"]) {
      const walk = createWalk(canvas, new THREE.PerspectiveCamera(), { trees: [], stones: { push: (x: number, z: number) => [x, z] } as never, posts: [], views: [], jumped() {} });
      let far = 0;
      for (let turn = 0; turn < 8; turn++) {
        walk.stand([wet.x, wet.z, wet.x + Math.cos(turn), wet.z + Math.sin(turn), 0]);
        listeners.keydown({ code, preventDefault() {}, target: null });
        for (let i = 0; i < 120; i++) walk.update(1 / 60);
        listeners.keyup({ code });
        far = Math.max(far, Math.hypot(walk.at.x - wet.x, walk.at.y - wet.z));
      }
      assert.ok(far > 1, `${code}: ${far} m`);
    }
  } finally {
    Object.assign(globalThis, { addEventListener: was, HTMLElement: html, HTMLInputElement: field });
  }
});

test("a copy of a thing in the grove keeps its colours, and flat shading stays flat", async () => {
  const { groveMaterial } = await import("../../../examples/grove/src/belongs.ts");
  const one = () => { const v = float(1); return v; };
  const grove = { light: { toward: vec3(0, 1, 0), sun: vec3(1), shade: { onThing: one, onLeaf: one, onGround: one } }, air: (c: unknown) => c } as never;
  const red = new THREE.MeshStandardMaterial({ color: "#c00000", flatShading: true, name: "red" }), first = new THREE.Mesh(new THREE.BoxGeometry(), red), copy = () => first.clone();
  const other = new THREE.Mesh(new THREE.BoxGeometry(), red);
  groveMaterial(first, grove);
  const made = first.material as THREE.Material & { flatShading: boolean };
  assert.ok(made !== (red as THREE.Material) && made.flatShading && made.name === "red");
  const second = copy();
  groveMaterial(second, grove);
  groveMaterial(other, grove);
  assert.ok(second.material === made && other.material === made);
});
