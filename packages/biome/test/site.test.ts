// The site's pages: what they say there is, there is; what they link to and show, is there.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { FLORA_SPECIES } from "webgpu-flora";
import { THINGS } from "../lab/studio/words.ts";
import { GROUND_RECIPES } from "../src/index.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), ".."), read = (path: string) => readFileSync(resolve(root, path), "utf8");
const PAGES = ["index", "grove", "studio", "ground", "trees", "flora", "rocks"], html = Object.fromEntries(PAGES.map((p) => [p, read(`${p}.html`)]));
const cards = JSON.parse(read("lab/assets/studio/cards.json")) as Record<keyof typeof THINGS, { id: string; name: string; latin?: string; shelf: string }[]>;

test("the shelves' words are the studio's own things, in its order", () => {
  for (const kind of ["tree", "plant", "rock"] as const) {
    const own = THINGS[kind].map(({ id, name, latin, shelf }) => JSON.parse(JSON.stringify({ id, name, latin, shelf })));
    assert.deepEqual(cards[kind], own, `${kind}s: run node tools/cook-cards.mjs --kinds ${kind}`);
  }
});

test("the numbers on the pages are the libraries' own", () => {
  const is = { tree: cards.tree.length, plant: cards.plant.length, rock: cards.rock.length, flora: Object.keys(FLORA_SPECIES).length, ground: Object.keys(GROUND_RECIPES).length };
  const says = (page: string, pattern: RegExp, number: number) => {
    const all = [...html[page].matchAll(pattern)].map((m) => Number(m[1]));
    assert.ok(all.length > 0, `${page}.html no longer says ${pattern}`);
    for (const n of all) assert.equal(n, number, `${page}.html: ${pattern}`);
  };
  says("trees", /(\d+) kinds of tree/g, is.tree);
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
    assert.ok(told(/<title>([^<]+)<\/title>/).includes("Biome"), page);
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
    for (const path of [...paths, ...sets]) assert.ok(existsSync(resolve(root, path.replace(/[?#].*$/, "") || ".")), `${page}.html: ${path}`);
    for (const [img] of html[page].matchAll(/<img[^>]*>/g)) assert.ok((img.match(/alt="([^"]*)"/)?.[1] ?? "").length > 10, `${page}.html: ${img.slice(0, 80)}`);
    const known = { tree: cards.tree, plant: cards.plant, rock: cards.rock };
    for (const [, kind, id] of html[page].matchAll(/studio\.html#(tree|plant|rock)\/([^"/]+)/g)) assert.ok(known[kind as keyof typeof known].some((t) => t.id === decodeURIComponent(id)), `${page}.html: ${kind} ${id}`);
  }
  for (const place of ["grove", "desert", "lake", "jungle"]) assert.ok(readdirSync(resolve(root, "lab/assets/opening")).includes(`${place}.avif`), place);
});
