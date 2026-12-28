// Makes what the studio's page is asked for, off the page: a tree grown and dressed, a plant, a rock with its moss, each
// as the `.glb` files it is taken away as.

import { PLAIN_FLORA_SPECIES } from "webgpu-flora";
import { type GrownTree, exportTreeGlb, growCambiumTree } from "webgpu-trees";
import { type Taken, plantGlb, rockGlb } from "../../src/take/index.ts";
import { openPack } from "../places/pack.ts";
import { LEAVES } from "./wood.ts";
import { ROCKS, TREES } from "./words.ts";

export interface TreeShape { height: number; crownRadius: number; crownBase: number; /** 1 as its kind stands at its best, 0 as chance has it. */ ideal: number }
export type MakeOrder = { name: string } & (
  | { kind: "tree"; id: string; seed: number; shape: TreeShape; day: number; /** Where the one that was grown beforehand lies. */ pack: string[] }
  | { kind: "plant"; id: string; seed: number; size: number; day: number }
  | { kind: "rock"; id: string; seed: number; size: number; moss: number; lichen: number; texture: number }
);
export interface MadeLevel { name: string; /** Which of its kind's levels it is (words.ts, `LEVELS`), as in its file's name. */ level: number; triangles: number; vertices: number; bytes: Uint8Array<ArrayBuffer> }
export type MakeAnswer = { levels: MadeLevel[]; credit?: string } | { why: string } | { growing: true };

const grown = new Map<string, GrownTree>();

async function make(o: MakeOrder): Promise<{ taken: Taken; credit?: string }> {
  if (o.kind === "plant") return { taken: await plantGlb(PLAIN_FLORA_SPECIES.find((s) => s.id === o.id)!, { name: o.name, seed: o.seed, size: o.size, day: o.day }) };
  if (o.kind === "rock") {
    const asset = ROCKS.find((a) => a.name === o.id)!;
    return { taken: await rockGlb(asset, { name: o.name, seed: o.seed, size: o.size, moss: o.moss, lichen: o.lichen, texture: o.texture }), credit: asset.credit };
  }
  const kind = TREES.find((s) => s.name === o.id)!, species = LEAVES[o.id] ? { ...kind, leafColor: LEAVES[o.id] } : kind, { height, crownRadius, crownBase, ideal } = o.shape, key = [o.id, o.seed, height, crownRadius, crownBase, ideal].join("/");
  let tree = grown.get(key);
  // (One of each kind lies grown beforehand, `tools/cook-grove.mjs --place studio`: without its file, or for any other, it is grown here.)
  if (!tree && o.seed === 1 && ideal === 1 && height === species.height && crownRadius === species.crownRadius && crownBase === species.crownBase) tree = (await openPack(o.id, o.pack).catch(() => null))?.variants[0]?.grown;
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

/** Whether two levels are one shape: as many corners, and the same numbers in what follows their files' lists. */
function sameShape(a: MadeLevel, b: MadeLevel): boolean {
  if (a.triangles !== b.triangles || a.vertices !== b.vertices) return false;
  // (A `.glb` is twelve bytes, then its list with its length before it, then all its numbers and pictures.)
  const [p, q] = [a, b].map(({ bytes }) => bytes.subarray(20 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(12, true)));
  return p.length === q.length && p.every((v, i) => v === q[i]);
}

addEventListener("message", async ({ data }: MessageEvent<MakeOrder>) => {
  try {
    const { taken, credit } = await make(data), all = taken.levels.map((l, level): MadeLevel => ({ name: l.name, level, triangles: l.triangles, vertices: l.vertices, bytes: taken.file(level) as Uint8Array<ArrayBuffer> }));
    // (A small bush has so little in its middle level that the far one is the same again: it is left out.)
    const levels = all.filter((l, i) => i === 0 || !sameShape(l, all[i - 1]));
    postMessage({ levels, credit } satisfies MakeAnswer, { transfer: levels.map((l) => l.bytes.buffer) });
  } catch (e) { postMessage({ why: e instanceof Error ? e.message : String(e) } satisfies MakeAnswer); }
});
