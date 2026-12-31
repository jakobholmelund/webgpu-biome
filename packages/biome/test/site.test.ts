// The site's pages: what they say there is, there is; what they link to and show, is there.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { FLORA_SPECIES } from "webgpu-flora";
import { ALL_SPECIES } from "webgpu-trees";
import { didNotCome } from "../lab/came.ts";
import { PLACE_NAMES, type PlaceName } from "../lab/places/names.ts";
import { THINGS } from "../lab/studio/words.ts";
import { GROUND_RECIPES } from "../src/index.ts";
import { PLACE_PAGES, SITE, placePage, scanRows, scans, sitePage, spareScans } from "../tools/site-pages.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), ".."), read = (path: string) => readFileSync(resolve(root, path), "utf8");
const PAGES = ["index", "grove", "studio", "ground", "trees", "flora", "rocks", "clouds", "credits"], html = Object.fromEntries(PAGES.map((p) => [p, read(`${p}.html`)]));
const cards = JSON.parse(read("lab/assets/studio/cards.json")) as Record<keyof typeof THINGS, { id: string; name: string; latin?: string; shelf: string }[]>;

test("the shelves' words are the studio's own things, in its order", () => {
  for (const kind of ["tree", "plant", "rock"] as const) {
    const own = THINGS[kind].map(({ id, name, latin, shelf }) => JSON.parse(JSON.stringify({ id, name, latin, shelf })));
    assert.deepEqual(cards[kind], own, `${kind}s: run node tools/cook-cards.mjs --kinds ${kind}`);
  }
});

test("the numbers on the pages are the libraries' own", () => {
  const is = { species: ALL_SPECIES.length, tree: cards.tree.length, plant: cards.plant.length, rock: cards.rock.length, flora: Object.keys(FLORA_SPECIES).length, ground: Object.keys(GROUND_RECIPES).length };
  const says = (page: string, pattern: RegExp, number: number) => {
    const all = [...html[page].matchAll(pattern)].map((m) => Number(m[1]));
    assert.ok(all.length > 0, `${page}.html no longer says ${pattern}`);
    for (const n of all) assert.equal(n, number, `${page}.html: ${pattern}`);
  };
  says("trees", /(\d+) kinds of tree/g, is.species);
  says("trees", /(?:These|Take) (\d+)/g, is.tree);
  says("flora", /(\d+) plants for/g, is.flora);
  says("flora", /(?:These|Take) (\d+)/g, is.plant);
  says("rocks", /(\d+) rocks and pieces of dead wood/g, is.rock);
  says("index", /(\d+) kinds of tree/g, is.tree);
  says("index", /(\d+) plants/g, is.plant);
  says("index", /(\d+) rocks and pieces of dead wood/g, is.rock);
  says("index", /(\d+) grounds to start from/g, is.ground);
});

test("every page has a name, says what it is, and shows a picture where it is linked to", () => {
  for (const page of PAGES) {
    const told = (pattern: RegExp) => html[page].match(pattern)?.[1] ?? "";
    assert.ok(told(/<title>([^<]+)<\/title>/).includes("Biome Graphics"), page);
    const says = told(/<meta name="description" content="([^"]+)"/);
    assert.ok(says.length > 40 && says.length < 170, `${page}: its description has ${says.length} letters`);
    assert.equal(told(/property="og:url" content="https:\/\/biome\.graphics\/([^"]*)"/), page === "index" ? "" : page);
    assert.ok(existsSync(resolve(root, `lab/assets/share/${told(/property="og:image" content="https:\/\/biome\.graphics\/share\/([^"]+)"/)}`)), page);
    assert.match(html[page], /<link rel="icon" href="\.\/lab\/assets\/front\/icon\.svg" \/>/);
  }
});

test("what the pages link to and show is there, and each picture says what it shows", () => {
  for (const page of PAGES) {
    const paths = [...html[page].matchAll(/(?:href|src)="(\.\/[^"]*)"|url\("(\.\/[^"]+)"\)/g)].map((m) => m[1] ?? m[2]);
    const sets = [...html[page].matchAll(/srcset="([^"]+)"/g)].flatMap((m) => m[1].split(",").map((s) => s.trim().split(" ")[0]));
    // (The starter's zip is packed by the build: starter.test.ts opens it.)
    for (const path of [...paths, ...sets].filter((p) => p !== "./grove-starter.zip")) assert.ok(existsSync(resolve(root, path.replace(/[?#].*$/, "") || ".")), `${page}.html: ${path}`);
    for (const [img] of html[page].matchAll(/<img[^>]*>/g)) assert.ok((img.match(/alt="([^"]*)"/)?.[1] ?? "").length > 10, `${page}.html: ${img.slice(0, 80)}`);
    const known = { tree: cards.tree, plant: cards.plant, rock: cards.rock };
    for (const [, kind, id] of html[page].matchAll(/studio\.html#(tree|plant|rock)\/([^"/]+)/g)) assert.ok(known[kind as keyof typeof known].some((t) => t.id === decodeURIComponent(id)), `${page}.html: ${kind} ${id}`);
  }
  for (const place of Object.keys(PLACE_NAMES)) assert.ok(readdirSync(resolve(root, "lab/assets/opening")).includes(`${place}.avif`), place);
});

test("each place has a page of its own on the site, with its own name and picture", () => {
  const grove = sitePage(html.grove), front = sitePage(html.index);
  assert.deepEqual(["grove", ...PLACE_PAGES].sort(), Object.keys(PLACE_NAMES).sort());
  for (const place of Object.keys(PLACE_NAMES) as PlaceName[]) assert.match(front, new RegExp(`href="\\./${place}"`), `the front page has no way to ${place}`);
  for (const id of PLACE_PAGES) {
    const page = placePage(grove, id), told = (pattern: RegExp) => page.match(pattern)?.[1] ?? "", { name, title, says } = PLACE_NAMES[id];
    assert.match(page, new RegExp(`<html lang="en" data-place="${id}"`));
    assert.equal(told(/<title>([^<]+)/), `${name} · Biome Graphics`);
    assert.equal(told(/property="og:title" content="([^"]+)"/), title);
    assert.equal(told(/name="description" content="([^"]+)"/), says);
    assert.ok(says.length > 40 && says.length < 170, `${id}: its description has ${says.length} letters`);
    for (const key of [/rel="canonical" href="([^"]+)"/, /property="og:url" content="([^"]+)"/]) assert.equal(told(key), SITE + id);
    assert.equal(told(/property="og:image" content="([^"]+)"/), `${SITE}share/${id}.jpg`);
    assert.ok(existsSync(resolve(root, `lab/assets/share/${id}.jpg`)), id);
    assert.doesNotMatch(page, /href="\.\/\w+\.html/, `${id}: a link with its ending`);
  }
});

test("the credits list every scan, and in the table only those that something wears", () => {
  const all = scans(), rows = scanRows(), spare = spareScans();
  assert.ok(all.length > 0);
  for (const { name, address, use } of all) {
    assert.ok((use ? rows : spare).includes(`<a href="${address}">${name}</a>`), name);
    assert.ok(!(use ? spare : rows).includes(`"${address}"`), name);
  }
  assert.doesNotMatch(rows, /none of|no tree|a host's/);
  assert.match(html.credits, /<!-- scans -->/);
  assert.match(html.credits, /<!-- spare scans -->/);
});

test("the pages print samples that are there, each with the settings for Vite that the README has", () => {
  for (const page of ["index", "trees", "flora", "rocks", "clouds"]) {
    const named = [...html[page].matchAll(/<!-- sample (\w+) -->/g)].map((m) => m[1]);
    assert.equal(named.length, 1, page);
    const sample = read(`tools/samples/${named[0]}.ts`);
    assert.ok(sample.includes('document.body.style.margin = "0";'), `${named[0]}: a white border`);
    assert.match(html[page], /<!-- vite -->/, page);
  }
  // (Laid out in shorter lines on the pages: the same but for its spaces.)
  const bare = (code: string) => code.replace(/\s+/g, "").replaceAll(",]", "]"), printed = bare(read("tools/samples/vite.ts"));
  assert.ok([...read("../../README.md").matchAll(/```(?:js|ts)\n([\s\S]*?)```/g)].some((m) => bare(m[1]) === printed), "tools/samples/vite.ts is not the block in the root README.md");
});

test("the pages that are drawn live say so where their start script does not come", () => {
  for (const page of ["grove", "studio", "ground"]) assert.ok(html[page].indexOf("<!-- late -->") > 0 && html[page].indexOf("<!-- late -->") < html[page].indexOf('<script type="module"'), page);
});

test("a file that did not come is told from any other fault", () => {
  for (const says of ["", undefined, "https://biome.graphics/assets/oak.albedo-x.avif: 503", new TypeError("Failed to fetch"), new TypeError("NetworkError when attempting to fetch resource."), new TypeError("Load failed"), "TypeError: Failed to fetch dynamically imported module: https://biome.graphics/assets/grove.js", "ground: a picture did not come: /a.avif: 200"]) assert.ok(didNotCome(says), String(says));
  for (const says of ["Cannot read properties of null (reading 'If')", "The source image could not be decoded.", "ground: 3 shares for 4 layers", "exportTreeGlb: no levels"]) assert.ok(!didNotCome(says), says);
});
