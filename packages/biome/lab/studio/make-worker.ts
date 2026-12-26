// Makes what the studio's page is asked for, off the page: a tree grown and dressed, a plant, a rock with its moss, each
// as the `.glb` files it is taken away as.

import { PLAIN_FLORA_SPECIES } from "webgpu-flora";
import { type CookedTreesPack, type GrownTree, exportTreeGlb, growCambiumTree } from "webgpu-trees";
import { type Taken, plantGlb, rockGlb } from "../../src/take/index.ts";
import { openPack } from "../places/pack.ts";
import { ROCKS, TREES } from "./words.ts";

export interface TreeShape { height: number; crownRadius: number; crownBase: number; /** 1 as its kind stands at its best, 0 as chance has it. */ ideal: number }
export type MakeOrder = { name: string } & (
  | { kind: "tree"; id: string; seed: number; shape: TreeShape; day: number; /** Where the trees grown beforehand are. */ pack: string }
  | { kind: "plant"; id: string; seed: number; size: number; day: number }
  | { kind: "rock"; id: string; seed: number; size: number; moss: number; lichen: number; texture: number }
);
export interface MadeLevel { name: string; triangles: number; vertices: number; bytes: Uint8Array<ArrayBuffer> }
export type MakeAnswer = { levels: MadeLevel[]; credit?: string } | { why: string } | { growing: true };

/** One tree of each kind, grown beforehand by `tools/cook-grove.mjs --place studio`: without the file, or for any other, it is grown here. */
let ready: Promise<CookedTreesPack | null> | null = null;
const specimens = (at: string) => (ready ??= openPack("grove/studio.ctrees", at).catch(() => null));
const grown = new Map<string, GrownTree>();

async function make(o: MakeOrder): Promise<{ taken: Taken; credit?: string }> {
  if (o.kind === "plant") return { taken: await plantGlb(PLAIN_FLORA_SPECIES.find((s) => s.id === o.id)!, { name: o.name, seed: o.seed, size: o.size, day: o.day }) };
  if (o.kind === "rock") {
    const asset = ROCKS.find((a) => a.name === o.id)!;
    return { taken: await rockGlb(asset, { name: o.name, seed: o.seed, size: o.size, moss: o.moss, lichen: o.lichen, texture: o.texture }), credit: asset.credit };
  }
  const species = TREES.find((s) => s.name === o.id)!, { height, crownRadius, crownBase, ideal } = o.shape, key = [o.id, o.seed, height, crownRadius, crownBase, ideal].join("/");
  let tree = grown.get(key);
  if (!tree && o.seed === 1 && ideal === 1 && height === species.height && crownRadius === species.crownRadius && crownBase === species.crownBase) tree = (await specimens(o.pack))?.variants.find((v) => v.speciesName === o.id)?.grown;
  if (!tree) {
    postMessage({ growing: true } satisfies MakeAnswer);
    // (A trunk as stout as its kind's, for its height and the crown it carries.)
    const stout = (height / species.height) * Math.sqrt(crownRadius / species.crownRadius / (height / species.height));
    tree = growCambiumTree(species, { height, crownRadius, crownBase, trunkRadius: species.trunkRadius * stout }, o.seed, undefined, { ideal, targetWoodNodes: 1500 });
  }
  grown.set(key, tree);
  if (grown.size > 6) grown.delete(grown.keys().next().value!);
  return { taken: await exportTreeGlb(tree, species, { name: o.name, day: o.day }) };
}

addEventListener("message", async ({ data }: MessageEvent<MakeOrder>) => {
  try {
    const { taken, credit } = await make(data), levels = taken.levels.map((l, i): MadeLevel => ({ name: l.name, triangles: l.triangles, vertices: l.vertices, bytes: taken.file(i) as Uint8Array<ArrayBuffer> }));
    postMessage({ levels, credit } satisfies MakeAnswer, { transfer: levels.map((l) => l.bytes.buffer) });
  } catch (e) { postMessage({ why: e instanceof Error ? e.message : String(e) } satisfies MakeAnswer); }
});
