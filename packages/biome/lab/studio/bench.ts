// The studio as a person's own AI app works on it (lab/steer/desk.ts): what stands on the table told in words, and
// pictures of it from any side. The page (lab/studio.ts) shows what is asked for; it is the same to it who asks.

import * as THREE from "three/webgpu";
import type { Bench, From, Picture } from "../steer/desk.ts";
import { type Known, STUDIO_WORDS, type Spot, type StudioState, ageName, apply, hashOf, keyOf, share, sideOf, treeIn } from "./edits.ts";
import { type Limb, goneOf, jointOf } from "./limbs.ts";
import type { MadeLevel, Wood } from "./make-worker.ts";
import type { StudioView } from "./view.ts";
import { LEVELS, dayName, long, thingOf } from "./words.ts";

/** What the page has to give. */
export interface Table {
  now(): StudioState;
  /** Resolves when it stands there, or when the person has asked for something else since. */
  put(state: StudioState): Promise<void>;
  /** Waits until what was asked for stands there, so many seconds at most: whether it does. */
  stands(seconds: number): Promise<boolean>;
  /** For how long it has been in the making (s), if it is. */
  making(): number | null;
  /** What still stands there where the last thing asked for could not be made (null: nothing does); undefined where all is well. */
  stood(): StudioState | null | undefined;
  known: Known;
  levels(): readonly MadeLevel[];
  /** The wood of the tree that stands there. */
  wood(): Wood | undefined;
  view: StudioView;
}
/** An app gives up on a call after a minute: a tree that takes longer is told about as it grows. */
const PATIENCE = 40;
const SIDE = 768, MOST = 140_000, HALF = Math.tan((15 * Math.PI) / 180);

/** A limb's foot, to be looked at from near by. */
export interface Joint { at: readonly [number, number, number]; thick: number; way: number }
const nearBy = ({ thick }: Joint) => Math.max(1.1, 7 * thick) / (2 * HALF);
/** The side a limb's foot is seen best from: not along the limb, and with the fewest twigs, which is where the leaves are, before the eye. */
export function clearSide(joint: Joint, spot: Spot, { x, y, z, radius }: Wood): number {
  const [jx, jy, jz] = joint.at, far = nearBy(joint) * spot.far, h = (spot.high * Math.PI) / 180;
  let best = joint.way + 60, least = Infinity;
  for (const beside of [60, -60, 80, -80, 100, -100, 40, -40, 125, -125]) {
    const a = ((joint.way + beside) * Math.PI) / 180, dx = -Math.sin(a) * Math.cos(h), dy = -Math.sin(h), dz = -Math.cos(a) * Math.cos(h), ex = jx - dx * far, ey = jy - dy * far, ez = jz - dz * far;
    let hidden = Math.abs(Math.abs(beside) - 70) / 90;
    for (let i = 0; i < x.length; i++) {
      if (radius[i] > 0.04) continue;
      const px = x[i] - ex, py = y[i] - ey, pz = z[i] - ez, on = px * dx + py * dy + pz * dz;
      if (on > far * 0.9 || on < -0.3) continue;
      // (A spray is about a hand's length to either side of its twig.)
      const off = Math.hypot(px - dx * on, py - dy * on, pz - dz * on) - 0.3, seen = Math.max(0.15, on);
      if (off < seen * HALF) hidden += Math.min(1, (0.3 / seen) ** 2);
    }
    if (hidden < least) { least = hidden; best = joint.way + beside; }
  }
  return best;
}

/** Where to stand for a spot, and what to look at. `room`: how much wider than it is tall the picture is, and how much more than the thing it holds. */
export function eyeAt(view: StudioView, spot: Spot, joint: Joint | null, room: { aspect: number; more: number }, wood?: Wood): { eye: THREE.Vector3; to: THREE.Vector3 } {
  const { x, y: tall, z } = view.size(), wide = Math.max(x, z), a = ((spot.round ?? (joint && wood ? clearSide(joint, spot, wood) : 330)) * Math.PI) / 180, h = (spot.high * Math.PI) / 180, c = Math.cos(h), s = Math.sin(h), way = new THREE.Vector3(Math.sin(a) * c, s, Math.cos(a) * c);
  const to = joint ? new THREE.Vector3(...joint.at) : view.middle().setY(tall * (0.5 - 0.1 * (room.more - 1)));
  const far = joint ? nearBy(joint) : (Math.max(wide / Math.min(1.25, room.aspect), tall * c + wide * s) / (2 * HALF)) * room.more + (wide * c + tall * s) * 0.3;
  const eye = to.clone().addScaledVector(way, far * spot.far);
  eye.y = Math.max(eye.y, 0.05 * Math.min(1, tall));
  return { eye, to };
}

const SIDES: Readonly<Record<string, Spot>> = { start: { round: 331, high: 6, far: 1 }, front: { round: 0, high: 6, far: 1 }, right: { round: 90, high: 6, far: 1 }, back: { round: 180, high: 6, far: 1 }, left: { round: 270, high: 6, far: 1 }, above: { round: 0, high: 80, far: 1 }, map: { round: 0, high: 88, far: 1 } };
const FROMS = "\"here\", \"front\", \"right\", \"back\", \"left\", \"above\", \"close:limb1\" (where a limb leaves the trunk) or { \"round\": 200, \"high\": 20, \"far\": 0.7 }";

async function jpeg(dots: Uint8ClampedArray<ArrayBuffer>): Promise<Picture> {
  const canvas = new OffscreenCanvas(SIDE, SIDE);
  canvas.getContext("2d")!.putImageData(new ImageData(dots, SIDE, SIDE), 0, 0);
  for (let quality = 0.88; ; quality -= 0.09) {
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality })).arrayBuffer());
    if (bytes.length > MOST * 0.75 && quality > 0.2) continue;
    let text = "";
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return { data: btoa(text), type: "image/jpeg" };
  }
}

/** What is cut and bent, in a line. */
function workTold({ tree }: StudioState, limbs: readonly Limb[]): string {
  const { work } = tree!, gone = [...goneOf(limbs, work)], bends = Object.entries(work.bends).map(([name, { up, round }]) => `${name} ${up} up, ${round} round`);
  return `${gone.length ? ` Off: ${gone.join(", ")}.` : ""}${bends.length ? ` Bent: ${bends.join("; ")}.` : ""}`;
}
/** At most so many limbs are listed: a spruce has sixty. */
const LISTED = 30;
function limbsTold({ tree }: StudioState, limbs: readonly Limb[]): string {
  const { work } = tree!, gone = goneOf(limbs, work), heavy = [...limbs].sort((a, b) => b.bears - a.bears).slice(0, LISTED), listed = limbs.filter((l) => heavy.includes(l) || work.cuts.includes(l.name) || work.bends[l.name]);
  const line = (l: Limb) => {
    const b = work.bends[l.name], done = gone.has(l.name) ? `; ${work.cuts.includes(l.name) ? "cut" : "off, for the clear trunk"}` : b ? `; bent ${b.up} up, ${b.round} round` : "";
    return `${l.name}: ${l.stem ? "a stem from the ground" : `at ${l.high.toFixed(1)} m`}, ${Math.round(l.way)} (${sideOf(l.way)}), rises ${Math.round(l.rises)}, ${l.long.toFixed(1)} m, ${Math.max(1, Math.round(100 * l.thick))} cm, ${share(l.bears)}${done}`;
  };
  return `Its limbs as they grew, from the ground up (name: how high it leaves the trunk, which way it goes in degrees from the tree's front, how many degrees it rises, how long, how thick at its foot, how much of the leaves it bears):\n${listed.map(line).join("\n")}${listed.length < limbs.length ? `\nAnd ${limbs.length - listed.length} smaller ones, up to limb${limbs.length}.` : ""}`;
}

const ABOUT = `This is the studio of Biome Graphics: one tree, plant or rock on a table, which a person is looking at now. You change it for them with edits, and see it in pictures. What stands there is the 3D file itself (.glb): what is seen is what they take home. Taking it home is their own press, on "Model, .glb" or "All levels, .zip".
A tree has to grow: 5 to 40 seconds, when it is another tree or its age or shape changes. All else (cuts, bends, lean, limbs, leaves, the day) is done to the tree that stands there, in a few seconds, so choose the tree, its age and its shape first.
Directions are degrees round the thing from its own front: 0 toward who looks at the front, 90 to their right, 180 away, 270 to their left. Metres and degrees everywhere.
A limb keeps its name whatever is cut or bent. Look at it from two sides before and after you cut or bend.
A tree you have made can stand in a made place: keep it under a name (keep), then \`open\` with page "place", or "back" for the place the person came from. The edit trees there takes that name as its kind.
Pictures can be taken from ${FROMS}.`;

export function createStudioBench(t: Table): Bench<StudioState> {
  /** The last change has had all the patience there is: the picture after it does not wait again. */
  let waited = false;
  /** The tree whose limbs were last listed: after a change to that one they are not listed all over again. */
  let listed = "";
  const jointFor = (state: StudioState, name: string | undefined): Joint | null => {
    const it = name && state.tree ? t.known(keyOf(state)) : undefined, l = it?.limbs.find((k) => k.name === name);
    return it && l ? { at: jointOf(it.tree, it.limbs, state.tree!.work, l), thick: l.thick, way: l.way } : null;
  };
  const spotOf = (from: From): Spot | null | { why: string } => {
    if (typeof from !== "string") { const n = (k: string, usual: number, least: number, most: number) => (Number.isFinite(from[k]) ? Math.min(most, Math.max(least, from[k])) : usual); return { round: n("round", 0, -360, 360), high: n("high", 6, 0, 88), far: n("far", 1, 0.1, 4) }; }
    const said = from.trim().toLowerCase(), close = /^close:?\s*(limb\d+)$/.exec(said);
    if (said === "here") return null;
    if (close) { return jointFor(t.now(), close[1]) ? { high: 8, far: 1, limb: close[1] } : { why: `there is no ${close[1]} here` }; }
    return Object.hasOwn(SIDES, said) ? SIDES[said] : { why: `pictures are taken from ${FROMS}` };
  };
  return {
    page: "studio", words: STUDIO_WORDS, about: ABOUT, state: t.now,
    async show(state) { await t.put(state); waited = t.making() !== null; },
    with: (state, edits) => apply(state, edits, t.known),
    link: (state) => `${location.origin}${location.pathname}${hashOf(state)}`,
    async picture(from) {
      const patience = waited ? 0 : PATIENCE;
      waited = false;
      if (!(await t.stands(patience))) return { why: `it is still growing, ${Math.round(t.making() ?? 0)} seconds so far; look again in a little while` };
      if (t.stood() !== undefined) return { why: "what was asked for last could not be made" };
      const spot = spotOf(from);
      if (spot && "why" in spot) return spot;
      return jpeg(await t.view.photo(SIDE, spot ? eyeAt(t.view, spot, jointFor(t.now(), spot.limb), { aspect: 1, more: 1 }, t.wood()) : undefined));
    },
    // (A step is about the thing: trees kept or taken off the shelf since then stay as they are now, unless it was about them.)
    back: ({ before, after }) => (JSON.stringify(before.shelf ?? []) === JSON.stringify(after.shelf ?? []) ? { ...before, shelf: t.now().shelf } : before),
    tell(near) {
      const s = t.now(), thing = thingOf(s.kind, s.id)!, { x, y, z } = t.view.size(), making = t.making(), { sun, wind, as, person } = s.look, levels = t.levels(), told = [`On the table: ${thing.name}${thing.latin ? ` (${thing.latin})` : ""}, a ${s.kind}, number ${s.seed}.`];
      const still = t.stood();
      if (still !== undefined) told.push(`IT COULD NOT BE MADE. ${still ? `What still stands there is ${thingOf(still.kind, still.id)!.name}, number ${still.seed}, as it was before.` : "Nothing stands there."} Take the last change back, or ask for something else. What follows is what was asked for.`);
      else if (making !== null) told.push(`It is still being made, ${Math.round(making)} seconds so far; a tree takes 5 to 40 to grow. What follows is what was asked for; look again in a little while.`);
      else if (levels.length) told.push(`It stands ${long(y)} tall, ${s.kind === "tree" ? `and from tip to tip ${long(x)} wide as seen from the front and ${long(z)} from front to back` : `and ${long(Math.max(x, z))} across`}. Level of detail: ${LEVELS[s.kind][levels[Math.min(s.level, levels.length - 1)].level]}, ${levels[Math.min(s.level, levels.length - 1)].triangles.toLocaleString("en")} triangles.`);
      if (s.kind !== "rock") told.push(`Day ${s.day} of the year (${dayName(s.day)}).`);
      if (s.tree) {
        const { age, shape, work: { lean, toward, rise, droop, gnarled, leaves, clear } } = s.tree;
        told.push(`Age ${age} (${ageName(age).toLowerCase()}). Before anything was cut or bent it had grown to ${long(shape.height)} tall, ${long(2 * shape.crownRadius)} across, lowest branches at ${long(shape.crownBase)}, habit ${shape.ideal}.`);
        told.push(`Lean ${lean}${lean ? ` toward ${toward} (${sideOf(toward)})` : ""}, limbs: rise ${rise}, droop ${droop}, gnarled ${gnarled}. Leaves ${leaves}.${clear ? ` Trunk clear to ${clear} m.` : ""}`);
      } else told.push(`Size ${s.size}.${s.kind === "rock" ? ` Moss ${s.moss}, lichen ${s.lichen}, its pictures ${s.texture} points a side.` : ""}`);
      told.push(`Looked at as ${as}, sun ${sun.high} high from ${sun.from} (${sideOf(sun.from)})${s.kind === "rock" ? "" : `, wind ${wind}`}${person ? ", a person beside it" : ""}.`);
      if (s.shelf?.length) told.push(`Kept trees of the person's: ${s.shelf.map((k) => { const tree = treeIn(k.recipe); return `${k.name}${tree ? ` (${tree.id.toLowerCase()}, grown to ${long(tree.tree!.shape.height)})` : ""}`; }).join(", ")}.`);
      const it = s.tree ? t.known(keyOf(s)) : undefined;
      if (it) { const key = keyOf(s); told.push("", near > 0 || key !== listed ? limbsTold(s, it.limbs) : `Its limbs have the names they had (look lists them).${workTold(s, it.limbs)}`); listed = key; }
      return told.join("\n");
    },
  };
}
