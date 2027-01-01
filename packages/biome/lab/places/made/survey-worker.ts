// Works the land of a made place out away from the page, which goes on being drawn meanwhile: a plan comes in, and what
// `layValley` (mountain.ts) makes of it goes back as plain arrays. The page's side of it is in bench.ts.

import type { Plan } from "./compose.ts";
import { type LaidValley, layValley } from "./mountain.ts";

export interface Asked { no: number; plan: Plan }
export type Answered = { no: number; laid: LaidValley; /** How long it took (ms). */ took: number } | { no: number; why: string };

const scope = self as unknown as { onmessage: ((e: MessageEvent<Asked>) => void) | null; postMessage(said: Answered, give?: Transferable[]): void };
scope.onmessage = ({ data: { no, plan } }) => {
  try {
    const from = performance.now(), { stones, ...laid } = layValley(plan), { ground, beyond } = laid;
    // (The mountains are kept here for the next change, so theirs are copied and not given away. Nor can a function go to the page: it makes the stones' collider itself.)
    const give = [laid.heights, laid.ids, laid.field, laid.marks, laid.plants, ...(laid.afar ? [laid.afar.tufts, laid.afar.heads] : []), ground.at, ground.normal, ground.index, beyond.at, beyond.normal, beyond.index].map((a) => a.buffer as ArrayBuffer);
    scope.postMessage({ no, laid: { ...laid, stones: stones && { instances: stones.instances, drawn: stones.drawn } }, took: performance.now() - from }, [...new Set(give)]);
  } catch (fault) { scope.postMessage({ no, why: String(fault instanceof Error ? fault.message : fault) }); }
};
