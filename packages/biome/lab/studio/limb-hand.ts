// A limb chosen by a click on the tree, and what the hand does to it there: cut it, or bend it.

import * as THREE from "three/webgpu";
import { share } from "./edits.ts";
import { type Bend, type Limb, type Work, bentBy, goneOf, turning } from "./limbs.ts";
import type { Wood } from "./make-worker.ts";
import type { StudioView } from "./view.ts";
import { long } from "./words.ts";

interface Table {
  /** The tree that stands there, if it is one and it is the one that is wanted. */
  there(): { limbs: readonly Limb[]; wood: Wood; work: Work } | null;
  cut(name: string): void;
  bend(name: string, to: Bend): void;
}
/** How near to a twig a click has to be (px), where it hits no wood. */
const NEAR = 30;
/** How far the hand bends a limb (degrees). */
const UP = 60, ROUND = 90;

export function createLimbHand(canvas: HTMLCanvasElement, view: StudioView, table: Table) {
  const svg = document.querySelector<SVGSVGElement>("#chosen")!, line = svg.querySelector("path")!, box = document.querySelector<HTMLElement>("#limb")!, name = box.querySelector("b")!, about = box.querySelector("small")!, sliders = box.querySelector<HTMLElement>("div:last-child")!, [up, round] = sliders.querySelectorAll("input"), [cut, bend] = box.querySelectorAll("button");
  let chosen = "", preview: Bend | null = null, of: readonly Limb[] | undefined, asked = { left: true, y: 0 };
  const v = new THREE.Vector3(), toScreen = new THREE.Matrix4();
  /** Where a place falls on the canvas (px), and how far off it is. */
  const lens = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight, { camera } = view;
    camera.updateMatrixWorld();
    toScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    return { scale: h / (2 * Math.tan((camera.fov * Math.PI) / 360)), at: (x: number, y: number, z: number): [number, number, number] => { const far = -v.set(x, y, z).applyMatrix4(camera.matrixWorldInverse).z; v.set(x, y, z).applyMatrix4(toScreen); return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h, far]; } };
  };
  const now = () => { const it = table.there(), i = it ? it.limbs.findIndex((l) => l.name === chosen) : -1; return it && i >= 0 && !goneOf(it.limbs, it.work).has(chosen) ? { ...it, i, l: it.limbs[i] } : null; };

  /** Which limb lies under a click: the wood it hits, the nearest to the eye; or the twig that is nearest by, for a click among the leaves. */
  function under(px: number, py: number): string {
    const it = table.there();
    if (!it) return "";
    const { wood: { x, y, z, radius, parent, of }, limbs } = it, { at, scale } = lens();
    let hit = -1, hitFar = Infinity, close = -1, closest = Infinity;
    for (let i = 0; i < x.length; i++) {
      const p = parent[i];
      if (p < 0) continue;
      const [ax, ay, af] = at(x[p], y[p], z[p]), [bx, by, bf] = at(x[i], y[i], z[i]);
      if (af <= 0 || bf <= 0) continue;
      const dx = bx - ax, dy = by - ay, t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1))), far = af + (bf - af) * t, off = Math.hypot(ax + dx * t - px, ay + dy * t - py), thick = (radius[i] * scale) / far;
      if (thick > 1.5 && off <= thick + 2 && far < hitFar) { hit = i; hitFar = far; }
      const cost = off + 6 * (far - view.camera.near) / view.size().y;
      if (off < NEAR && cost < closest) { close = i; closest = cost; }
    }
    const i = hit >= 0 ? of[hit] : close >= 0 ? of[close] : -1;
    return i >= 0 ? limbs[i].name : "";
  }

  /** The line along the chosen limb's own wood, bent as the hand is about to bend it. */
  function draw(): void {
    const it = chosen ? now() : null;
    svg.toggleAttribute("hidden", !it);
    box.hidden = !it;
    if (!it) return;
    const { wood: { x, y, z, radius, parent, of }, i: own, l, work } = it, { at } = lens(), had = work.bends[l.name] ?? { up: 0, round: 0 }, turn = preview && turning(l.way + had.round, { up: preview.up - had.up, round: preview.round - had.round });
    // (Each piece where the one it grows from has come to, as in limbs.ts: how far out it is, and where it goes.)
    const gone = new Map<number, number>(), to = new Map<number, [number, number, number]>();
    let d = "";
    for (let i = 0; i < x.length; i++) {
      if (of[i] !== own) continue;
      const p = parent[i];
      if (p < 0) continue;
      const v: [number, number, number] = [x[i] - x[p], y[i] - y[p], z[i] - z[p]], far = (gone.get(p) ?? 0) + Math.hypot(...v), from = to.get(p) ?? [x[p], y[p], z[p]], [a, b, c] = turn ? turn(v, 0, bentBy(Math.min(1, far / l.long))) : v, here: [number, number, number] = [from[0] + a, from[1] + b, from[2] + c];
      gone.set(i, far);
      to.set(i, here);
      if (radius[i] < l.thick * 0.1) continue;
      const [ax, ay] = at(...from), [bx, by] = at(...here);
      d += `M${ax.toFixed(1)} ${ay.toFixed(1)}L${bx.toFixed(1)} ${by.toFixed(1)}`;
    }
    line.setAttribute("d", d);
  }
  function choose(to: string, px = 0, py = 0): void {
    chosen = to;
    preview = null;
    const it = now();
    if (it) {
      const { l, work } = it, had = work.bends[to] ?? { up: 0, round: 0 };
      name.textContent = to.replace(/^limb/, "Limb ");
      about.textContent = `${long(l.long)} long, ${share(l.bears)} of the leaves`;
      sliders.hidden = true;
      bend.setAttribute("aria-expanded", "false");
      up.value = String(had.up); round.value = String(had.round);
      tell();
    }
    of = it?.limbs;
    asked = { left: px < canvas.clientWidth / 2, y: py / canvas.clientHeight };
    draw();
    place();
  }
  /** The box, beside the tree on the side that was clicked and clear of the panes: it is the limb that one wants to see. */
  function place(): void {
    if (box.hidden) return;
    const r = canvas.getBoundingClientRect(), pane = innerWidth > 1080 ? 352 : 8;
    box.style.left = `${r.left + (asked.left ? pane : r.width - pane - box.offsetWidth)}px`;
    box.style.top = `${Math.max(r.top + 8, Math.min(r.bottom - 340, r.top + asked.y * r.height - 30))}px`;
  }
  const said = (r: HTMLInputElement, text: string) => { r.style.setProperty("--at", `${((+r.value - +r.min) / (+r.max - +r.min)) * 100}%`); r.previousElementSibling!.textContent = text; };
  const tell = () => { const u = Math.round(+up.value), o = Math.round(+round.value); said(up, u ? `${Math.abs(u)}° ${u > 0 ? "up" : "down"}` : "As it grew"); said(round, o ? `${Math.abs(o)}° ${o > 0 ? "to the right" : "to the left"}` : "As it grew"); };
  Object.assign(up, { min: String(-UP), max: String(UP) });
  Object.assign(round, { min: String(-ROUND), max: String(ROUND) });
  for (const r of [up, round]) {
    r.addEventListener("input", () => { preview = { up: Math.round(+up.value), round: Math.round(+round.value) }; tell(); draw(); });
    r.addEventListener("change", () => { if (now()) table.bend(chosen, { up: Math.round(+up.value), round: Math.round(+round.value) }); });
  }
  bend.addEventListener("click", () => { sliders.hidden = !sliders.hidden; bend.setAttribute("aria-expanded", String(!sliders.hidden)); });
  cut.addEventListener("click", () => { const name = chosen; choose(""); table.cut(name); });

  let down: { x: number; y: number; t: number } | null = null;
  canvas.addEventListener("pointerdown", (e) => { down = e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY, t: performance.now() } : null; });
  canvas.addEventListener("pointerup", (e) => {
    // (A drag walks round the tree: only a press that stays where it is chooses.)
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5 || performance.now() - down.t > 600) return;
    const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    choose(under(x, y), x, y);
  });
  addEventListener("keydown", (e) => { if (e.key === "Escape" && chosen) choose(""); });
  addEventListener("resize", () => { draw(); place(); });
  return {
    draw, choose, under,
    /** Another tree, or the same one changed, stands on the table. */
    stands(): void { preview = null; const it = chosen ? now() : null; if (chosen && it?.limbs !== of) choose(""); else draw(); },
  };
}
