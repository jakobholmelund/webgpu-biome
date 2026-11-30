// The one placement of tree-hosted epiphytes and brackets (ivy, lichen, bracket fungi), used by a biome's
// initial solve and by every sandbox recompute, so restoring an untouched stand moves none of them.

import { ALL_FLORA_SPECIES } from "webgpu-flora";
import { TREE_STRIDE, type TreeSpecies } from "webgpu-trees";
import { type CanopyFields, sampleCanopyCpu } from "./canopy.ts";
import { type EcotoneRules } from "./ecotone.ts";
import { type SubstrateGrid, sampleSubstrateCpu } from "./substrate.ts";

function hash01(index: number, seed: number): number {
  let h = Math.imul(index ^ seed, 0x9e3779b1) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * Place each epiphyte guild's flora on its host trees: packed `FLORA_STRIDE` rows. Attachment points
 * follow each tree's lean, and the rows sit on the trees as given (after any root heave).
 */
export function placeEpiphytes(opts: {
  rules: EcotoneRules;
  trees: Float32Array;
  treeCount: number;
  treeLeans: Float32Array;
  treeSpecies: readonly TreeSpecies[];
  substrate: SubstrateGrid;
  canopy: CanopyFields;
  seed: number;
}): number[] {
  const { rules, trees, treeCount, treeLeans, treeSpecies, canopy, seed } = opts;
  const effectiveSubstrate = opts.substrate;
  if (!rules.epiphytes || rules.epiphytes.length === 0 || treeCount <= 0) return [];
  const floraById = new Map<string, number>();
  for (let i = 0; i < ALL_FLORA_SPECIES.length; i++) floraById.set(ALL_FLORA_SPECIES[i].id, i);
  const maxEpiCap = rules.maxEpiphytes ?? 2400;
  const perGuild: { data: [number, number, number, number, number, number, number, number]; prio: number; hk: number }[][] =
    rules.epiphytes.map(() => []);

  for (let gIdx = 0; gIdx < rules.epiphytes.length; gIdx++) {
    const eg = rules.epiphytes[gIdx];
    const spIdx = floraById.get(eg.speciesId);
    if (spIdx === undefined) throw new Error(`Unknown epiphyte species "${eg.speciesId}" in EcotoneRules`);
    const sp = ALL_FLORA_SPECIES[spIdx];
    const hosts = new Set(eg.hostSpecies);
    const sr = eg.scaleRange ?? [0.8, 1.25];
    const guildCands = perGuild[gIdx];

    for (let t = 0; t < treeCount; t++) {
      const o = t * TREE_STRIDE;
      const tx = trees[o];
      const ty = trees[o + 1];
      const tz = trees[o + 2];
      const treeSp = treeSpecies[Math.round(trees[o + 3])];
      if (!treeSp || !hosts.has(treeSp.name)) continue;

      const treeH = Number.isFinite(trees[o + 4]) ? trees[o + 4] : treeSp.height;
      const crownR = Number.isFinite(trees[o + 5]) ? trees[o + 5] : treeSp.crownRadius;
      const crownB = Number.isFinite(trees[o + 6]) ? trees[o + 6] : treeSp.crownBase;
      const trunkR = Number.isFinite(trees[o + 7]) ? trees[o + 7] : treeSp.trunkRadius;
      if (treeH < 5.0 || trunkR < 0.12) continue;

      const sub = sampleSubstrateCpu(effectiveSubstrate, tx, tz);
      const can = sampleCanopyCpu(canopy, tx, tz);
      if (eg.minShelter !== undefined && can.shelter < eg.minShelter) continue;
      if (eg.minMoisture !== undefined && sub.moisture < eg.minMoisture) continue;

      const hKey = Math.imul(Math.round(tx * 3 + tz * 7), 97) + gIdx * 1013 + Math.round(trees[o + 9]);
      if (hash01(hKey, seed + 701) > eg.chance) continue;

      const copies =
        eg.attachment === "bough-curtain"
          ? 2 + Math.floor(hash01(hKey, seed + 709) * 3)
          : eg.attachment === "trunk-vine"
            ? 1 + Math.floor(hash01(hKey, seed + 709) * 2)
            : 1;
      const leanX = treeLeans[t * 2] || 0;
      const leanZ = treeLeans[t * 2 + 1] || 0;
      const evalLeanBend = (yRel: number): number => {
        const b = Math.max(0.05, crownB);
        if (yRel <= 0) return yRel;
        if (yRel < b) return yRel - (yRel * yRel * (1 - 0.32) * 0.5) / b;
        return b * (1 - 0.32) * 0.5 + yRel * 0.32;
      };

      for (let k = 0; k < copies; k++) {
        const hk = hKey + k * 37;
        const az = hash01(hk, seed + 719) * Math.PI * 2;
        const dx = Math.cos(az);
        const dz = Math.sin(az);
        // `flora` rotates local +Z to `(-sin(yaw), cos(yaw))`; aim +Z outward along `(dx, dz)`.
        const yaw = Math.atan2(-dx, dz);
        const scale = sr[0] + hash01(hk, seed + 727) * (sr[1] - sr[0]);
        const eSeed = Math.floor(hash01(hk, seed + 733) * 1_000_000);

        let px = tx;
        let py = ty;
        let pz = tz;
        if (eg.attachment === "trunk-shelf") {
          const relH = 0.45 + hash01(hk, seed + 739) * Math.min(2.0, Math.max(0.6, crownB - 0.5));
          const lb = evalLeanBend(relH);
          const rOff = trunkR * 0.9;
          px = tx + leanX * lb + dx * rOff;
          pz = tz + leanZ * lb + dz * rOff;
          py = ty + relH;
        } else if (eg.attachment === "trunk-vine") {
          const relH = 0.85 + hash01(hk, seed + 739) * 0.45;
          const lb = evalLeanBend(relH);
          const rOff = trunkR * 1.02;
          px = tx + leanX * lb + dx * rOff;
          pz = tz + leanZ * lb + dz * rOff;
          py = ty + relH;
        } else {
          const relH = crownB + 0.15 + hash01(hk, seed + 739) * Math.max(0.4, (treeH - crownB) * 0.28);
          const lb = evalLeanBend(relH);
          const rOff = crownR * (0.28 + 0.34 * hash01(hk, seed + 743));
          px = tx + leanX * lb + dx * rOff;
          pz = tz + leanZ * lb + dz * rOff;
          py = ty + relH;
        }
        guildCands.push({
          data: [px, py, pz, spIdx, sp.height * scale, sp.radius * scale, yaw, eSeed],
          prio: hash01(hk, seed + 751),
          hk,
        });
      }
    }
    guildCands.sort((a, b) => (a.prio !== b.prio ? a.prio - b.prio : a.hk - b.hk));
  }

  const counts = perGuild.map((g) => g.length);
  const totalCands = counts.reduce((acc, v) => acc + v, 0);
  const epiQuotas = new Array<number>(perGuild.length).fill(0);
  if (totalCands <= maxEpiCap) {
    for (let i = 0; i < perGuild.length; i++) epiQuotas[i] = counts[i];
  } else {
    const unlocked = new Set<number>(counts.map((c, i) => (c > 0 ? i : -1)).filter((i) => i >= 0));
    let rem = maxEpiCap;
    while (unlocked.size > 0 && rem > 0) {
      let wSum = 0;
      const wMap = new Map<number, number>();
      for (const i of unlocked) {
        const w = Math.sqrt(counts[i]);
        wMap.set(i, w);
        wSum += w;
      }
      let froze = false;
      for (const i of [...unlocked]) {
        const share = (rem * wMap.get(i)!) / wSum;
        if (counts[i] <= share) {
          epiQuotas[i] = counts[i];
          rem -= counts[i];
          unlocked.delete(i);
          froze = true;
        }
      }
      if (froze) continue;
      let assigned = 0;
      const rems: { i: number; frac: number }[] = [];
      for (const i of unlocked) {
        const exact = (rem * wMap.get(i)!) / wSum;
        const whole = Math.floor(exact);
        epiQuotas[i] = whole;
        assigned += whole;
        rems.push({ i, frac: exact - whole });
      }
      rems.sort((a, b) => (b.frac !== a.frac ? b.frac - a.frac : a.i - b.i));
      let left = rem - assigned;
      for (let k = 0; k < rems.length && left > 0; k++) {
        epiQuotas[rems[k].i]++;
        left--;
      }
      break;
    }
  }

  const epiRaw: number[] = [];
  for (let gIdx = 0; gIdx < perGuild.length; gIdx++) {
    const lim = epiQuotas[gIdx];
    const cands = perGuild[gIdx];
    for (let k = 0; k < lim; k++) {
      epiRaw.push(...cands[k].data);
    }
  }
  return epiRaw;
}
