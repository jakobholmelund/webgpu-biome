// Makes what the studio's page is asked for, off the page: a tree grown and dressed, a plant, a rock with its moss, each
// as the `.glb` files it is taken away as.

import { PLAIN_FLORA_SPECIES } from "webgpu-flora";
import { type GrownTree, exportTreeGlb } from "webgpu-trees";
import { type Taken, plantGlb, rockGlb } from "../../src/take/index.ts";
import { type TreeShape, growKey } from "./edits.ts";
import { growTree, kindOf } from "./grow.ts";
import { type Work, limbsOf, worked } from "./limbs.ts";
import { ROCKS } from "./words.ts";

export type MakeOrder = { name: string } & (
  | { kind: "tree"; id: string; seed: number; shape: TreeShape; day: number; /** What is done to it once it stands (limbs.ts). */ work: Work; /** It as it was grown, where the page has it still. */ tree?: GrownTree; /** Where the one that was grown beforehand lies. */ pack: string[] }
  | { kind: "plant"; id: string; seed: number; size: number; day: number }
  | { kind: "rock"; id: string; seed: number; size: number; moss: number; lichen: number; texture: number }
);
export interface MadeLevel { name: string; /** Which of its kind's levels it is (words.ts, `LEVELS`), as in its file's name. */ level: number; triangles: number; vertices: number; bytes: Uint8Array<ArrayBuffer> }
/** A tree's wood as it stands on the table: each piece's place, how thick it is, what it grows from, and which limb it is of (its place in `limbsOf`; -1 none). */
export interface Wood { x: Float32Array; y: Float32Array; z: Float32Array; radius: Float32Array; parent: Int32Array; of: Int16Array }
/** `grown`: a tree has grown, and is dressed next; the page keeps it for whichever worker comes after this one. */
export type MakeAnswer = { levels: MadeLevel[]; credit?: string; wood?: Wood } | { why: string } | { growing: true } | { grown: GrownTree; key: string };

const grown = new Map<string, GrownTree>();

async function make(o: MakeOrder): Promise<{ taken: Taken; credit?: string; wood?: Wood }> {
  if (o.kind === "plant") return { taken: await plantGlb(PLAIN_FLORA_SPECIES.find((s) => s.id === o.id)!, { name: o.name, seed: o.seed, size: o.size, day: o.day }) };
  if (o.kind === "rock") {
    const asset = ROCKS.find((a) => a.name === o.id)!;
    return { taken: await rockGlb(asset, { name: o.name, seed: o.seed, size: o.size, moss: o.moss, lichen: o.lichen, texture: o.texture }), credit: asset.credit };
  }
  const species = kindOf(o.id), key = growKey(o.id, o.seed, o.shape);
  let tree = grown.get(key) ?? o.tree;
  if (!tree) {
    tree = await growTree(o, () => postMessage({ growing: true } satisfies MakeAnswer));
    postMessage({ grown: tree, key } satisfies MakeAnswer);
  }
  grown.delete(key);
  grown.set(key, tree);
  if (grown.size > 6) grown.delete(grown.keys().next().value!);
  const { tree: stands, of } = worked(tree, limbsOf(tree), o.work), { x, y, z, radius, parent } = stands.skeleton;
  return { taken: await exportTreeGlb(stands, species, { name: o.name, day: o.day }), wood: { x, y, z, radius, parent, of } };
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
    const { taken, credit, wood } = await make(data), all = taken.levels.map((l, level): MadeLevel => ({ name: l.name, level, triangles: l.triangles, vertices: l.vertices, bytes: taken.file(level) as Uint8Array<ArrayBuffer> }));
    // (A small bush has so little in its middle level that the far one is the same again: it is left out.)
    const levels = all.filter((l, i) => i === 0 || !sameShape(l, all[i - 1]));
    postMessage({ levels, credit, wood } satisfies MakeAnswer, { transfer: levels.map((l) => l.bytes.buffer) });
  } catch (e) { postMessage({ why: e instanceof Error ? e.message : String(e) } satisfies MakeAnswer); }
});
