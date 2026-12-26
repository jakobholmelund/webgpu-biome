// A tree of the grove as .glb files, made beside the page so that the walk goes on (webgpu-trees, docs/EXPORT.md).

import { ALL_SPECIES, type CookedTreesPack, exportTreeGlb } from "webgpu-trees";
import { openPack } from "../places/pack.ts";
import { LEAVES, SCANS, SHAPES } from "./layout.ts";

export interface TakeOrder { pack: string[]; shape: number; date: number; name: string }
export interface TakenLevel { triangles: number; bytes: Uint8Array<ArrayBuffer> }

let pack: Promise<CookedTreesPack> | null = null;
const make = async ({ pack: from, shape, date, name }: TakeOrder): Promise<TakenLevel[]> => {
  pack ??= openPack("the grove's trees", from);
  const { grown, speciesName } = (await pack).variants[shape];
  const row = ALL_SPECIES.find((s) => s.name === speciesName)!, looks = SCANS.looks as Readonly<Record<string, object>>;
  if (SHAPES[shape].height !== grown.size.height) throw new Error(`shape ${shape} is not the one asked for`);
  const tree = await exportTreeGlb(grown, LEAVES[speciesName] ? { ...row, leafColor: LEAVES[speciesName] } : row, { name, day: date, look: looks[speciesName] });
  return tree.levels.map(({ triangles }, i) => ({ triangles, bytes: tree.file(i) as Uint8Array<ArrayBuffer> }));
};

self.onmessage = async (e: MessageEvent<TakeOrder>) => {
  try {
    const levels = await make(e.data);
    (self as unknown as Worker).postMessage({ levels }, levels.map((l) => l.bytes.buffer));
  } catch (why) {
    pack = null;
    (self as unknown as Worker).postMessage({ why: String(why) });
  }
};
