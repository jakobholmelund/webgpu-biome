// The country round the grove: wooded hills from the edge of the drawn ground to the skyline, seen between the trunks and
// over the gaps. Only the tops of the crowns, one mesh, lit by the same sun and lost in the same air.

import * as THREE from "three/webgpu";
import { Fn, abs, attribute, cameraPosition, dot, float, max, mix, normalize, positionWorld, smoothstep, texture, vec2, vec3, vec4 } from "three/tsl";
import { SIDE, heightAt } from "./layout.ts";

type Float = THREE.Node<"float">;
type Vec3 = THREE.Node<"vec3">;

export interface HillsOptions {
  noise: THREE.Texture;
  /** Toward the sun, its light and the shade's. */
  sun: Vec3; sunTint: Vec3; shadeTint: Vec3;
  /** How far the leaves have turned (0 green, 1 autumn). */
  turned: Float;
  air(colour: Vec3, at: Vec3): Vec3;
}

const ROUND = 720, OUT = 84, FAR = 1250, SLICES = 16;
const roll = (i: number, j: number, k: number) => { const s = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453; return s - Math.floor(s); };
const ease = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** The land under the wood (m): the rim of the bowl, a dip behind it, and then ridge behind ridge. */
function landAt(x: number, z: number): number {
  const r = Math.hypot(x, z), a = Math.atan2(x, -z);
  const ridge = 0.5 + 0.3 * Math.sin(a * 3 + 0.7) + 0.2 * Math.sin(a * 7 - 1.9 + r * 0.004);
  const near = 15 + 5 * Math.sin(x * 0.013 + 1.1) * Math.sin(z * 0.011 - 0.4);
  return near - 9 * ease(230, 420, r) + (14 + 52 * ridge) * ease(380, 1080, r) + 10 * Math.sin(r * 0.012 + a * 4) * ease(300, 600, r);
}

/** The crown that covers a place: [its height over the ground, 0 to 1 from its foot to its top, its own number]. */
function crownAt(x: number, z: number, cell: number): [number, number, number] {
  const i0 = Math.floor(x / cell), j0 = Math.floor(z / cell);
  let best = 0, full = 0, own = 0;
  for (let j = j0 - 1; j <= j0 + 1; j++) for (let i = i0 - 1; i <= i0 + 1; i++) {
    const cx = (i + 0.15 + 0.7 * roll(i, j, 1)) * cell, cz = (j + 0.15 + 0.7 * roll(i, j, 2)) * cell, n = roll(i, j, 3);
    const d = Math.hypot(x - cx, z - cz) / (cell * (0.62 + 0.3 * roll(i, j, 4)));
    if (d >= 1) continue;
    // (Three in ten are conifers: darker, and drawn up to a blunt point.)
    const top = 11 + 8 * roll(i, j, 5), h = top * (n > 0.7 ? (1 - d * d) ** 0.8 : Math.sqrt(1 - d * d));
    if (h > best) { best = h; full = h / top; own = n; }
  }
  return [best, Math.min(1, full), own];
}

export function createHills(o: HillsOptions) {
  const at = new Float32Array((ROUND + 1) * OUT * 3), crown = new Float32Array((ROUND + 1) * OUT * 2), index: number[] = [];
  const edge = SIDE / 2 - 3;
  for (let j = 0; j < OUT; j++) {
    const t = j / (OUT - 1), out = t ** 2.1;
    for (let i = 0; i <= ROUND; i++) {
      const a = ((i % ROUND) / ROUND) * Math.PI * 2, dx = Math.sin(a), dz = -Math.cos(a);
      // (From the square the ground is drawn in to a circle at the skyline.)
      const square = edge / Math.max(Math.abs(dx), Math.abs(dz)), r = square + (FAR - square) * out;
      const x = dx * r, z = dz * r, k = j * (ROUND + 1) + i;
      const [h, full, own] = crownAt(x, z, 9 + 9 * ease(300, 900, r));
      const ground = heightAt(x, z) + (landAt(x, z) - heightAt(x, z)) * ease(0, 0.12, t);
      at.set([x, ground + (j === 0 ? -0.5 : Math.max(h, 5)), z], k * 3);
      crown.set([j === 0 ? 0 : full, own], k * 2);
      if (j && i) index.push(k, k - 1, k - ROUND - 2, k, k - ROUND - 2, k - ROUND - 1);
    }
  }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute("position", new THREE.BufferAttribute(at, 3));
  shape.setAttribute("crown", new THREE.BufferAttribute(crown, 2));
  shape.setIndex(index);
  shape.computeVertexNormals();

  const look = new THREE.MeshBasicNodeMaterial({ fog: false, side: THREE.DoubleSide });
  look.colorNode = Fn(() => {
    const here = positionWorld, top = attribute("crown", "vec2") as unknown as THREE.Node<"vec2">;
    // Leaves in clumps: read from the side as well as from above, or a crown's flank is streaked.
    const side = here.y.mul(0.9), p = vec2(here.x.add(side), here.z.sub(side));
    const clumps = texture(o.noise, p.div(7.5)), leaves = texture(o.noise, p.div(2.1).add(0.37)), wide = texture(o.noise, vec2(here.x, here.z).div(210));
    const away = cameraPosition.distance(here), fine = float(1).sub(smoothstep(250, 700, away));
    const lean = vec3(clumps.r.sub(0.5), clumps.g.sub(0.5).mul(0.5), clumps.b.sub(0.5)).mul(1.5).add(vec3(leaves.r.sub(0.5), 0, leaves.b.sub(0.5)).mul(fine));
    const round = normalize(attribute("normal", "vec3") as unknown as Vec3).toVar();
    // A crown's edge is leaves, not a line: where it turns from the eye it is holed, and more so once the leaves are down.
    const fall = smoothstep(0.55, 1, o.turned).mul(float(1).sub(smoothstep(0.69, 0.71, top.y)));
    const facing = abs(dot(round, normalize(cameraPosition.sub(here))));
    facing.add(leaves.g.mul(0.7).add(clumps.r.mul(0.5)).sub(0.42)).lessThan(mix(float(0.3), float(0.62), fall).mul(fine.mul(0.75).add(0.25)).mul(smoothstep(0.1, 0.4, top.x))).discard();
    const n = normalize(round.add(lean)).toVar();
    const spruce = smoothstep(0.69, 0.71, top.y);
    const green = mix(vec3(0.038, 0.082, 0.016), vec3(0.075, 0.125, 0.024), top.y.mul(1.4));
    const gold = mix(vec3(0.34, 0.1, 0.014), vec3(0.42, 0.25, 0.03), top.y.mul(1.4));
    const coloured = mix(green, gold, smoothstep(0, 0.75, o.turned.add(wide.g.sub(0.5).mul(0.6)).mul(o.turned)));
    // (And what is left of the wood then is the brown and grey of its twigs.)
    const leafy = mix(coloured, mix(vec3(0.085, 0.062, 0.045), coloured, 0.3), fall);
    const colour = mix(leafy, vec3(0.016, 0.036, 0.016), spruce).mul(clumps.g.mul(0.7).add(0.65));
    // (Dark between the crowns, and where one stands before the light of another.)
    const open = smoothstep(0.05, 0.95, top.x).mul(0.8).add(0.2);
    const lit = max(dot(n, o.sun), 0).mul(open).mul(0.62), through = max(dot(normalize(here.sub(cameraPosition)), o.sun), 0).pow(4).mul(0.18).mul(open);
    return vec4(o.air(vec3(colour.mul(o.sunTint.mul(lit.add(through)).add(o.shadeTint.mul(n.y.mul(0.35).add(0.65)).mul(open)))), here), 1);
  })();
  // (In slices, so that what is behind the walker is not drawn: they share the shape's corners.)
  const object = new THREE.Group();
  object.name = "grove-hills";
  const slices = Array.from({ length: SLICES }, (_, k) => {
    const slice = new THREE.BufferGeometry(), wide = ROUND / SLICES;
    for (const name of ["position", "normal", "crown"]) slice.setAttribute(name, shape.getAttribute(name));
    const mine: number[] = [], low = new THREE.Vector3(), box = new THREE.Box3();
    for (let q = 0; q < index.length; q += 6) if (Math.floor((((index[q] % (ROUND + 1)) - 1) / wide)) === k) for (let c = q; c < q + 6; c++) { mine.push(index[c]); box.expandByPoint(low.fromArray(at, index[c] * 3)); }
    slice.setIndex(mine);
    slice.boundingBox = box;
    slice.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    const mesh = new THREE.Mesh(slice, look);
    mesh.renderOrder = 3;
    object.add(mesh);
    return slice;
  });
  return { object, dispose() { for (const s of slices) s.dispose(); shape.dispose(); look.dispose(); } };
}
