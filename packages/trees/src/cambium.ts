import { habitAt } from "./age.ts";
import { FOOT_CUTS, breastHeight, flareHeight } from "./grow.ts";
import { growPalm } from "./palm.ts";
import { type TreeSpecies } from "./species.ts";
import { type Stand, closedness } from "./stand.ts";
import { type Clumps, type GrownTree, type Skeleton, type TreeSize } from "./tree.ts";
import { type CambiumDna, clampDna, speciesToCambiumDna } from "./cambium/dna.ts";
import { type CambiumTree, simulateCambiumTree } from "./cambium/simulate.ts";

export interface CambiumGrowthOptions {
  /** Optional annual flush count override. Omit to scale automatically from target size. */
  years?: number;
  /** Keep one upright lower bole below `max(crownBase, 1.3716)` compatible with a host Raile stump collider. */
  singleStem?: boolean;
  /** Number of root-collar stems (`parent = -1`) expected by `footOf` / `TreeFoot`. */
  footStems?: number;
  /** Share the near bark mesh across mature junctions (`joinedForks`). Defaults to `true` on broadleaves & crown pines. */
  joinedForks?: boolean;
  /** Optional `CambiumDna` parameter overrides merged over `speciesToCambiumDna(species)`. */
  dna?: Partial<CambiumDna>;
}

interface WoodPt {
  parent: number;
  order: number;
  x: number;
  y: number;
  z: number;
  radius: number;
}

interface RawClump {
  node: number;
  x: number;
  y: number;
  z: number;
  r: number;
  baseR: number;
  initArea: number;
  tx: number;
  ty: number;
  tz: number;
  nx: number;
  ny: number;
  nz: number;
  sky: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function norm3(x: number, y: number, z: number): [number, number, number] {
  const l = Math.hypot(x, y, z);
  return l > 1e-8 ? [x / l, y / l, z / l] : [0, 1, 0];
}

function cambiumSpecimenSize(species: TreeSpecies, size: TreeSize): TreeSize {
  const height = Math.max(0.1, Number.isFinite(size.height) ? size.height : species.height);
  return {
    height,
    crownRadius: Math.max(0.05, Number.isFinite(size.crownRadius) ? size.crownRadius : species.crownRadius),
    crownBase: Math.min(0.95 * height, Math.max(0, Number.isFinite(size.crownBase) ? size.crownBase : species.crownBase)),
    trunkRadius: Math.max(0.001, Number.isFinite(size.trunkRadius) ? size.trunkRadius : species.trunkRadius),
  };
}

function fitCambiumToGrownTree(
  sim: CambiumTree,
  sp: TreeSpecies,
  size: TreeSize,
  stand: Stand | undefined,
  options: { singleStem: boolean; footStems?: number; joinedForks?: boolean },
): GrownTree {
  const src = sim.skeleton;
  const srcN = src.count;
  const tw = sim.twigs;
  const weep = sp.weep ?? 0;

  // 1. Measure raw canopy dimensions & fit scales (`up`, `across`, understory `floor`)
  const bh = breastHeight(size);
  const hf = flareHeight(size, sp.buttress);
  const hostFoot = options.singleStem || options.footStems !== undefined;
  const depth = Math.max(0.05, size.height - size.crownBase);
  const shelter = stand ? clamp(stand.enclosure - stand.lopsided, 0, 1) : 0;
  const floor =
    weep >= 0.45
      ? Math.max(0.15 * size.crownBase, size.crownBase - 0.15 * depth)
      : size.crownBase + 0.34 * shelter * shelter * depth;

  const isWeeping = weep >= 0.42;
  const isPine = sp.leafKind === "pine";
  const isWhorledConifer = sp.architecture === "conifer" && !isPine;
  const isShrub = sp.architecture === "shrub";
  const baseClumpR = clamp(
    (isWeeping ? 0.42 : isShrub || size.height <= 7.5 ? 0.64 : 0.46) * sp.clumpSize * Math.sqrt(size.height / Math.max(0.5, sp.height)),
    0.10,
    Math.max(0.18, Math.min(0.18 * size.crownRadius, 0.16 * Math.max(0.5, depth))),
  );
  const maxInitClumpR = Math.max(
    0.14,
    Math.min(0.18 * size.crownRadius, 0.16 * Math.max(0.5, depth)),
  );
  const maxClumpR = Math.max(
    0.16,
    Math.min(
      (isWeeping ? 0.18 : isShrub || size.height <= 7.5 || isWhorledConifer ? 0.28 : 0.24) * size.crownRadius,
      (isWeeping ? 0.18 : isShrub || size.height <= 7.5 ? 0.24 : 0.20) * Math.max(0.5, depth),
    ),
  );

  let rawTopY = Math.max(0.2, sim.height);
  for (let i = 0; i < srcN; i++) {
    if (src.y[i] > rawTopY) rawTopY = src.y[i];
  }
  const rawBaseTop = rawTopY;
  const upIso = size.height / rawBaseTop;

  // Estimate raw foliage reach from live twigs (or terminal tips)
  const rawHasChild = new Uint8Array(srcN);
  for (let i = 1; i < srcN; i++) if (src.parent[i] >= 0) rawHasChild[src.parent[i]] = 1;

  let maxRawR = 0;
  if (tw.count > 0) {
    for (let k = 0; k < tw.count; k++) {
      const r = Math.hypot(tw.x[k], tw.z[k]);
      if (r > maxRawR) maxRawR = r;
    }
  } else {
    for (let i = 1; i < srcN; i++) {
      if (!rawHasChild[i] && sim.nodeState[i] === 1) {
        const r = Math.hypot(src.x[i], src.z[i]);
        if (r > maxRawR) maxRawR = r;
      }
    }
  }
  for (let i = 0; i < srcN; i++) {
    const r = Math.hypot(src.x[i], src.z[i]);
    if (r > maxRawR) maxRawR = r;
  }

  let up = (0.995 * size.height) / rawTopY;
  if (tw.count > 0) {
    for (let k = 0; k < tw.count; k++) {
      if (tw.y[k] > 0.1) {
        const cr = clamp(baseClumpR * (0.75 + 0.4 * tw.sky[k]), 0.08, maxClumpR);
        up = Math.min(up, (0.995 * size.height - cr) / tw.y[k]);
      }
    }
  }
  up = clamp(up, upIso * 0.65, upIso * 1.15);

  const availR = Math.max(0.08, 0.985 * size.crownRadius - baseClumpR * 0.72);
  let across = maxRawR > 0.04 ? availR / maxRawR : up;
  across = clamp(across, Math.min(0.28, up * 0.45), Math.max(2.4, up * 2.2));
  if (stand && closedness(stand, 0, 0) > 0.45) {
    across = Math.min(across, up * 1.55);
  }

  // 2. Build src children adjacency to extract clean root-collar stems & continuing order-0 axes
  const children: number[][] = Array.from({ length: srcN }, () => []);
  for (let i = 1; i < srcN; i++) {
    const p = src.parent[i];
    if (p >= 0) children[p].push(i);
  }

  const subtreeMaxY = new Float32Array(srcN);
  for (let i = 0; i < srcN; i++) subtreeMaxY[i] = src.y[i] * up;
  for (let i = srcN - 1; i >= 1; i--) {
    const p = src.parent[i];
    if (p >= 0 && subtreeMaxY[i] > subtreeMaxY[p]) subtreeMaxY[p] = subtreeMaxY[i];
  }
  const pruneUnderstory = shelter > 0.15;
  const pruneFloor = floor;

  const reqStems = options.singleStem
    ? 1
    : options.footStems !== undefined
      ? clamp(Math.round(options.footStems), 1, 16)
      : undefined;

  // Identify raw basal stems attached to root node 0
  const rootKids = [...children[0]];
  const effStems = reqStems ?? (rootKids.length >= 2 ? rootKids.length : 1);
  const singleClearY = options.singleStem ? Math.max(size.crownBase, 1.3716) : 0;
  const stemMinTop = Math.min(size.height * 0.85, Math.max(hostFoot ? 1.48 : 0.48, singleClearY));

  const wood: WoodPt[] = [];
  const remap = new Int32Array(srcN).fill(-1);

  const promoteStemChain = (startIdx: number): Set<number> => {
    const stemNodes = new Set<number>();
    let cur = startIdx;
    while (cur >= 0) {
      stemNodes.add(cur);
      const kids = children[cur];
      if (kids.length === 0) break;
      const curY = src.y[cur] * up;
      // Follow existing order-0 continuation first, or thickest upward child below stemMinTop
      let next = kids.find((k) => src.order[k] === 0);
      if (next === undefined && curY < stemMinTop) {
        let bestScore = -Infinity;
        for (const k of kids) {
          const dy = src.y[k] - src.y[cur];
          const sc = src.radius[k] * (0.55 + 0.45 * clamp(dy / Math.max(0.05, Math.hypot(src.x[k] - src.x[cur], dy, src.z[k] - src.z[cur])), -0.2, 1));
          if (sc > bestScore) {
            bestScore = sc;
            next = k;
          }
        }
      }
      if (next === undefined) break;
      cur = next;
    }
    return stemNodes;
  };

  if (effStems >= 2 && rootKids.length >= 1) {
    // Emit K separate root foot nodes (parent = -1, order = 0) on a shared root plate so TreeFoot & FOOT_CUTS match geometry.ts
    const K = effStems;
    const stemSets: Set<number>[] = [];
    for (let s = 0; s < K; s++) {
      const seedChild = rootKids[s % rootKids.length];
      stemSets.push(s < rootKids.length ? promoteStemChain(seedChild) : new Set<number>());
    }

    const emitStemSubtree = (rootChildIdx: number, stemOrdinal: number, azOverride?: number) => {
      const ch = rootKids[rootChildIdx];
      const baseAz = azOverride ?? Math.atan2(src.z[ch], src.x[ch]);
      const rPlate =
        sp.architecture === "shrub"
          ? (size.crownRadius / 3) * Math.sqrt((stemOrdinal + 0.5) / K)
          : size.trunkRadius * 0.28;
      const footIdx = wood.length;
      wood.push({
        parent: -1,
        order: 0,
        x: rPlate * Math.cos(baseAz),
        y: 0,
        z: rPlate * Math.sin(baseAz),
        radius: Math.max(src.radius[ch], src.radius[0] / Math.sqrt(K)),
      });

      const stemSet = stemSets[stemOrdinal];
      let highestStemIdx = footIdx;
      const stack: Array<{ srcIdx: number; dstParent: number }> = [{ srcIdx: ch, dstParent: footIdx }];
      while (stack.length > 0) {
        const { srcIdx, dstParent } = stack.pop()!;
        const isStemAxis = stemSet.has(srcIdx);
        const ord = isStemAxis ? 0 : Math.max(1, src.order[srcIdx]);
        if (pruneUnderstory && ord >= 1 && subtreeMaxY[srcIdx] < pruneFloor) continue;
        const dstIdx = wood.length;
        const x = wood[footIdx].x + src.x[srcIdx] * across;
        const z = wood[footIdx].z + src.z[srcIdx] * across;
        const y = src.y[srcIdx] * up;
        wood.push({
          parent: dstParent,
          order: ord,
          x,
          y,
          z,
          radius: src.radius[srcIdx],
        });
        if (remap[srcIdx] < 0) remap[srcIdx] = dstIdx;
        if (isStemAxis && y > wood[highestStemIdx].y) highestStemIdx = dstIdx;
        const kids = children[srcIdx];
        for (let qi = kids.length - 1; qi >= 0; qi--) {
          stack.push({ srcIdx: kids[qi], dstParent: dstIdx });
        }
      }
      // Guarantee stem axis reaches past stemMinTop so FOOT_CUTS subdivides through foot.top cleanly
      if (wood[highestStemIdx].y < stemMinTop) {
        const prev = wood[highestStemIdx];
        const ext = wood.length;
        wood.push({
          parent: highestStemIdx,
          order: 0,
          x: prev.x + (stemMinTop - prev.y) * 0.14 * Math.cos(baseAz),
          y: stemMinTop,
          z: prev.z + (stemMinTop - prev.y) * 0.14 * Math.sin(baseAz),
          radius: Math.max(0.004, prev.radius * 0.72),
        });
        remap[ch] = remap[ch] >= 0 ? remap[ch] : ext;
      }
    };

    for (let s = 0; s < K; s++) {
      if (s < rootKids.length) {
        emitStemSubtree(s, s);
      } else {
        // Extra requested root stems beyond simulated rootKids: synthesize clean ascending shoot
        const az = (s * 2.399963229728653) % (Math.PI * 2);
        const rPlate =
          sp.architecture === "shrub"
            ? (size.crownRadius / 3) * Math.sqrt((s + 0.5) / K)
            : size.trunkRadius * 0.28;
        const rFoot = Math.max(0.005, src.radius[0] / Math.sqrt(K));
        const fIdx = wood.length;
        wood.push({ parent: -1, order: 0, x: rPlate * Math.cos(az), y: 0, z: rPlate * Math.sin(az), radius: rFoot });
        const topH = Math.min(size.height * 0.92, Math.max(stemMinTop, 0.55 * size.height));
        const mid = wood.length;
        wood.push({
          parent: fIdx,
          order: 0,
          x: rPlate * Math.cos(az) + 0.16 * size.crownRadius * Math.cos(az),
          y: 0.5 * topH,
          z: rPlate * Math.sin(az) + 0.16 * size.crownRadius * Math.sin(az),
          radius: rFoot * 0.75,
        });
        wood.push({
          parent: mid,
          order: 0,
          x: rPlate * Math.cos(az) + 0.28 * size.crownRadius * Math.cos(az),
          y: topH,
          z: rPlate * Math.sin(az) + 0.28 * size.crownRadius * Math.sin(az),
          radius: rFoot * 0.35,
        });
      }
    }
  } else {
    // Single-stem (or standard natural trunk) extraction starting at node 0
    const mainStemSet = rootKids.length > 0 ? promoteStemChain(rootKids[0]) : new Set<number>([0]);
    mainStemSet.add(0);

    wood.push({
      parent: -1,
      order: 0,
      x: 0,
      y: 0,
      z: 0,
      radius: src.radius[0],
    });
    remap[0] = 0;

    let highestStemIdx = 0;
    const queue: number[] = [...rootKids];
    for (let qi = 0; qi < queue.length; qi++) {
      const i = queue[qi];
      const spParent = src.parent[i];
      const dstParent = spParent >= 0 ? remap[spParent] : 0;
      if (dstParent < 0) continue;

      const y = src.y[i] * up;
      const onMainStem = mainStemSet.has(i);
      const ord = onMainStem ? 0 : Math.max(1, src.order[i]);
      if (pruneUnderstory && ord >= 1 && subtreeMaxY[i] < pruneFloor) continue;

      // Honor singleStem collar clearance below max(crownBase, 1.3716)
      if (options.singleStem && ord > 0 && wood[dstParent].order === 0 && wood[dstParent].y < singleClearY - 1e-4) {
        continue;
      }

      const upright = options.singleStem && ord === 0 && y <= singleClearY;
      const x = upright ? 0 : src.x[i] * across;
      const z = upright ? 0 : src.z[i] * across;
      const dstIdx = wood.length;
      wood.push({
        parent: dstParent,
        order: ord,
        x,
        y,
        z,
        radius: src.radius[i],
      });
      remap[i] = dstIdx;
      if (ord === 0 && y > wood[highestStemIdx].y) highestStemIdx = dstIdx;

      for (const ch of children[i]) queue.push(ch);
    }

    // Ensure main order-0 trunk reaches at least stemMinTop
    if (wood[highestStemIdx].y < stemMinTop) {
      const prev = wood[highestStemIdx];
      wood.push({
        parent: highestStemIdx,
        order: 0,
        x: options.singleStem ? 0 : prev.x,
        y: stemMinTop,
        z: options.singleStem ? 0 : prev.z,
        radius: Math.max(0.004, prev.radius * 0.72),
      });
    }
  }

  // 3. Subdivide every `order === 0` segment at `FOOT_CUTS` / flare / breast cuts so geometry.ts & foot.ts agree within < 5 mm
  const cuts = [...(hostFoot ? FOOT_CUTS : [0.25 * hf, 0.65 * hf, 1.5 * hf]), bh].sort((a, b) => a - b);
  const subWood: WoodPt[] = [];
  const subMap = new Int32Array(wood.length).fill(-1);
  for (let i = 0; i < wood.length; i++) {
    const pt = wood[i];
    let pIdx = pt.parent < 0 ? -1 : subMap[pt.parent];
    if (pIdx >= 0 && pt.order === 0 && subWood[pIdx].order === 0 && pt.y > subWood[pIdx].y + 1e-5) {
      const start = subWood[pIdx];
      for (const cut of cuts) {
        if (cut <= start.y + 1e-5 || cut >= pt.y - 1e-5) continue;
        const t = (cut - start.y) / (pt.y - start.y);
        const upright = options.singleStem && cut <= singleClearY;
        subWood.push({
          parent: pIdx,
          order: 0,
          x: upright ? 0 : start.x + t * (pt.x - start.x),
          y: cut,
          z: upright ? 0 : start.z + t * (pt.z - start.z),
          radius: start.radius + t * (pt.radius - start.radius),
        });
        pIdx = subWood.length - 1;
      }
    }
    subMap[i] = subWood.length;
    subWood.push({ ...pt, parent: pIdx });
  }

  // 4. Build final `Skeleton`, apply basal flare & normalize cross-sectional area at breast height to `size.trunkRadius`
  const skCount = subWood.length;
  const sk: Skeleton = {
    count: skCount,
    x: new Float32Array(skCount),
    y: new Float32Array(skCount),
    z: new Float32Array(skCount),
    radius: new Float32Array(skCount),
    parent: new Int32Array(skCount),
    order: new Uint8Array(skCount),
    limb: new Int32Array(skCount),
    along: new Float32Array(skCount),
  };

  let areaAtBreast = 0;
  for (let i = 0; i < skCount; i++) {
    const n = subWood[i];
    const p = n.parent;
    const flareMul = n.order === 0 && !options.singleStem ? 1 + (0.30 + 0.35 * (sp.buttress ?? 0)) * Math.exp(-n.y / Math.max(0.05, hf)) : 1;
    sk.x[i] = n.x;
    sk.y[i] = n.y;
    sk.z[i] = n.z;
    sk.parent[i] = p;
    sk.order[i] = n.order;
    sk.radius[i] = Math.max(0.0018, n.radius * flareMul);

    if (p < 0) {
      sk.limb[i] = i;
      sk.along[i] = 0;
    } else {
      sk.along[i] = sk.along[p] + Math.hypot(n.x - subWood[p].x, n.y - subWood[p].y, n.z - subWood[p].z);
      sk.limb[i] = n.order > 0 && subWood[p].order === 0 ? i : sk.limb[p];
      if (n.order === 0 && subWood[p].y <= bh && n.y >= bh) {
        const span = Math.max(1e-5, n.y - subWood[p].y);
        const t = clamp((bh - subWood[p].y) / span, 0, 1);
        const rb = sk.radius[p] + t * (sk.radius[i] - sk.radius[p]);
        areaAtBreast += rb * rb;
      }
    }
  }
  if (areaAtBreast <= 0) {
    let fallbackR = 0;
    for (let i = 0; i < skCount; i++) if (sk.order[i] === 0 && sk.radius[i] > fallbackR) fallbackR = sk.radius[i];
    areaAtBreast = Math.max(1e-6, fallbackR * fallbackR);
  }
  const skKids = new Uint8Array(skCount);
  for (let i = 1; i < skCount; i++) if (sk.parent[i] >= 0) skKids[sk.parent[i]] = 1;

  const rScale = clamp(size.trunkRadius / Math.sqrt(areaAtBreast), 0.25, 3.2);
  const tipScale = clamp(Math.pow(rScale, 0.35), 0.60, 1.15);
  const maxTerminalR = isPine ? 0.0052 : 0.0042;
  for (let i = 0; i < skCount; i++) {
    if (sk.order[i] === 0) {
      sk.radius[i] = Math.max(0.0015, sk.radius[i] * rScale);
    } else {
      const ordBlend = clamp((sk.order[i] - 1) / 2.2, 0, 1);
      const s = rScale * (1 - ordBlend) + tipScale * ordBlend;
      let r = Math.max(0.0015, sk.radius[i] * s);
      if (!skKids[i] && sk.order[i] >= 2) r = Math.min(r, maxTerminalR);
      sk.radius[i] = r;
    }
  }
  // Remap indices inside `remap` through `subMap` for clump attachment
  for (let i = 0; i < srcN; i++) {
    if (remap[i] >= 0) remap[i] = subMap[remap[i]];
  }
  // Enforce monotonic parent >= child radius invariant
  for (let i = skCount - 1; i >= 1; i--) {
    const p = sk.parent[i];
    if (p >= 0 && sk.radius[p] < sk.radius[i]) sk.radius[p] = sk.radius[i];
  }

  // 5. Build foliage `Clumps` aligned to fitted skeleton nodes (with area accumulation & zero naked limbs)
  const pool: RawClump[] = [];
  const coveredNodes = new Set<number>();

  if (tw.count > 0) {
    if (isWeeping || isShrub || size.height <= 7.5) {
      for (let k = 0; k < tw.count; k++) {
        const dstNode = tw.nodeIndex[k] >= 0 && tw.nodeIndex[k] < srcN ? remap[tw.nodeIndex[k]] : -1;
        const attach = dstNode >= 0 ? dstNode : 0;
        const p = sk.parent[attach];
        const wTw = isWeeping ? 0.65 : 0.52;
        const cx = dstNode >= 0 ? (1 - wTw) * sk.x[attach] + wTw * (tw.x[k] * across) : tw.x[k] * across;
        const cy = dstNode >= 0 ? (1 - wTw) * sk.y[attach] + wTw * (tw.y[k] * up) : tw.y[k] * up;
        const cz = dstNode >= 0 ? (1 - wTw) * sk.z[attach] + wTw * (tw.z[k] * across) : tw.z[k] * across;
        const rk = clamp(baseClumpR * (0.76 + 0.42 * tw.sky[k]), 0.10, maxInitClumpR);
        const twigDir = p >= 0 ? norm3(sk.x[attach] - sk.x[p], sk.y[attach] - sk.y[p], sk.z[attach] - sk.z[p]) : norm3(tw.dx[k], tw.dy[k], tw.dz[k]);
        pool.push({
          node: attach,
          x: cx,
          y: cy,
          z: cz,
          r: rk,
          baseR: rk,
          initArea: rk * rk,
          tx: twigDir[0],
          ty: twigDir[1],
          tz: twigDir[2],
          nx: tw.lobeNx[k],
          ny: tw.lobeNy[k],
          nz: tw.lobeNz[k],
          sky: tw.sky[k],
        });
        coveredNodes.add(attach);
      }
    } else {
      interface NodeClumpAgg extends RawClump {
        area: number;
      }
      const byNode = new Map<number, NodeClumpAgg>();
      for (let k = 0; k < tw.count; k++) {
        const dstNode = tw.nodeIndex[k] >= 0 && tw.nodeIndex[k] < srcN ? remap[tw.nodeIndex[k]] : -1;
        const attach = dstNode >= 0 ? dstNode : 0;
        const p = sk.parent[attach];
        const cx = dstNode >= 0 ? sk.x[attach] : tw.x[k] * across;
        const cy = dstNode >= 0 ? sk.y[attach] : tw.y[k] * up;
        const cz = dstNode >= 0 ? sk.z[attach] : tw.z[k] * across;
        const rk = clamp(baseClumpR * (0.72 + 0.44 * tw.sky[k]) * clamp(tw.scale[k], 0.78, 1.24), 0.10, maxInitClumpR);
        const a = rk * rk;
        const prev = byNode.get(attach);
        if (prev) {
          prev.area += a;
          prev.nx += tw.lobeNx[k] * a;
          prev.ny += tw.lobeNy[k] * a;
          prev.nz += tw.lobeNz[k] * a;
          if (tw.sky[k] > prev.sky) prev.sky = tw.sky[k];
        } else {
          const twigDir = p >= 0 ? norm3(sk.x[attach] - sk.x[p], sk.y[attach] - sk.y[p], sk.z[attach] - sk.z[p]) : norm3(tw.dx[k], tw.dy[k], tw.dz[k]);
          byNode.set(attach, {
            node: attach,
            x: cx,
            y: cy,
            z: cz,
            r: rk,
            baseR: rk,
            initArea: a,
            tx: twigDir[0],
            ty: twigDir[1],
            tz: twigDir[2],
            nx: tw.lobeNx[k] * a,
            ny: tw.lobeNy[k] * a,
            nz: tw.lobeNz[k] * a,
            sky: tw.sky[k],
            area: a,
          });
          coveredNodes.add(attach);
        }
      }
      for (const agg of byNode.values()) {
        const n = norm3(agg.nx, agg.ny, agg.nz);
        pool.push({
          node: agg.node,
          x: agg.x,
          y: agg.y,
          z: agg.z,
          r: agg.baseR,
          baseR: agg.baseR,
          initArea: agg.area,
          tx: agg.tx,
          ty: agg.ty,
          tz: agg.tz,
          nx: n[0],
          ny: n[1],
          nz: n[2],
          sky: agg.sky,
        });
      }
    }
  }

  // Guarantee zero naked terminal branches: every living terminal branch tip carries a clump
  const midY = 0.5 * (size.crownBase + size.height);
  for (let i = 1; i < skCount; i++) {
    if (skKids[i] || sk.order[i] < 1) continue;
    if (coveredNodes.has(i)) continue;
    const p = sk.parent[i];
    if (p >= 0 && coveredNodes.has(p)) {
      const segLen2 = (sk.x[i] - sk.x[p]) ** 2 + (sk.y[i] - sk.y[p]) ** 2 + (sk.z[i] - sk.z[p]) ** 2;
      if (segLen2 <= 0.35 * 0.35) continue;
    }
    const twigDir = p >= 0 ? norm3(sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p]) : ([0, 1, 0] as [number, number, number]);
    const out = norm3(sk.x[i], sk.y[i] - midY, sk.z[i]);
    const rk = clamp(0.82 * baseClumpR, 0.10, maxInitClumpR);
    pool.push({
      node: i,
      x: sk.x[i],
      y: sk.y[i],
      z: sk.z[i],
      r: rk,
      baseR: rk,
      initArea: rk * rk,
      tx: twigDir[0],
      ty: twigDir[1],
      tz: twigDir[2],
      nx: out[0],
      ny: out[1],
      nz: out[2],
      sky: 0.72,
    });
    coveredNodes.add(i);
  }

  if (pool.length === 0) {
    return {
      size,
      skeleton: sk,
      clumps: {
        count: 0,
        x: new Float32Array(0),
        y: new Float32Array(0),
        z: new Float32Array(0),
        radius: new Float32Array(0),
        nx: new Float32Array(0),
        ny: new Float32Array(0),
        nz: new Float32Array(0),
        node: new Int32Array(0),
        depth: new Float32Array(0),
        tx: new Float32Array(0),
        ty: new Float32Array(0),
        tz: new Float32Array(0),
      },
      forkSections: "areaWeighted",
      ...(sp.buttress ? { buttress: sp.buttress } : {}),
      ...(options.singleStem ? { singleStem: true } : {}),
    };
  }

  // Select crown-skyline extrema and uncovered scaffold terminals as `preferred`
  const preferred = new Set<RawClump>();
  let topSite = pool[0];
  let botSite = pool[0];
  let outSite = pool[0];
  let topVal = -Infinity;
  let botVal = -Infinity;
  let outVal = -Infinity;
  for (const c of pool) {
    const tv = c.y + c.r;
    const bv = c.r - c.y;
    const ov = Math.hypot(c.x, c.z) + c.r;
    if (tv > topVal) {
      topVal = tv;
      topSite = c;
    }
    if (bv > botVal) {
      botVal = bv;
      botSite = c;
    }
    if (ov > outVal) {
      outVal = ov;
      outSite = c;
    }
    if (isWhorledConifer && sk.order[c.node] <= 1 && c.y >= 0.78 * size.height) {
      preferred.add(c);
    }
  }
  preferred.add(topSite);
  preferred.add(botSite);
  preferred.add(outSite);

  if (!isWeeping) {
    const coveredPath = new Uint8Array(skCount);
    const markPath = (node: number) => {
      for (let i = node; i >= 0 && !coveredPath[i]; i = sk.parent[i]) coveredPath[i] = 1;
    };
    for (const c of preferred) markPath(c.node);
    const lastCovered = new Float32Array(skCount);
    const gapAlong = clamp(size.height * 0.065, 0.28, 1.10);
    while (preferred.size < 180) {
      for (let i = 0; i < skCount; i++) {
        const p = sk.parent[i];
        lastCovered[i] = coveredPath[i] || p < 0 ? sk.along[i] : lastCovered[p];
      }
      let best: RawClump | undefined;
      let bestReach = gapAlong;
      for (const c of pool) {
        if (preferred.has(c)) continue;
        const reach = sk.along[c.node] - lastCovered[c.node];
        if (reach > bestReach) {
          bestReach = reach;
          best = c;
        }
      }
      if (!best) break;
      preferred.add(best);
      markPath(best.node);
    }
  }

  // 3D voxel-pocket stratification + shareArea thinning
  const budget = isWeeping
    ? Math.min(820, Math.max(360, pool.length))
    : isShrub || size.height <= 7.5
      ? Math.round(240 + 40 * (1 - sp.openness))
      : isPine
        ? sp.shootFlushes === "multiple"
          ? 420
          : 300
        : isWhorledConifer
          ? Math.round(235 + 50 * (1 - sp.openness))
          : Math.round(220 + 65 * (1 - sp.openness));
  const gap = isWeeping
    ? 0.22
    : isWhorledConifer
      ? 0.16 + 0.10 * sp.openness
      : isShrub || size.height <= 7.5
        ? 0.12 + 0.06 * sp.openness
        : isPine
          ? 0.34 + 0.14 * sp.openness
          : 0.36 + 0.16 * sp.openness;

  const rest = pool.filter((c) => !preferred.has(c)).sort((a, b) => b.sky - a.sky);
  const span = 1.28 * Math.cbrt(Math.max(0.2, size.crownRadius ** 2 * Math.max(0.5, depth)) / Math.max(1, budget));
  const pockets = new Set<string>();
  const pocketReps: RawClump[] = [];
  const pocketRest: RawClump[] = [];
  for (const c of rest) {
    const key = `${Math.floor(c.x / span)},${Math.floor(c.y / span)},${Math.floor(c.z / span)}`;
    if (!pockets.has(key)) {
      pockets.add(key);
      pocketReps.push(c);
    } else {
      pocketRest.push(c);
    }
  }
  const ordered: RawClump[] = [...preferred, ...pocketReps, ...pocketRest];

  const kept: RawClump[] = [];
  const accumArea: number[] = [];
  for (const c of ordered) {
    const isPref = preferred.has(c);
    let nearest = -1;
    let bestRatio2 = !isPref && kept.length >= budget ? 9 : 1;
    if (!isPref) {
      for (let g = 0; g < kept.length; g++) {
        const o = kept[g];
        const d = gap * (c.r + o.r);
        const dist2 = (c.x - o.x) ** 2 + (c.y - o.y) ** 2 + (c.z - o.z) ** 2;
        if (dist2 >= bestRatio2 * d * d) continue;
        nearest = g;
        bestRatio2 = dist2 / (d * d);
      }
    }
    if (nearest >= 0) {
      accumArea[nearest] += c.initArea * (bestRatio2 < 1 ? 0.62 + 0.38 * bestRatio2 : 1 / Math.sqrt(bestRatio2));
    } else if (kept.length < budget || isPref) {
      kept.push({ ...c });
      accumArea.push(c.initArea);
    }
  }

  const maxExpand = isWeeping ? 1.35 : isWhorledConifer ? 1.85 : isPine ? 1.55 : isShrub || size.height <= 7.5 ? 2.2 : 1.75;
  for (let g = 0; g < kept.length; g++) {
    const c = kept[g];
    const room = Math.max(
      c.baseR,
      Math.min(
        size.height * 1.03 - c.y + 0.25 * baseClumpR,
        size.crownRadius * 1.05 - Math.hypot(c.x, c.z) + 0.25 * baseClumpR,
      ),
    );
    c.r = clamp(Math.max(c.baseR, Math.min(maxExpand * c.baseR, maxClumpR, room, Math.sqrt(accumArea[g]))), 0.10, maxClumpR);
  }

  const m = kept.length;
  const clumps: Clumps = {
    count: m,
    x: new Float32Array(m),
    y: new Float32Array(m),
    z: new Float32Array(m),
    radius: new Float32Array(m),
    nx: new Float32Array(m),
    ny: new Float32Array(m),
    nz: new Float32Array(m),
    node: new Int32Array(m),
    depth: new Float32Array(m),
    tx: new Float32Array(m),
    ty: new Float32Array(m),
    tz: new Float32Array(m),
  };

  for (let k = 0; k < m; k++) {
    const c = kept[k];
    clumps.x[k] = c.x;
    clumps.y[k] = c.y;
    clumps.z[k] = c.z;
    clumps.radius[k] = c.r;
    clumps.node[k] = c.node;
    let gx = c.x / Math.max(0.2, size.crownRadius) + 0.30 * c.tx;
    let gy = 0.48 + clamp((c.y - size.crownBase) / Math.max(0.2, depth), 0, 1) * 0.42;
    let gz = c.z / Math.max(0.2, size.crownRadius) + 0.30 * c.tz;
    let cover = 0;
    for (let j = 0; j < m; j++) {
      if (j === k) continue;
      const o = kept[j];
      const dx = c.x - o.x;
      const dy = c.y - o.y;
      const dz = c.z - o.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      const spanN = 1.65 * (c.r + o.r);
      if (d2 >= spanN * spanN || d2 < 1e-10) continue;
      const d = Math.sqrt(d2);
      const w = (1 - d / spanN) ** 2;
      gx += (dx / d) * w;
      gy += (dy / d) * w;
      gz += (dz / d) * w;
      cover += w * (dy <= 0 ? 1 : 0.35);
    }
    const gNorm = norm3(gx, gy, gz);
    const cNorm = norm3(c.nx, c.ny, c.nz);
    const nVec = norm3(0.45 * cNorm[0] + 0.55 * gNorm[0], 0.45 * cNorm[1] + 0.55 * gNorm[1], 0.45 * cNorm[2] + 0.55 * gNorm[2]);
    clumps.nx[k] = nVec[0];
    clumps.ny[k] = nVec[1];
    clumps.nz[k] = nVec[2];
    clumps.depth[k] = clamp(0.55 * (1 - Math.exp(-cover)) + 0.45 * (1 - c.sky), 0, 1);
    clumps.tx[k] = c.tx;
    clumps.ty[k] = c.ty;
    clumps.tz[k] = c.tz;
  }

  const hardwood = sp.architecture === "broadleaf" && sp.leafKind !== "pine";
  const crownPine = sp.architecture === "broadleaf" && sp.leafKind === "pine";
  const useJoinedForks = options.joinedForks ?? ((hardwood && weep < 0.65) || crownPine);

  return {
    size,
    skeleton: sk,
    clumps,
    forkSections: "areaWeighted",
    ...(useJoinedForks ? { joinedForks: true } : {}),
    ...(sp.buttress ? { buttress: sp.buttress } : {}),
    ...(sp.pads || sp.clusters || sp.sprayHang
      ? { habit: { pads: sp.pads, clusters: sp.clusters, sprayHang: sp.sprayHang } }
      : {}),
    ...(options.singleStem ? { singleStem: true } : {}),
  };
}

/** Grow one tree using Cambium's multi-year developmental & biomechanical simulation. */
export function growCambiumTree(
  species: TreeSpecies,
  size: TreeSize,
  seed: number,
  stand?: Stand,
  options: CambiumGrowthOptions = {},
): GrownTree {
  const target = cambiumSpecimenSize(species, size);
  if (species.architecture === "palm") {
    return growPalm(species, target, seed, undefined, false, options.singleStem, options.footStems !== undefined);
  }
  const sp = habitAt(species, target);
  const compiled = speciesToCambiumDna(sp);
  const dna = options.dna ? clampDna({ ...compiled, ...options.dna }) : compiled;
  const singleStem = Boolean(options.singleStem) && sp.architecture !== "shrub";
  const reqStems = singleStem ? 1 : options.footStems !== undefined ? Math.max(1, Math.min(16, Math.round(options.footStems))) : undefined;
  const frac = clamp(target.height / Math.max(0.5, species.height), 0.12, 1.3);
  const years = options.years ?? Math.round(clamp(5 + (dna.matureYears - 5) * Math.pow(frac, 0.72), 5, 42));
  const sim = simulateCambiumTree(dna, seed, {
    years,
    stand,
    targetSize: target,
    computeShadows: false,
    singleStem,
    footStems: reqStems,
  });
  return fitCambiumToGrownTree(sim, sp, target, stand, {
    singleStem,
    footStems: reqStems,
    joinedForks: options.joinedForks,
  });
}
