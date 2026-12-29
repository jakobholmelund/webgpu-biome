import { CANOPY_SIDE, attachShoots, directionalCanopy, writeCanopyAtlas } from "./canopy.ts";
import { clothedTwigs } from "./cambium/clothe.ts";
import type { TwigForm } from "./cambium/dna.ts";
import type { CookedCambiumRealData } from "./cooked.ts";
import type { LightVolume } from "./light.ts";
import type { TreeBoneRig } from "./skeletonRig.ts";
import type { GrownTree, TwigInstances } from "./tree.ts";
import type { Plan } from "./variants.ts";

export function twigFormBucketOf(form: TwigForm): number {
  if (form === "pine-tuft") return 3;
  if (form === "conifer-comb" || form === "scale-pad") return 2;
  if (form === "pendulous-lance" || form === "shrub-sprig") return 1;
  return 0;
}

/** A twig's own number (0..1), by which its shape and the distances its forms change at are told: twig `i` of variant `v`. */
export function twigSeed(tw: Pick<TwigInstances, "variant">, i: number, v: number): number {
  const fracH = ((Math.imul((i + 1) ^ (v * 97), 2654435761) >>> 0) % 1024) / 1024;
  return ((tw.variant[i] % 3) + fracH * 0.98) / 3;
}

/** One packed GPU representation. Native input retains its simulation atlas and twig transforms.
 * Shared input is built once per variant from clumps and the grower-independent extinction field. */
export function packTwigAssets(...of: Parameters<typeof twigAssetSteps>): CookedCambiumRealData {
  for (const steps = twigAssetSteps(...of); ; ) { const r = steps.next(); if (r.done) return r.value; }
}

/** `packTwigAssets` a tree at a time, with a `yield` after each whose thin wood was clothed: a tall one takes a frame or two. */
export function* twigAssetSteps(
  grown: readonly GrownTree[],
  variants: Plan["variants"],
  boneRigs: readonly TreeBoneRig[],
  shared?: { volumes: readonly LightVolume[]; buckets: readonly number[] },
  /** Whether a species' thin wood has its needles still (cambium/clothe.ts). */
  clothed: (species: number) => boolean = () => false,
): Generator<undefined, CookedCambiumRealData, undefined> {
  const V = variants.length;
  const V1 = Math.max(1, V);
  const nx = CANOPY_SIDE, ny = CANOPY_SIDE, nz = CANOPY_SIDE;
  const shoots: (TwigInstances | null)[] = [];
  const volPerColumn = Math.max(1, Math.min(V1, Math.floor(512 / nz)));
  const cols = Math.ceil(V1 / volPerColumn);
  const volW = cols * nx;
  const volD = volPerColumn * nz;
  const volSun = new Uint8Array(volW * ny * volD * 4).fill(235);
  const volMeta = new Uint8Array(volW * ny * volD * 4);
  for (let p = 0; p < volW * ny * volD; p++) {
    const o = p * 4;
    volMeta[o] = 230;
    volMeta[o + 1] = 0;
    volMeta[o + 2] = 0;
    volMeta[o + 3] = 0;
  }
  const volBox = new Float32Array(V1 * 8);

  let totalTwigs = 0;
  let maxTwigsPerVariant = 0;
  for (let v = 0; v < V; v++) {
    const g = grown[v];
    const cb = shared ? undefined : g.cambium;
    let tw = g.palm ? null : cb?.twigs ?? null;
    if (shared && !g.palm && g.clumps.count > 0) {
      const volume = shared.volumes[v];
      const directions = directionalCanopy(volume);
      tw = attachShoots(g, boneRigs[v], volume, directions);
      volBox.set([...volume.min, 1, ...volume.size, 0], v * 8);
      writeCanopyAtlas(volume, directions, volSun, volMeta, volW, Math.floor(v / volPerColumn) * nx, (v % volPerColumn) * nz);
    } else if (tw && clothed(variants[v].species)) {
      tw = clothedTwigs(g, tw, boneRigs[v].nodeT);
      yield;
    }
    shoots.push(tw);
    const tc = tw?.count ?? 0;
    totalTwigs += tc;
    if (tc > maxTwigsPerVariant) maxTwigsPerVariant = tc;
    if (shared && tw) continue;
    const lv = cb?.lightVolume;
    const hasVol = Boolean(lv && lv.nx === 32 && lv.ny === 16 && lv.nz === 32);
    if (hasVol && lv) {
      volBox.set([lv.min[0], lv.min[1], lv.min[2], 1, lv.size[0], lv.size[1], lv.size[2], 0], v * 8);
      const ox = Math.floor(v / volPerColumn) * nx;
      const oz = (v % volPerColumn) * nz;
      const src = lv.data;
      const atlasW = lv.atlasWidth;
      for (let sy = 0; sy < ny; sy++) {
        const tileColX = (sy & 7) * 32;
        const tileRowY = (sy >> 3) * 32;
        for (let dz = 0; dz < nz; dz++) {
          const sz0 = dz * 2;
          const r0Sun = ((tileRowY + sz0) * atlasW + tileColX) * 4;
          const r1Sun = ((tileRowY + sz0 + 1) * atlasW + tileColX) * 4;
          const r0Meta = ((64 + tileRowY + sz0) * atlasW + tileColX) * 4;
          const r1Meta = ((64 + tileRowY + sz0 + 1) * atlasW + tileColX) * 4;
          const dstRow = ((oz + dz) * ny * volW + sy * volW + ox) * 4;
          for (let dx = 0; dx < nx; dx++) {
            const xOff = dx * 8;
            const dst = dstRow + dx * 4;
            for (let c = 0; c < 4; c++) {
              volSun[dst + c] = (src[r0Sun + xOff + c] + src[r0Sun + xOff + 4 + c] + src[r1Sun + xOff + c] + src[r1Sun + xOff + 4 + c] + 2) >> 2;
              volMeta[dst + c] = (src[r0Meta + xOff + c] + src[r0Meta + xOff + 4 + c] + src[r1Meta + xOff + c] + src[r1Meta + xOff + 4 + c] + 2) >> 2;
            }
          }
        }
      }
    } else {
      volBox.set([-1, 0, -1, 0, 2, 2, 2, 0], v * 8);
    }
  }

  const totalTwigs1 = Math.max(1, totalTwigs);
  const twigs = new Float32Array(totalTwigs1 * 20);
  const varTwigs = new Float32Array(V1 * 4);
  let cursor = 0;
  for (let v = 0; v < V; v++) {
    const g = grown[v];
    const tw = shoots[v];
    const tc = tw ? tw.count : 0;
    const spIdx = variants[v].species;
    const bucket = shared ? shared.buckets[spIdx] : g.cambium ? twigFormBucketOf(g.cambium.twigForm) : 0;
    varTwigs.set([cursor, tc, bucket, spIdx], v * 4);
    if (!tw || tc === 0) continue;

    const rig = boneRigs[v];
    const maxNode = Math.max(0, (g.skeleton?.count ?? 1) - 1);
    for (let i = 0; i < tc; i++) {
      const base = (cursor + i) * 20;
      const rawNode = Math.max(0, Math.min(maxNode, tw.nodeIndex[i] | 0));
      const boneIdx = Math.max(0, rig.nodeBone[rawNode] ?? 0);
      const boneT = Math.min(1, Math.max(0, tw.boneT?.[i] ?? rig.nodeT[rawNode] ?? 0));
      const shellQ = Math.min(255, Math.max(0, Math.round((tw.crownShell?.[i] ?? 0.65) * 255)));
      const tQ = Math.min(0.99, Math.max(0, boneT * 0.99));
      const packedBoneAndShell = boneIdx * 256 + shellQ + tQ;
      const seedVar = twigSeed(tw, i, v);
      twigs[base] = tw.x[i];
      twigs[base + 1] = tw.y[i];
      twigs[base + 2] = tw.z[i];
      twigs[base + 3] = tw.scale[i];
      twigs[base + 4] = tw.dx[i];
      twigs[base + 5] = tw.dy[i];
      twigs[base + 6] = tw.dz[i];
      twigs[base + 7] = tw.sky[i];
      twigs[base + 8] = tw.upx[i];
      twigs[base + 9] = tw.upy[i];
      twigs[base + 10] = tw.upz[i];
      twigs[base + 11] = seedVar;
      twigs[base + 12] = tw.sunVis4[i * 4];
      twigs[base + 13] = tw.sunVis4[i * 4 + 1];
      twigs[base + 14] = tw.sunVis4[i * 4 + 2];
      twigs[base + 15] = tw.sunVis4[i * 4 + 3];
      twigs[base + 16] = tw.lobeNx[i];
      twigs[base + 17] = tw.lobeNy[i];
      twigs[base + 18] = tw.lobeNz[i];
      twigs[base + 19] = packedBoneAndShell;
    }
    cursor += tc;
  }

  return {
    volSun,
    volMeta,
    volDims: [volW, ny, volD],
    volPerColumn,
    volBox,
    twigs,
    varTwigs,
    totalTwigs,
    maxTwigsPerVariant,
  };
}
