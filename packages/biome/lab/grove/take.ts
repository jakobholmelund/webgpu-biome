// Click a tree of the grove to see what it is and take it home as .glb files, for Blender, Godot, Unity or Unreal.

import * as THREE from "three/webgpu";
import { pageAt } from "../links.ts";
import { SHAPES, SPECIES, heightAt, type plant } from "./layout.ts";
import type { TakeOrder, TakenLevel } from "./take-worker.ts";

type Stand = ReturnType<typeof plant>;
const LEVELS = ["Close", "Middle", "Far", "Billboard"];

/** The tree of `stand` that a ray meets first, by its trunk or its crown (an ellipsoid), or null. */
export function treeAlong(stand: Stand, from: { x: number; y: number; z: number }, way: { x: number; y: number; z: number }): number | null {
  let best = Infinity, which: number | null = null;
  for (const [i, t] of stand.entries()) {
    const s = SHAPES[t.shape], k = t.scale, foot = heightAt(t.x, t.z), x = from.x - t.x, z = from.z - t.z;
    // The trunk, a post a little stouter than it is.
    const r = s.trunkRadius * k + 0.15, a = way.x ** 2 + way.z ** 2, b = x * way.x + z * way.z, d = b * b - a * (x * x + z * z - r * r);
    if (d > 0 && a > 1e-9) {
      const at = (-b - Math.sqrt(d)) / a, y = from.y + way.y * at - foot;
      if (at > 0 && at < best && y > -0.3 && y < (s.crownBase + 1) * k) { best = at; which = i; }
    }
    // The crown: only from outside it, or whoever stands under an oak could click nothing else.
    const half = ((s.height - s.crownBase) / 2) * k, wide = s.crownRadius * k, mid = foot + ((s.height + s.crownBase) / 2) * k;
    const p = [x / wide, (from.y - mid) / half, z / wide], q = [way.x / wide, way.y / half, way.z / wide];
    const A = q[0] ** 2 + q[1] ** 2 + q[2] ** 2, B = p[0] * q[0] + p[1] * q[1] + p[2] * q[2], C = p[0] ** 2 + p[1] ** 2 + p[2] ** 2 - 1, D = B * B - A * C;
    if (C > 0 && D > 0) { const at = (-B - Math.sqrt(D)) / A; if (at > 0 && at < best) { best = at; which = i; } }
  }
  return which;
}

export function createTake(o: { stand: Stand; pack: string[]; date: () => number; card: HTMLElement; mark: HTMLElement }) {
  const title = o.card.querySelector<HTMLElement>("h2")!, about = o.card.querySelector<HTMLElement>("p")!, make = o.card.querySelector<HTMLButtonElement>("#make")!, files = o.card.querySelector<HTMLElement>("ul")!, studio = o.card.querySelector<HTMLAnchorElement>("#studio")!, close = o.card.querySelector<HTMLButtonElement>("#close")!;
  const place = new THREE.Vector3(), links: string[] = [];
  let chosen: number | null = null, worker: Worker | null = null, asked = 0;
  const clear = () => { files.replaceChildren(); for (const l of links.splice(0)) URL.revokeObjectURL(l); };
  const show = (i: number | null) => {
    chosen = i;
    asked++;
    clear();
    o.card.hidden = o.mark.hidden = i === null;
    if (i === null) return;
    const t = o.stand[i], s = SHAPES[t.shape];
    title.textContent = SPECIES[s.species];
    // (The studio grows a tree of the kind anew, to whatever size is asked.)
    studio.href = `${pageAt("studio")}#tree/${encodeURIComponent(SPECIES[s.species])}`;
    about.textContent = `${(s.height * t.scale).toFixed(0)} m tall, ${(2 * s.crownRadius * t.scale).toFixed(0)} m across`;
    make.hidden = false;
    make.disabled = false;
    make.textContent = "Take it as .glb";
  };
  close.addEventListener("click", () => show(null));
  make.addEventListener("click", () => {
    if (chosen === null) return;
    const s = SHAPES[o.stand[chosen].shape], name = SPECIES[s.species].replace(/\s+/g, "_"), mine = ++asked, began = performance.now();
    make.disabled = true;
    make.textContent = "Making it. Walk on meanwhile";
    worker ??= new Worker(new URL("./take-worker.ts", import.meta.url), { type: "module" });
    const failed = (why: unknown) => { console.warn(why); worker?.terminate(); worker = null; if (mine === asked) { make.disabled = false; make.textContent = "It did not work. Try again"; } };
    worker.onerror = (e) => failed(e.message);
    worker.onmessage = (e: MessageEvent<{ levels?: TakenLevel[]; why?: string }>) => {
      if (mine !== asked) return;
      if (!e.data.levels) return failed(e.data.why);
      make.hidden = true;
      about.textContent = "In metres, foot at the origin. Each file has pictures of its own: let it keep them.";
      o.card.dataset.took = ((performance.now() - began) / 1000).toFixed(1);
      e.data.levels.forEach(({ triangles, bytes }, i) => {
        const link = document.createElement("a"), row = document.createElement("li"), what = document.createElement("span");
        link.href = links[links.push(URL.createObjectURL(new Blob([bytes], { type: "model/gltf-binary" }))) - 1];
        link.download = `${name}${i ? `_LOD${i}` : ""}.glb`;
        link.textContent = LEVELS[i] ?? `Level ${i}`;
        what.textContent = `${triangles.toLocaleString("en")} triangles, ${(bytes.length / 1e6).toFixed(1)} MB`;
        link.append(what);
        row.append(link);
        files.append(row);
      });
      files.querySelector("a")?.focus({ preventScroll: true });
    };
    worker.postMessage({ pack: o.pack, shape: o.stand[chosen].shape, date: o.date(), name } satisfies TakeOrder);
  });
  return {
    /** Choose what stands under a place in the picture (-1..1 each way): a tree, or nothing. */
    pick(camera: THREE.PerspectiveCamera, x: number, y: number) {
      const way = new THREE.Vector3(x, y, 0.5).unproject(camera).sub(camera.position).normalize();
      show(treeAlong(o.stand, camera.position, way));
    },
    show,
    /** Once a frame: keep the mark on the tree's trunk. */
    update(camera: THREE.PerspectiveCamera) {
      if (chosen === null) return;
      const t = o.stand[chosen], s = SHAPES[t.shape];
      place.set(t.x, heightAt(t.x, t.z) + Math.min(1.6, s.crownBase * t.scale), t.z).project(camera);
      const seen = place.z < 1 && Math.abs(place.x) < 1 && Math.abs(place.y) < 1;
      o.mark.style.opacity = seen ? "1" : "0";
      if (seen) o.mark.style.transform = `translate(${((place.x + 1) / 2) * innerWidth}px, ${((1 - place.y) / 2) * innerHeight}px)`;
    },
    dispose() { clear(); worker?.terminate(); },
  };
}
