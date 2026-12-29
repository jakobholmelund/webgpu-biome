// What each tree's look as a whole is multiplied by, by the place where it stands. The tree library colours the leaves of one
// tree at a time only where they are drawn as leaves of one colour; a pine's or a spruce's are photographs of whole shoots,
// which keep most of their own. So theirs is read off a map of the crowns, wherever on the tree and however far off it is.

import * as THREE from "three/webgpu";
import { float, texture } from "three/tsl";
import type { Placed, Shape } from "../grove/layout.ts";

type Rgb = readonly [number, number, number];

/** One tree beside its kind (linear): lighter or darker, warmer or cooler than the next, and a whole slope a little so. `much`: how far apart they are. */
export function ownOf([r, g, b]: Rgb, x: number, z: number, much: number): Rgb {
  const luck = (k: number) => { const s = Math.sin(x * 127.1 + z * 311.7 + k * 74.7) * 43758.5453; return s - Math.floor(s) - 0.5; }, slope = Math.sin(x * 0.017 + 1.3 * Math.sin(z * 0.011 + 0.4)) * Math.sin(z * 0.021 - x * 0.006 + 0.8);
  const light = 1 + much * (luck(1) + 0.27 * slope), warm = much * (0.54 * luck(2) + 0.2 * slope);
  return [r * light * (1 + warm), g * light, b * light * (1 - warm)];
}

/** What the kinds that stand there as photographs of their shoots are times those: the pines are not as pale and grey as their pictures. */
const NEEDLES: Readonly<Record<string, Rgb>> = { "Scots pine": [0.72, 0.84, 0.6], Spruce: [1.04, 1.02, 0.96] };
export const castOf = (kind: string | undefined, x: number, z: number): Rgb => (kind && NEEDLES[kind] ? ownOf(NEEDLES[kind], x, z, 0.34) : [1, 1, 1]);

/** How wide the map is, for the wood goes on up the slopes, and how many cells (so 2.7 m each); and what a full channel of it stands for (128 is 1: as it is). */
const WIDE = 2048, N = 768, CELL = WIDE / N, MOST = 255 / 128;

export function createCrowns() {
  const data = new Uint8Array(N * N * 4), map = new THREE.DataTexture(data, N, N);
  map.magFilter = map.minFilter = THREE.LinearFilter;
  return {
    at: (xz: THREE.Node<"vec2">) => texture(map, xz.div(WIDE).add(0.5)).level(float(0)).rgb.mul(MOST) as unknown as THREE.Node<"vec3">,
    draw(stand: readonly Placed[], shapes: readonly Shape[], lookOf: (t: Placed) => Rgb) {
      const sum = new Float32Array(N * N * 4);
      for (const t of stand) {
        // (To a little past its widest twigs. Where two crowns meet, each cell is most that one's which it is further inside of.)
        const r = shapes[t.shape].crownRadius * t.scale * 1.15 + CELL, u = t.x / CELL + N / 2 - 0.5, v = t.z / CELL + N / 2 - 0.5, reach = r / CELL, [cr, cg, cb] = lookOf(t);
        for (let j = Math.max(0, Math.ceil(v - reach)); j <= Math.min(N - 1, v + reach); j++) for (let i = Math.max(0, Math.ceil(u - reach)); i <= Math.min(N - 1, u + reach); i++) {
          const w = Math.max(0, 1 - Math.hypot(i - u, j - v) / reach) ** 2, k = (j * N + i) * 4;
          sum[k] += cr * w; sum[k + 1] += cg * w; sum[k + 2] += cb * w; sum[k + 3] += w;
        }
      }
      data.fill(128);
      for (let k = 0; k < sum.length; k += 4) if (sum[k + 3] > 1e-4) for (let c = 0; c < 3; c++) data[k + c] = Math.min(255, Math.round((sum[k + c] / sum[k + 3]) * 128));
      map.needsUpdate = true;
    },
    dispose() { map.dispose(); },
  };
}
