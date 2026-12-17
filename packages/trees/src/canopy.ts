// Renderer input shared by all growers. The only source of shoot positions is the common
// skeleton/clump contract. The existing extinction volume includes both wood and foliage.
import { type LightVolume, bakeSky, skyAt } from "./light.ts";
import { type GrownTree, type TwigInstances } from "./tree.ts";
import { type TreeBoneRig } from "./skeletonRig.ts";
import { hash01 } from "./variants.ts";
import { CAMBIUM_SUN_CARDINALS } from "./cambium/sky.ts";

export const CANOPY_SIDE = 16;
export const SHOOT_LIMIT = 384;
export const SHOOT_FULL_M = 7;
export const SHOOT_END_M = 19;

export const SUN_DIRECTIONS = CAMBIUM_SUN_CARDINALS.map(([x, y, z]) => {
  const len = Math.hypot(x, y, z);
  return [x / len, y / len, z / len] as const;
});

/** Use the same linear sweep as diffuse sky, preserving each azimuth independently.
 * Reuse the original volume's density and leave its diffuse result untouched. */
export function directionalCanopy(volume: LightVolume): LightVolume[] {
  return SUN_DIRECTIONS.map(([x, y, z]) => {
    const result = { ...volume, sky: new Float32Array(volume.sky.length) };
    bakeSky(result, [[x, y, z, 1]]);
    return result;
  });
}

export function writeCanopyAtlas(
  volume: LightVolume, directions: readonly LightVolume[],
  sun: Uint8Array, meta: Uint8Array, width: number, ox: number, oz: number,
) {
  const n = CANOPY_SIDE;
  const [x0, y0, z0] = volume.min;
  const [sx, sy, sz] = volume.size;
  for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = x0 + (i + 0.5) * sx / n;
    const y = y0 + (j + 0.5) * sy / n;
    const z = z0 + (k + 0.5) * sz / n;
    const dst = (((oz + k) * n + j) * width + ox + i) * 4;
    const sky = skyAt(volume, x, y, z);
    for (let d = 0; d < 4; d++) sun[dst + d] = Math.round(255 * skyAt(directions[d], x, y, z));
    meta[dst] = Math.round(255 * sky);
    meta[dst + 1] = Math.round(255 * (1 - sky));
    // Light intercepted by neighbouring leaves and still exposed to the sky.
    meta[dst + 2] = Math.round(255 * sky * (1 - sky));
    meta[dst + 3] = 0;
  }
}

/** Even sampling keeps a dense crown's last limbs represented when we hit the instance budget. */
export function shootAtClump(c: number, count: number): boolean {
  return count <= SHOOT_LIMIT || Math.floor((c + 1) * SHOOT_LIMIT / count) !== Math.floor(c * SHOOT_LIMIT / count);
}

export function attachShoots(tree: GrownTree, rig: TreeBoneRig, volume: LightVolume, sun: readonly LightVolume[]): TwigInstances {
  const { skeleton: sk, clumps: cl } = tree;
  const count = tree.palm ? 0 : Math.min(cl.count, SHOOT_LIMIT);
  const f = () => new Float32Array(count);
  const tw: TwigInstances = {
    count, nodeIndex: new Int32Array(count), boneT: f(),
    x: f(), y: f(), z: f(), dx: f(), dy: f(), dz: f(), upx: f(), upy: f(), upz: f(),
    lobeNx: f(), lobeNy: f(), lobeNz: f(), scale: f(), sky: f(), crownShell: f(),
    variant: new Uint8Array(count), sunVis4: new Float32Array(count * 4),
  };
  for (let c = 0, i = 0; c < cl.count && i < count; c++) {
    if (!shootAtClump(c, cl.count)) continue;
    const node = cl.node[c];
    const x = sk.x[node], y = sk.y[node], z = sk.z[node];
    tw.nodeIndex[i] = node;
    tw.boneT[i] = rig.nodeT[node];
    tw.x[i] = x; tw.y[i] = y; tw.z[i] = z;
    // The first part follows the wood. Turn the shoot slightly towards its crown surface.
    let dx = cl.tx[c] + 0.28 * cl.nx[c];
    let dy = cl.ty[c] + 0.28 * cl.ny[c];
    let dz = cl.tz[c] + 0.28 * cl.nz[c];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) { dx = 0; dy = 1; dz = 0; }
    else { dx /= len; dy /= len; dz /= len; }
    tw.dx[i] = dx; tw.dy[i] = dy; tw.dz[i] = dz;
    // Project up onto the normal plane. Vertical shoots need a horizontal reference.
    const vertical = Math.abs(dy) > 0.96;
    const dot = vertical ? dx : dy;
    const norm = Math.sqrt(Math.max(1e-8, 1 - dot * dot));
    tw.upx[i] = (Number(vertical) - dx * dot) / norm;
    tw.upy[i] = (Number(!vertical) - dy * dot) / norm;
    tw.upz[i] = -dz * dot / norm;
    tw.lobeNx[i] = cl.nx[c]; tw.lobeNy[i] = cl.ny[c]; tw.lobeNz[i] = cl.nz[c];
    tw.scale[i] = Math.min(1.1, Math.max(0.22, cl.radius[c] * 1.2)) * (0.88 + hash01(node, 74) * 0.24);
    tw.crownShell[i] = 1 - cl.depth[c];
    tw.variant[i] = Math.floor(hash01(node, 41) * 3);
    const reach = 0.45 * tw.scale[i];
    const px = x + reach * dx, py = y + reach * dy, pz = z + reach * dz;
    tw.sky[i] = skyAt(volume, px, py, pz);
    for (let d = 0; d < 4; d++) tw.sunVis4[i * 4 + d] = skyAt(sun[d], px, py, pz);
    i++;
  }
  return tw;
}
