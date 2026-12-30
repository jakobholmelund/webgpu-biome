import type { GrownTree } from "../tree.ts";
import { leafy, onlySprays } from "./ideal.ts";
import { keepWood } from "./prune.ts";

// A tuft by itself: a few sprays at the end of a thin bare twig, with sky or grass round them from most sides. On the lowest
// bough of a young birch they seem to float over the ground, as from a little way off the twig is hardly seen.

/** The level sides a tree is looked at from, over half a turn (from behind the picture is the same), and how fine the pictures are (m). */
const SIDES = 8, FINE = 0.1;
/** So many places along a spray are its leaves. */
const ALONG = 6;
/** A tuft has no more sprays than this share of its tree's, and no more than that. */
const FEW_SHARE = 0.04, FEW = 45;
/** Leaves stand by themselves with none of the crown's within so many dots of them in the picture; wood is bare with none within so many. */
const APART = 2, BARE = 1;
/** A tuft is lone where this much of its leaves stand by themselves, and so much bare wood on the way to it is seen (m), on the mean of all sides; with so much bare wood, less of it will do. */
const LONE = 0.5, LONE_WOOD = 0.2, LONE_FAR = 0.4, FAR_WOOD = 1;
/** And any wood is a bare rod or hoop that is seen for so far (m, on the mean of all sides) with fewer sprays than so many a metre at its end: what is left of a bough whose tuft went, too. */
const ROD = 0.8, ROD_BEARS = 8;
/** A wisp at the crown's edge has no more sprays than this. On so many of the sides this much of it stands by itself, so many dots off; one that falls steeper than this hangs, as a birch's shoots do. */
const WISP = 8, WISP_SIDES = 2, WISP_ALONE = 0.75, WISP_APART = 3, WISP_FALL = -0.4;
/** How often it is looked for: what stood by one that went may be the next. */
const ROUNDS = 8;

/** The dots within `r` of one, as steps in a picture `wide` dots wide. */
const within = (r: number, wide: number): number[] => {
  const out: number[] = [];
  for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) if (a * a + b * b <= r * r + 1) out.push(a + b * wide);
  return out;
};

/** The tree without its tufts by themselves: each goes whole, with the twig that bears nothing else. The rest of the tree is not touched. */
export function withoutLoneTufts(tree: GrownTree): GrownTree {
  for (let round = 0; round < ROUNDS; round++) {
    const heads = loneTufts(tree);
    if (!heads.length) break;
    const { skeleton: s } = tree, t = tree.cambium!.twigs, keep = new Uint8Array(s.count).fill(1), bore = leafy(s, t.nodeIndex);
    for (const i of heads) keep[i] = 0;
    // (Parents come first. A bough that has lost all it bore goes too.)
    for (let i = 1; i < s.count; i++) if (s.parent[i] >= 0 && !keep[s.parent[i]]) keep[i] = 0;
    const bears = leafy(s, t.nodeIndex.subarray(0, t.count).filter((i) => keep[i]));
    for (let i = 1; i < s.count; i++) if (s.parent[i] >= 0 && (!keep[s.parent[i]] || (s.order[i] && bore[i] && !bears[i]))) keep[i] = 0;
    const stay = Array.from({ length: t.count }, (_, k) => k).filter((k) => keep[t.nodeIndex[k]]);
    tree = keepWood(onlySprays(tree, stay), keep);
  }
  return tree;
}

/** The nodes the lone tufts of a tree begin at, none on the way to another. */
function loneTufts({ skeleton: s, cambium }: GrownTree): number[] {
  const t = cambium!.twigs, few = Math.min(FEW, FEW_SHARE * t.count), bears = new Int32Array(s.count), here = new Int32Array(s.count), next = new Int32Array(s.count).fill(-1);
  for (let k = 0; k < t.count; k++) here[t.nodeIndex[k]]++;
  for (let i = s.count - 1; i >= 0; i--) {
    bears[i] += here[i];
    const p = s.parent[i];
    if (p < 0) continue;
    bears[p] += bears[i];
    if (bears[i] && (next[p] < 0 || bears[i] > bears[next[p]])) next[p] = i;
  }
  // Each side twig that bears few, where it leaves wood that bears more, with the wood out to its first leaves.
  const ways = new Map<number, { points: number[][]; piece: number[]; falls: number }>();
  for (let i = 1; i < s.count; i++) {
    const p = s.parent[i];
    if (p < 0 || !s.order[i] || !bears[i] || bears[i] > few || (s.order[p] && bears[p] === bears[i])) continue;
    const points: number[][] = [], piece: number[] = [];
    let long = 0, j = i;
    for (;;) {
      const q = s.parent[j], l = Math.hypot(s.x[j] - s.x[q], s.y[j] - s.y[q], s.z[j] - s.z[q]), n = Math.ceil(l / FINE);
      for (let e = 0; e < n; e++) {
        const f = (e + 0.5) / n;
        points.push([s.x[q] + f * (s.x[j] - s.x[q]), s.y[q] + f * (s.y[j] - s.y[q]), s.z[q] + f * (s.z[j] - s.z[q])]);
        piece.push(l / n);
      }
      long += l;
      if (here[j] || next[j] < 0) break;
      j = next[j];
    }
    if (long > LONE_WOOD) ways.set(i, { points, piece, falls: (s.y[j] - s.y[p]) / long });
  }
  if (!ways.size) return [];
  // The pictures: how many leaves are on each dot.
  let far = 1, low = Infinity, high = -Infinity;
  for (let k = 0; k < t.count; k++) {
    far = Math.max(far, Math.hypot(t.x[k], t.z[k]) + t.scale[k]);
    low = Math.min(low, t.y[k] - t.scale[k]);
    high = Math.max(high, t.y[k] + t.scale[k]);
  }
  for (let i = 0; i < s.count; i++) if (bears[i]) [far, low, high] = [Math.max(far, Math.hypot(s.x[i], s.z[i])), Math.min(low, s.y[i]), Math.max(high, s.y[i])];
  const edge = WISP_APART + 1, wide = 2 * (Math.ceil(far / FINE) + edge) + 1, tall = Math.ceil((high - low) / FINE) + 2 * edge + 1, size = wide * tall;
  const over = new Uint16Array(SIDES * size), cos = Array.from({ length: SIDES }, (_, v) => Math.cos((Math.PI * v) / SIDES)), sin = cos.map((_, v) => Math.sin((Math.PI * v) / SIDES));
  const dot = (v: number, x: number, y: number, z: number): number => v * size + (Math.floor((y - low) / FINE) + edge) * wide + Math.round((x * cos[v] + z * sin[v]) / FINE) + (wide >> 1);
  const dots = new Int32Array(SIDES * ALONG * t.count);
  for (let k = 0; k < t.count; k++) for (let a = 0; a < ALONG; a++) {
    const f = ((a + 0.5) / ALONG) * t.scale[k], x = t.x[k] + f * t.dx[k], y = t.y[k] + f * t.dy[k], z = t.z[k] + f * t.dz[k];
    for (let v = 0; v < SIDES; v++) over[(dots[(v * t.count + k) * ALONG + a] = dot(v, x, y, z))]++;
  }
  const on: number[][] = Array.from({ length: s.count }, () => []), kids: number[][] = Array.from({ length: s.count }, () => []);
  for (let k = 0; k < t.count; k++) on[t.nodeIndex[k]].push(k);
  for (let i = 1; i < s.count; i++) if (s.parent[i] >= 0) kids[s.parent[i]].push(i);
  const apart = within(APART, wide), off = within(WISP_APART, wide), bare = within(BARE, wide), clearOf = (d: number, steps: number[]): boolean => {
    for (const e of steps) if (over[d + e]) return false;
    return true;
  };
  const found: { head: number; alone: number }[] = [];
  for (const [head, { points, piece, falls }] of ways) {
    const own: number[] = [], go = [head];
    for (const j of go) { own.push(...on[j]); go.push(...kids[j]); }
    let alone = 0, wood = 0, wisp = 0;
    for (let v = 0; v < SIDES; v++) {
      let seen = 0, clear = 0, wideOff = 0;
      for (let i = 0; i < points.length; i++) if (clearOf(dot(v, points[i][0], points[i][1], points[i][2]), bare)) seen += piece[i];
      // (Its own leaves out of the picture, and in again.)
      for (const k of own) for (let a = 0; a < ALONG; a++) over[dots[(v * t.count + k) * ALONG + a]]--;
      for (const k of own) for (let a = 0; a < ALONG; a++) {
        const d = dots[(v * t.count + k) * ALONG + a];
        if (!clearOf(d, apart)) continue;
        clear++;
        if (own.length <= WISP && clearOf(d, off)) wideOff++;
      }
      for (const k of own) for (let a = 0; a < ALONG; a++) over[dots[(v * t.count + k) * ALONG + a]]++;
      const all = own.length * ALONG;
      alone += clear / all / SIDES;
      wood += seen / SIDES;
      if (own.length <= WISP && falls > WISP_FALL && wideOff > WISP_ALONE * all) wisp++;
    }
    if ((alone > LONE && wood > LONE_WOOD) || (alone > LONE_FAR && wood > FAR_WOOD) || (wood > ROD && own.length < ROD_BEARS * wood) || wisp >= WISP_SIDES) found.push({ head, alone });
  }
  // (Of a bough and a twig of it, what stands more by itself goes, and the other is looked at again without it.)
  found.sort((a, b) => b.alone - a.alone || a.head - b.head);
  const goes: number[] = [], way = new Uint8Array(s.count), gone = new Uint8Array(s.count);
  for (const { head } of found) {
    let i = head;
    while (i >= 0 && !gone[i]) i = s.parent[i];
    if (i >= 0 || way[head]) continue;
    goes.push(head);
    gone[head] = 1;
    for (let j = head; j >= 0 && !way[j]; j = s.parent[j]) way[j] = 1;
  }
  return goes;
}
