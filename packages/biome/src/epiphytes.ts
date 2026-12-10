// The one placement of tree-, rock-, and log-hosted epiphytes and brackets (ivy, lichen, bracket fungi,
// boulder/nurse-log ferns), used by a biome's initial solve and by every sandbox recompute so untouched stands
// keep bit-identical placements.

import { ALL_FLORA_SPECIES, FLORA_STRIDE } from "webgpu-flora";
import { ALL_ROCK_SPECIES, ROCK_STRIDE, type RockCollider, createRockCollider } from "webgpu-rocks";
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
 * Evaluate a world-space point & outward normal along the dorsal ridge of a `deadwood` (`nurseLog`) instance.
 */
export function evalDeadwoodSurface(
  logX: number,
  logY: number,
  logZ: number,
  logH: number,
  logRad: number,
  logYaw: number,
  terrainNormal: readonly [number, number, number],
  u: number,
  radOff: number,
): { pos: [number, number, number]; norm: [number, number, number] } {
  const taper = Math.max(0.55, 1.12 - 0.3 * u + (u < 0.22 ? 0.22 * Math.pow(1 - u / 0.22, 2) : 0));
  const spX = -1 + u * 2;
  const spY = 0.27 + 0.048 * Math.sin(u * Math.PI);
  const th = Math.PI * 0.5 + radOff;
  const ny = Math.sin(th);
  const nz = Math.cos(th);
  const r = 0.51 * taper;
  const localX = spX;
  const localY = spY + ny * r;
  const localZ = nz * r;

  const rad = logRad * (2.05 / 1.45);
  const h = logH * (0.56 / 0.3);
  const sx = localX * rad;
  const syH = localY * h;
  const sz = localZ * h;
  const cy = Math.cos(logYaw);
  const sy = Math.sin(logYaw);
  const rx = sx * cy - sz * sy;
  const rz = sx * sy + sz * cy;

  const ux = terrainNormal[0] * 0.92;
  const uy = terrainNormal[1] * 0.92 + 0.08;
  const uz = terrainNormal[2] * 0.92;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  const uVec: [number, number, number] = [ux / uLen, uy / uLen, uz / uLen];
  let tx = uVec[1];
  let ty = -uVec[0];
  let tz = 0;
  const tLen = Math.hypot(tx, ty, tz) || 1;
  tx /= tLen;
  ty /= tLen;
  tz /= tLen;
  const bx = ty * uVec[2] - tz * uVec[1];
  const by = tz * uVec[0] - tx * uVec[2];
  const bz = tx * uVec[1] - ty * uVec[0];

  const wx = logX + tx * rx + uVec[0] * syH + bx * rz;
  const wy = logY + ty * rx + uVec[1] * syH + by * rz;
  const wz = logZ + tz * rx + uVec[2] * syH + bz * rz;

  const nRotX = -nz * sy;
  const nRotZ = nz * cy;
  const nwx = tx * nRotX + uVec[0] * ny + bx * nRotZ;
  const nwy = ty * nRotX + uVec[1] * ny + by * nRotZ;
  const nwz = tz * nRotX + uVec[2] * ny + bz * nRotZ;
  const nLen = Math.hypot(nwx, nwy, nwz) || 1;
  return { pos: [wx, wy, wz], norm: [nwx / nLen, nwy / nLen, nwz / nLen] };
}

/**
 * Place each epiphyte guild's flora on its host trees, boulders (`rock-crest`), or deadwood nurse logs (`log-crest`):
 * packed `FLORA_STRIDE` rows. Tree attachment points follow each tree's lean, sitting on the trees as given.
 */
export function placeEpiphytes(opts: {
  rules: EcotoneRules;
  trees: Float32Array;
  treeCount: number;
  treeLeans: Float32Array;
  treeSpecies: readonly TreeSpecies[];
  rocks?: Float32Array;
  rockCount?: number;
  groundFlora?: Float32Array;
  groundFloraCount?: number;
  substrate: SubstrateGrid;
  canopy: CanopyFields;
  waterLevel?: number;
  seed: number;
}): number[] {
  const { rules, trees, treeCount, treeLeans, treeSpecies, rocks, rockCount = 0, groundFlora, groundFloraCount = 0, canopy, waterLevel, seed } = opts;
  const effectiveSubstrate = opts.substrate;
  if (!rules.epiphytes || rules.epiphytes.length === 0) return [];
  const hasHostWork = treeCount > 0 || rockCount > 0 || groundFloraCount > 0;
  if (!hasHostWork) return [];
  const floraById = new Map<string, number>();
  for (let i = 0; i < ALL_FLORA_SPECIES.length; i++) floraById.set(ALL_FLORA_SPECIES[i].id, i);
  const maxEpiCap = rules.maxEpiphytes ?? 2400;
  const perGuild: { data: [number, number, number, number, number, number, number, number]; prio: number; hk: number }[][] =
    rules.epiphytes.map(() => []);
  let rockCollider: RockCollider | null | undefined;

  for (let gIdx = 0; gIdx < rules.epiphytes.length; gIdx++) {
    const eg = rules.epiphytes[gIdx];
    const spIdx = floraById.get(eg.speciesId);
    if (spIdx === undefined) throw new Error(`Unknown epiphyte species "${eg.speciesId}" in EcotoneRules`);
    const sp = ALL_FLORA_SPECIES[spIdx];
    const hosts = new Set(eg.hostSpecies);
    const anyHost = hosts.has("*");
    const sr = eg.scaleRange ?? [0.8, 1.25];
    const guildCands = perGuild[gIdx];

    if (eg.attachment === "rock-crest") {
      if (!rocks || rockCount <= 0) continue;
      if (rockCollider === undefined) {
        const sliced = rocks.length > rockCount * ROCK_STRIDE ? rocks.subarray(0, rockCount * ROCK_STRIDE) : rocks;
        rockCollider = createRockCollider({ instances: sliced, species: ALL_ROCK_SPECIES, includeArchetypes: ["cliff", "erratic"] });
      }
      if (!rockCollider) continue;

      for (let r = 0; r < rockCount; r++) {
        const o = r * ROCK_STRIDE;
        const rx = rocks[o];
        const rz = rocks[o + 2];
        const rockSp = ALL_ROCK_SPECIES[Math.round(rocks[o + 3])];
        if (!rockSp || (rockSp.archetype !== "erratic" && rockSp.archetype !== "cliff")) continue;
        if (!anyHost && !hosts.has(rockSp.id)) continue;

        const rockH = Number.isFinite(rocks[o + 4]) ? rocks[o + 4] : rockSp.height;
        const rockR = Number.isFinite(rocks[o + 5]) ? rocks[o + 5] : rockSp.radius;
        if (rockH < 0.35 || rockR < 0.45) continue;

        const sub = sampleSubstrateCpu(effectiveSubstrate, rx, rz);
        const can = sampleCanopyCpu(canopy, rx, rz);
        if (eg.minShelter !== undefined && can.shelter < eg.minShelter) continue;
        if (eg.minMoisture !== undefined && sub.moisture < eg.minMoisture) continue;

        const hKey = Math.imul(Math.round(rx * 5 + rz * 11), 89) + gIdx * 1013 + Math.round(rocks[o + 7]);
        if (hash01(hKey, seed + 701) > eg.chance) continue;

        const copies = 1 + Math.floor(hash01(hKey, seed + 709) * 2);
        for (let k = 0; k < copies; k++) {
          const hk = hKey + k * 41;
          const ang = hash01(hk, seed + 719) * Math.PI * 2;
          const dist = (0.12 + 0.43 * hash01(hk, seed + 723)) * rockR;
          const qx = rx + Math.cos(ang) * dist;
          const qz = rz + Math.sin(ang) * dist;
          const hit = rockCollider.heightAt(qx, qz);
          if (!hit || hit.normal[1] < 0.58) continue;
          const groundY = sampleSubstrateCpu(effectiveSubstrate, qx, qz).height;
          if (hit.y <= groundY + 0.08) continue;
          if (waterLevel !== undefined && hit.y <= waterLevel + 0.08) continue;

          const yaw = hash01(hk, seed + 729) * Math.PI * 2;
          const scale = sr[0] + hash01(hk, seed + 727) * (sr[1] - sr[0]);
          const eSeed = Math.floor(hash01(hk, seed + 733) * 1_000_000);
          guildCands.push({
            data: [qx, hit.y - 0.012, qz, spIdx, sp.height * scale, sp.radius * scale, yaw, eSeed],
            prio: hash01(hk, seed + 751),
            hk,
          });
        }
      }
    } else if (eg.attachment === "log-crest") {
      if (!groundFlora || groundFloraCount <= 0) continue;
      for (let f = 0; f < groundFloraCount; f++) {
        const o = f * FLORA_STRIDE;
        const hostSp = ALL_FLORA_SPECIES[Math.round(groundFlora[o + 3])];
        if (!hostSp || hostSp.archetype !== "deadwood") continue;
        if (!anyHost && !hosts.has(hostSp.id)) continue;

        const lx = groundFlora[o];
        const ly = groundFlora[o + 1];
        const lz = groundFlora[o + 2];
        const lh = groundFlora[o + 4];
        const lrad = groundFlora[o + 5];
        const lyaw = groundFlora[o + 6];

        const sub = sampleSubstrateCpu(effectiveSubstrate, lx, lz);
        const can = sampleCanopyCpu(canopy, lx, lz);
        if (eg.minShelter !== undefined && can.shelter < eg.minShelter) continue;
        if (eg.minMoisture !== undefined && sub.moisture < eg.minMoisture) continue;

        const hKey = Math.imul(Math.round(lx * 7 + lz * 13), 101) + gIdx * 1013 + Math.round(groundFlora[o + 7]);
        if (hash01(hKey, seed + 701) > eg.chance) continue;

        const copies = 1 + Math.floor(hash01(hKey, seed + 709) * 3);
        for (let k = 0; k < copies; k++) {
          const hk = hKey + k * 43;
          const u = 0.16 + hash01(hk, seed + 719) * 0.68;
          const radOff = (hash01(hk, seed + 723) * 2 - 1) * 0.28;
          const surf = evalDeadwoodSurface(lx, ly, lz, lh, lrad, lyaw, sub.normal, u, radOff);
          if (waterLevel !== undefined && surf.pos[1] <= waterLevel + 0.08) continue;

          const yaw = hash01(hk, seed + 729) * Math.PI * 2;
          const scale = sr[0] + hash01(hk, seed + 727) * (sr[1] - sr[0]);
          const eSeed = Math.floor(hash01(hk, seed + 733) * 1_000_000);
          guildCands.push({
            data: [surf.pos[0], surf.pos[1] - 0.01, surf.pos[2], spIdx, sp.height * scale, sp.radius * scale, yaw, eSeed],
            prio: hash01(hk, seed + 751),
            hk,
          });
        }
      }
    } else {
      if (treeCount <= 0) continue;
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
