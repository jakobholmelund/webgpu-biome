// Where the shaders stand each plant, and which they keep when a square is thinned: the graphics card's
// half of what rank.ts does in plain numbers. Both halves are kept in step: `probePlacement` runs this
// half on the card for a set of plants and hands back what it worked out, for the lab's check against
// rank.ts (`checkPlacement`).

import * as THREE from "three/webgpu";
import { Fn, dot, float, floor, fract, instanceIndex, int, mod, storage, uniform, uniformArray, vec2, vec3, vec4 } from "three/tsl";
import { RANK_SIDE, grassRanks } from "./rank.ts";

type Vec2 = THREE.Node<"vec2">;
type Float = THREE.Node<"float">;

/** After Dave Hoskins' hash12: even on whole-numbered cells, where a sine hash stands plants in rows. (Its twin: `hashCell` in rank.ts.) */
const hashCellBody = ([pIn]: [Vec2]) => {
  const p3 = fract(vec3(pIn.x, pIn.y, pIn.x).mul(0.1031)).toVar();
  p3.addAssign(dot(p3, vec3(p3.y, p3.z, p3.x).add(33.33)));
  return fract(p3.x.add(p3.y).mul(p3.z));
};
export const hashCell = Fn(
  hashCellBody,
  // (A function of the shader's own, not written out again wherever it is asked: a compute pass asks it some ninety times.)
  { name: "grassHashCell", type: "float", inputs: [{ name: "p", type: "vec2" }] },
);
/**
 * `hashCell` written out where it is asked, for the plants' places: there the compiler works the hash out together
 * with the sum it is of (`placeInSquare`), and its rounding is the plants' places to the last bit.
 */
export const hashCellInline = Fn(hashCellBody);

/**
 * The rank matrix (rank.ts `grassRanks`) where the shaders read it, four ranks to an entry of a uniform
 * array (16 KB): not a storage buffer, of which a shader stage is sure of only eight. One to a grass.
 */
export function rankStore() {
  const r = grassRanks();
  const packed = Array.from({ length: r.length / 4 }, (_, i) => new THREE.Vector4(r[i * 4], r[i * 4 + 1], r[i * 4 + 2], r[i * 4 + 3]));
  const node = uniformArray(packed, "vec4");
  return {
    /** A cell's rank, 0..1 (cells counted from anywhere, below nothing too). (Its twin: `rankOf`.) */
    rankOf(cell: Vec2): Float {
      const at = cell.sub(floor(cell.div(RANK_SIDE)).mul(RANK_SIDE));
      const i = at.y.mul(RANK_SIDE).add(at.x);
      const four = node.element(int(floor(i.div(4)))) as unknown as THREE.Node<"vec4">;
      const which = i.sub(floor(i.div(4)).mul(4));
      return which.lessThan(0.5).select(four.x, which.lessThan(1.5).select(four.y, which.lessThan(2.5).select(four.z, four.w))) as unknown as Float;
    },
    dispose() {},
  };
}

/**
 * Where a square's plant `idx` grows: its cell, counted from the square's corner about `focus`, and
 * scattered within it by its cell's hash. A fine square hashes its cell within a repeat of 1024 cells: the
 * hash loses its evenness on large cell numbers, and the leaves fall into rows. (Its twin: `finePlace`.)
 *
 * `count` and `spacing` are numbers, or a square's row of a uniform table where squares share a shader. A tuft
 * square's second hash is of its cell plus 31.7, which a shader compiler is free to work out as the cell counted
 * from the corner plus (31.7 less half the count), folding the two numbers into one, and which with a number for
 * the count it does: given from a table, that sum is `tuftShift`, worked out once as the compiler did, and added
 * in one step, so the cells come out as they always have, to the last bit (a hash makes a bit's difference a
 * plant's).
 */
export function placeInSquare(idx: THREE.Node<"uint"> | Float, count: number | Float, spacing: number | Float, focus: Vec2, fine: boolean, tuftShift?: Float) {
  const countNode = typeof count === "number" ? float(count) : count;
  const gx = float(mod(float(idx), countNode));
  const gz = floor(float(idx).div(countNode));
  const fromCorner = floor(focus.div(spacing)).add(vec2(gx, gz));
  const cell = fromCorner.sub(typeof count === "number" ? count * 0.5 : count.mul(0.5));
  const hcell = fine ? mod(cell, float(1024)) : cell;
  const r0 = hashCellInline(hcell);
  const r1 = hashCellInline(!fine && tuftShift ? fromCorner.add(tuftShift) : hcell.add(31.7));
  const xz = cell.add(vec2(r0, r1)).mul(spacing);
  return { cell, hcell, r0, r1, xz };
}

/**
 * For checking: the first `plants` plants of a fine square of `count` cells a side, `spacing` m apart, about
 * `focus` (m), as the card places them: for each, its x and z (m), its cell's rank, and its cell's hash.
 */
export async function probePlacement(renderer: THREE.WebGPURenderer, o: { count: number; spacing: number; focusX: number; focusZ: number; plants: number }): Promise<Float32Array> {
  const out = new THREE.StorageBufferAttribute(new Float32Array(o.plants * 4), 4);
  const outNode = storage(out, "vec4", o.plants);
  const ranks = rankStore();
  const uFocus = uniform(new THREE.Vector2(o.focusX, o.focusZ));
  const pass = Fn(() => {
    const p = placeInSquare(instanceIndex, o.count, o.spacing, uFocus, true);
    outNode.element(instanceIndex).assign(vec4(p.xz.x, p.xz.y, ranks.rankOf(p.cell), p.r0));
  })().compute(o.plants);
  await renderer.computeAsync(pass);
  const data = new Float32Array(await renderer.getArrayBufferAsync(out));
  pass.dispose?.();
  return data;
}
