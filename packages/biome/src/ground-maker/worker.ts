// Makes grounds off the page's thread: one order at a time, a breath between its steps to hear that it is no longer wanted.
// It loads the maker and nothing else: no three.js.

import { growGround, type MakeOptions } from "./make.ts";
import { groundFromPhoto, type PhotoOptions } from "./photo.ts";
import { fetchPictures, pictureOf, type GroundPictureUrls } from "./pictures.ts";
import type { GroundScan } from "./finish.ts";
import type { GroundRecipe } from "./recipe.ts";

export type GroundOrder = { id: number } & ({ recipe: GroundRecipe; urls: GroundPictureUrls; options: MakeOptions } | { photo: Blob; options: PhotoOptions });
export type ToGroundWorker = GroundOrder | { drop: number };
export type FromGroundWorker = { id: number; far: number } | { id: number; scan: GroundScan } | { id: number; why: string };

const scope = self as unknown as { onmessage: ((e: MessageEvent<ToGroundWorker>) => void) | null; postMessage(message: FromGroundWorker, transfer?: Transferable[]): void };
const dropped = new Set<number>(), turn = new MessageChannel();
let resume: (() => void) | null = null;
turn.port1.onmessage = () => resume?.();
/** Lets the page's messages in. (A message of its own, not a timer: those are held back.) */
const breath = () => new Promise<void>((done) => { resume = done; turn.port2.postMessage(0); });

let last: Promise<void> = Promise.resolve();
scope.onmessage = ({ data }) => {
  if ("drop" in data) { dropped.add(data.drop); return; }
  last = last.then(() => serve(data));
};

async function serve(order: GroundOrder): Promise<void> {
  const { id } = order;
  try {
    let scan: GroundScan;
    if ("photo" in order) scan = groundFromPhoto(await pictureOf(order.photo), order.options);
    else {
      const steps = growGround(order.recipe, await fetchPictures(order.urls), order.options);
      let told = 0;
      for (;;) {
        await breath();
        if (dropped.has(id)) throw new Error("dropped");
        const at = steps.next();
        if (at.done) { scan = at.value; break; }
        if (at.value - told > 0.02) scope.postMessage({ id, far: (told = at.value) });
      }
    }
    scope.postMessage({ id, scan }, [scan.color, scan.normal, scan.height, scan.roughness, scan.open, scan.kind].map((a) => a.buffer as ArrayBuffer));
  } catch (e) {
    scope.postMessage({ id, why: e instanceof Error ? e.message : String(e) });
  }
  dropped.delete(id);
}
