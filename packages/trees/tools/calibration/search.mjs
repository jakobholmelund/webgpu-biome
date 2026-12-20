import { ALL_SPECIES, decodeCambiumDna as decode, encodeCambiumDna as encode, growCambiumTree, lifeStageSizes } from "../../src/index.ts";
import { Random, hashSeed } from "../../src/random.ts";
import { average, mean, measure, specimen, sweepSprays, traceFor, variantFor } from "./metrics.mjs";
import { cohortSeeds, targetFor } from "./targets.mjs";

// Search only active loci. Do not change the fork plan, life span, height,
// growth form, or the species/scan identity as a way to improve a score.
export function stages(dna) {
  const planned = dna.scaffoldPlanForks > 0 || (dna.crownEnvelope ?? 0) > 0 || (dna.appressedHabit ?? 0) > 0;
  const upright = dna.apicalDominance >= .68;
  const curtain = dna.curtainLength > .35;
  const evergreenWhorled = dna.phyllotaxis === "whorled" && dna.apicalDominance >= 0.65 && (dna.foliageRetentionYears ?? 2) > 1;
  return {
    structure: planned
      ? { scaffoldLeaderRise:.15, scaffoldSweep:.14, clearStemFraction:.04, scaffoldSpacing:.02, stemDiameterRatio:.010, lateGirth:.14, rootFlare:.14,
          crownAxisSpan:.14, crownDomeTaper:.14, boughArch:.14, boughIrregularity:.16,
          crownEnvelope:.16, appressedHabit:.14, boleTaper:.14, limbGirth:.12, lateralExtension:.12 }
      : { apicalDominance:.055, crownBreakFrac:.055, lateralPlagiotropism:.09,
          lowerLimbAngleDeg:9, branchAngleDeg:7, lateralExtension:.1, gnarl:.11,
          stemDiameterRatio:.010, lateGirth:.14, rootFlare:.14,
          ...(dna.stemDiameterRatio || dna.woodCrook ? { woodCrook:.1 } : {}) },
    boughs: { boughCoordination:.6, shadeResponse:.5 },
    branches: planned
      ? { scaffoldLoadResponse:.14, scaffoldSideBranching:.18, scaffoldDaughterRise:.13, scaffoldDaughterRatio:.09,
          leaderSuccession:.12, forkAsymmetry:.12, secondaryBranching:.12, axisTaper:.10, branchBend:.14,
          supportTaper:.10, growthMemory:.10, lateralClearance:.12, lateralLight:.12, pathReview:.08,
          limbSubdivision:.16, boughSwoop:.14, whorlTiering:.14,
          ...(!evergreenWhorled || (dna.crownEnvelope ?? 0) > 0 || (dna.limbSubdivision ?? 0) > 0 ? { twigFiligree: evergreenWhorled ? .12 : .14 } : {}),
          ...(curtain ? { curtainAiriness:.16 } : {}) }
      : { axisPersistence:.16, reiterationRate:.1, branchAngleSpread:6, internodeLen:.04, reactionWood:.13,
          boughCoordination:.14, shadeResponse:.12, lateralLight:.12, supportTaper:.10, pathReview:.08,
          ...(!evergreenWhorled || (dna.crownEnvelope ?? 0) > 0 || (dna.limbSubdivision ?? 0) > 0 ? { twigFiligree: evergreenWhorled ? .10 : .12 } : {}),
          ...(curtain ? { curtainLength:.28, curtainOrder:1, curtainAiriness:.16 } : upright ? { interwhorlRate:.16 }
            : { dorsalBranching:.22, fineBranching:.2, woodCrook:.16, scaffoldDaughterRise:.12, gapColonization:.12, lateralClearance:.12 }) },
    foliage: { ...(curtain ? {} : { crownRecruitment:.45, shootCohesion:.45, shootGapResponse:.55, innerShootReduction:.4 }), sprayFill:.25, foliageDensity:.19, foliageRetentionYears:1, subCrownClumping:.14, shadeTolerance:.08,
      roofFlattening:.12, sprayHang:.16, sprayCompactness:.12, crownLayerDepth:.14, crownLobing:.14, lowerBoughRetention:.14, ...(planned ? { fineBranching:.06 } : {}), boughShyness:.14, foliageLobeDensity:.16 },
  };
}

// Normalise distance outside each interval by its width. A zero penalty
// anywhere inside a band avoids rewarding identical trees across seeds.
export function penalties(m, target, baseline) {
  const costs = {};
  for (const [key, [lo, hi]] of Object.entries(target.ranges)) {
    if (!Number.isFinite(m[key]) || !(hi > lo)) throw Error("Bad target or measurement for " + key);
    costs[key] = Math.min(2, Math.max(0, lo - m[key], m[key] - hi) / (hi - lo));
  }
  if (m.outline != null) costs.outline = 4 * m.outline;
  if (Number.isFinite(m.crossings)) {
    costs.crossings = Math.min(2, m.crossings / Math.max(3, (baseline.crossings ?? 0) + 1));
  }
  if (target.group === "Conifers with a central leader" && Number.isFinite(m.interBoughTwigPct)) {
    costs.shyness = 0.45 * (m.interBoughTwigPct / 40);
  }
  if (target.fullnessBowl) {
    const bowlErr = (val, goal, span) => val < goal ? 1.6 * ((goal - val) / span) : 0.75 * ((val - goal) / span);
    const rSpread = target.ranges.spread;
    const goalSpread = target.photo?.rOverH ? Math.max(0.5 * (rSpread[0] + rSpread[1]), Math.min(rSpread[1] * 1.15, 2 * target.photo.rOverH)) : 0.55 * (rSpread[0] + rSpread[1]);
    let fullSum = bowlErr(m.spread, goalSpread, Math.max(0.15, rSpread[1] - rSpread[0]));
    let fullCnt = 1;
    if (Number.isFinite(m.cover) && target.ranges.cover) {
      const [lo, hi] = target.ranges.cover;
      fullSum += bowlErr(m.cover, lo + 0.65 * (hi - lo), hi - lo);
      fullCnt++;
    }
    if (Number.isFinite(m.bridge) && target.ranges.bridge) {
      const [lo, hi] = target.ranges.bridge;
      fullSum += bowlErr(m.bridge, lo + 0.60 * (hi - lo), hi - lo);
      fullCnt++;
    }
    if (Number.isFinite(m.dbh)) {
      const goalDbh = target.photo?.dbh ?? (target.group === "Spreading crowns" ? 0.068 : target.group === "Upright rounded crowns" ? 0.056 : 0.044);
      fullSum += bowlErr(m.dbh, goalDbh, Math.max(0.015, goalDbh * 0.38));
      fullCnt++;
    }
    costs.fullness = Math.min(2.4, fullSum / fullCnt);
    if (Number.isFinite(m.photoSilhouetteErr)) costs.photoShape = 3.2 * m.photoSilhouetteErr;
    if (Number.isFinite(target.photo?.skyPorosity) && !target.photo.bareOnly && Number.isFinite(m.gap)) {
      costs.photoPorosity = 1.4 * Math.abs(m.gap - target.photo.skyPorosity);
    }
    const nodeRef = target.nodeBudget ?? baseline.nodes;
    const nodeExcess = Math.max(0, m.nodes / Math.max(1, nodeRef) - 0.85);
    const clumpFloor = Math.max(650, baseline.clumps * 1.8);
    const clumpExcess = Math.max(0, (m.clumps - clumpFloor) / Math.max(1, clumpFloor));
    const sprayExcess = baseline.sprayArea > 0 ? Math.max(0, m.sprayArea / (baseline.sprayArea * 2.6) - 1) : 0;
    costs.complexity = 0.45 * nodeExcess + 0.20 * clumpExcess + 0.15 * sprayExcess;
    if (Number.isFinite(m.fineTips) && target.group !== "Conifers with a central leader") {
      const goalFine = target.group === "Spreading crowns" || target.group === "Upright rounded crowns" ? 3200
        : target.group === "Open or irregular crowns" ? 2400
        : target.group === "Hanging and arching branches" ? 2200
        : target.group === "Narrow crowns" ? 1100
        : target.group === "Shrubs and low branching" ? 900 : 700;
      costs.filigree = m.fineTips < goalFine ? Math.min(1.2, 0.85 * ((goalFine - m.fineTips) / goalFine)) : 0;
    }
    if (Number.isFinite(m.hFrac) && m.hFrac > 1.00) {
      costs.headroom = Math.min(2.0, 12 * (m.hFrac - 1.00));
    }
    if (Number.isFinite(m.woodReachRatio)) {
      const reachTarget = target.group === "Conifers with a central leader" || target.group === "Narrow crowns" ? 0.80 : 0.78;
      costs.woodReach = m.woodReachRatio < reachTarget ? Math.min(2.4, 4.5 * (reachTarget - m.woodReachRatio)) : 0;
      const ord2Min = 0.14;
      const ord3Min = target.group === "Conifers with a central leader" || target.group === "Narrow crowns" ? 0.06 : 0.10;
      costs.hierarchy = (m.order2Share < ord2Min ? 2.5 * (ord2Min - m.order2Share) : 0) +
        (m.order3Share < ord3Min ? 2.5 * (ord3Min - m.order3Share) : 0) +
        (m.taperContinuity < 0.78 ? 2.0 * (0.78 - m.taperContinuity) : 0);
      if (target.group !== "Conifers with a central leader" && target.group !== "Spreading conifers") {
        costs.hubPinch = Math.min(1.6, 1.5 * Math.max(0, m.hubPinchPenalty - 0.25));
      }
      costs.azimuth = m.azimuthalSymmetry < 0.60 ? Math.min(2.0, 3.0 * (0.60 - m.azimuthalSymmetry)) : 0;
      costs.leafScale = m.maxTwigScale > 1.24 ? Math.min(2.4, 4.0 * (m.maxTwigScale - 1.24)) : 0;
      if (target.group === "Narrow crowns" && m.fastigiateMaxWidth > 0.26) {
        costs.fastigiate = Math.min(2.4, 5.0 * (m.fastigiateMaxWidth - 0.26));
      }
    }
  } else {
    const nodeRef = target.nodeBudget ?? baseline.nodes;
    costs.complexity = 0.12 * (m.nodes / nodeRef + m.clumps / Math.max(1, baseline.clumps));
    // More projected spray area can increase fragment work even at a fixed
    // instance count. Prefer the lightest fill once the target is reached.
    if (baseline.sprayArea > 0) costs.complexity += .10 * Math.max(0,m.sprayArea / baseline.sprayArea - 1);
  }
  return costs;
}

export function grade(rows, target, base) {
  const losses = rows.map((row, i) => {
    const costs = penalties(row.metrics, target, base[i].metrics);
    return mean(Object.values(costs));
  });
  const loss = .8 * mean(losses) + .2 * Math.max(...losses);
  const metrics = average(rows.map(r => r.metrics));
  const baseline = average(base.map(r => r.metrics));
  const warnings = [];
  for (const [key, floor] of Object.entries(target.protect)) {
    if (metrics[key] < baseline[key] * floor) warnings.push(key + " below retention floor");
  }
  if (target.nodeBudget != null) {
    if (metrics.nodes > target.nodeBudget) warnings.push("nodes cost above budget");
    const maxClumps = target.fullnessBowl ? Math.max(950, baseline.clumps * 2.5) : Math.max(420, baseline.clumps * 1.5);
    if (metrics.clumps > maxClumps) warnings.push("clumps above budget");
  } else {
    for (const key of ["nodes","clumps","shoots"]) {
      if (metrics[key] > baseline[key] * 1.15) warnings.push(key + " cost above budget");
    }
  }
  const maxSprayArea = target.fullnessBowl ? Math.max(baseline.sprayArea * 4.0, 2.2) : baseline.sprayArea * 2.65;
  if (metrics.sprayArea > maxSprayArea) warnings.push("spray area above budget");
  if (metrics.footprint < baseline.footprint * .93) warnings.push("lost projected foliage");
  if (metrics.cover < baseline.cover - .025) warnings.push("lost shoot cover");
  if (metrics.bridge < baseline.bridge - .05) warnings.push("weaker crown continuity");
  if (metrics.outline > baseline.outline + .015) warnings.push("outline regression");
  if (target.fixedForks && rows.some((r,i) => r.metrics.forks !== base[i].metrics.forks)) warnings.push("fork count changed");
  if (Number.isFinite(metrics.crossings)) {
    if (target.group === "Conifers with a central leader") {
      if (metrics.crossings > 0) warnings.push("conifer bark crossings");
      if (metrics.apexClusters > Math.max(1.25, baseline.apexClusters ?? 1)) warnings.push("multi-apex brooming");
    } else if (target.nodeBudget != null && metrics.crossings > Math.max(4.5, (baseline.crossings ?? 0) * 1.05)) {
      warnings.push("crossing regression");
    }
  }
  if ((metrics.shootSteerPct ?? 0) > 70 || (metrics.sprayTrimPct ?? 0) > 70) warnings.push("non-selective shyness");
  if (target.fullnessBowl && Number.isFinite(metrics.hFrac) && target.group !== "Shrubs and low branching" && metrics.hFrac > Math.max(1.04, (baseline.hFrac ?? 1.0) + 0.015)) {
    warnings.push("height headroom exceeded");
  }
  if ((target.fullnessBowl || target.antiGaming) && Number.isFinite(metrics.woodReachRatio)) {
    const reachFloor = target.group === "Shrubs and low branching" ? 0.68 : 0.74;
    if (metrics.woodReachRatio < reachFloor) warnings.push("insufficient woody envelope reach");
    if (target.group !== "Shrubs and low branching" && (metrics.order2Share < 0.08 || metrics.order3Share < 0.04)) {
      warnings.push("two-gear hierarchy deficit");
    }
    if (metrics.taperContinuity < 0.62) warnings.push("two-gear taper cliff");
    if (metrics.azimuthalSymmetry < 0.42) warnings.push("lopsided azimuthal crown");
    if (metrics.maxTwigScale > 1.38) warnings.push("oversized leaf paddles");
    if (target.group === "Narrow crowns" && metrics.fastigiateMaxWidth > (target.maxWidthOverH ?? 0.34)) {
      warnings.push("excess fastigiate width");
    }
  }
  return { loss, metrics, losses, warnings, ms: mean(rows.map(r => r.ms)) };
}

export function seedSets(sp, seed, counts = [4,8,12]) {
  const random = new Random(seed), seen = new Set();
  const take = n => {
    const list = [];
    while (list.length < n) {
      const placement = random.u32() & 0x7fffffff;
      const actual = variantFor(sp, placement).seed;
      if (!seen.has(actual)) { seen.add(actual); list.push(placement); }
    }
    return list;
  };
  const [train, selection, test] = counts.map(take);
  return { train, selection, test };
}

export function breed(first, second, genes, rng, scale) {
  const a = decode(first), b = decode(second);
  const keys = Object.keys(genes);
  for (const k of keys) if (rng.chance(.5)) a[k] = b[k];
  const required = keys[Math.floor(rng.next() * keys.length)];
  for (const k of keys) {
    if (k !== required && !rng.chance(.23)) continue;
    const step = genes[k] * scale;
    const delta = ["curtainOrder","foliageRetentionYears"].includes(k) ? (rng.chance(.5) ? 1 : -1) : rng.range(-step, step);
    a[k] = (a[k] ?? 0) + delta;
    if (k === "stemDiameterRatio") a[k] = Math.min(0.105, Math.max(0.018, a[k]));
  }
  return encode(a);
}

// A dormant gene can yield several different codes with the same trees.
// Keep room for distinct parents and a lower-cost fallback at each stage.
export function distinctParents(ranked, limit) {
  const taken = new Set(), result = [];
  for (const trial of ranked) {
    const signature = JSON.stringify(trial.metrics);
    if (taken.has(signature)) continue;
    taken.add(signature);
    result.push(trial);
    if (result.length === limit) break;
  }
  return result;
}

export function calibrate({name, initial, seed, population, generations, fillOnly=false, competition=false, boughs=false, selectionOnly=false, testCount}) {
  if ([fillOnly, competition, boughs].filter(Boolean).length > 1) throw Error("Choose a single DNA sweep");
  const sp = ALL_SPECIES.find(s => s.name === name);
  if (!sp?.dna || sp.architecture === "palm") throw Error("Not a Cambium candidate: " + name);
  const catalogueBase = sp.dna;
  const baseline = initial ?? catalogueBase;
  const dna = decode(baseline);
  if (initial && dna.name !== name) throw Error("Baseline species mismatch for " + name);
  const t = targetFor(sp);
  const baseDna = decode(catalogueBase);
  const useCohortPool = !fillOnly && !competition && !boughs && selectionOnly;
  const target = {
    ...t,
    fullnessBowl: useCohortPool,
    nodeBudget: useCohortPool ? t.nodeBudget : undefined,
    fixedForks: useCohortPool ? false : !!baseDna.scaffoldPlanForks,
  };
  const rng = new Random(hashSeed(seed) ^ ALL_SPECIES.indexOf(sp));
  const seeds = seedSets(sp, seed, [4, 8, testCount ?? (selectionOnly ? 4 : 12)]);
  const cache = new Map();
  const sample = (code, list) => list.map(s => {
    const key = code + ":" + s;
    if (!cache.has(key)) cache.set(key, specimen(sp, code, s));
    return cache.get(key);
  });
  const refCode = useCohortPool ? catalogueBase : baseline;
  const rank = (code, list) => {
    try {
      return { code, ...grade(sample(code,list), target, sample(refCode,list)) };
    } catch (err) {
      if (String(err?.message ?? err).includes("Empty specimen")) {
        return { code, loss: 999, metrics: { nodes: 0, clumps: 0, shoots: 0 }, losses: list.map(() => 999), warnings: ["empty specimen"], ms: 0 };
      }
      throw err;
    }
  };
  const best = candidates => candidates.filter(c => !c.warnings.length).sort((a,b) => a.loss - b.loss);
  const history = [];
  const reserves = new Set();
  let pool;
  if (competition || boughs) {
    // The geometry changes, so each strength needs a fresh simulation.
    const codes = new Set([baseline]);
    const genes = boughs ? ["boughCoordination","shadeResponse"] : ["crownRecruitment","shootCohesion"];
    for (const first of [0, .5, 1]) for (const second of [0, .5, 1]) {
      codes.add(encode({...dna, [genes[0]]:first, [genes[1]]:second}));
    }
    const ranked = [...codes].map(code => rank(code,seeds.train));
    pool = distinctParents(best(ranked),4);
    history.push({stage:boughs ? "boughs" : "competition", generation:1, trials:codes.size-1, loss:pool[0].loss,
      rejected:ranked.filter(o => o.warnings.length).length});
  } else if (fillOnly) {
    const unfilled = encode({...dna,sprayFill:0});
    const codes = [...new Set([baseline, ...[0,.125,.25,.375,.5,.625,.75,1].map(sprayFill=>encode({...dna,sprayFill}))])];
    const prefill = (choices,list) => {
      const strengths = choices.map(c=>decode(c).sprayFill);
      for (const s of list) {
        const rows = sweepSprays(sp,unfilled,s,strengths);
        choices.forEach((c,i)=>cache.set(c+":"+s,rows[i]));
      }
    };
    prefill(codes,seeds.train);
    const ranked = codes.map(c=>rank(c,seeds.train));
    pool = best(ranked).slice(0,4);
    history.push({stage:"sprayFill", generation:1, trials:codes.length-1, loss:pool[0].loss,
      rejected:ranked.filter(r=>r.warnings.length).length});
    prefill([...new Set([baseline,...pool.map(c=>c.code)])],seeds.selection);
  } else if (useCohortPool) {
    const seedCodes = [...new Set([catalogueBase, baseline, ...cohortSeeds(sp, baseDna, target.group).map(encode)])];
    const ranked = seedCodes.map(c => rank(c, seeds.train));
    const eligible = best(ranked);
    pool = distinctParents(eligible.length ? eligible : ranked.sort((a,b) => a.loss - b.loss), 4);
    for (const r of pool) reserves.add(r.code);
  } else {
    pool = [rank(baseline, seeds.train)];
  }
  for (const [stage, genes] of Object.entries(fillOnly || competition || boughs ? {} : stages(decode(pool[0].code)))) {
    for (let g = 0; g < generations; g++) {
      const batch = new Set();
      const parent = () => pool[Math.floor(rng.next() ** 2 * pool.length)].code;
      for (let i = 0; i < 10 * population && batch.size < population; i++) {
        const code = breed(parent(), parent(), genes, rng, 1 / (1 + .4 * g));
        if (!cache.has(code + ":" + seeds.train[0])) batch.add(code);
      }
      const offspring = [...batch].map(code => rank(code, seeds.train));
      const ranked = best([...pool,...offspring]);
      if (ranked.length) pool = distinctParents(ranked,4);
      if (g === generations-1) {
        const baselineMetrics = rank(refCode,seeds.train).metrics;
        const fallback = ranked.find(r => r.code !== refCode &&
          r.metrics.nodes <= baselineMetrics.nodes * 1.05 && r.metrics.shoots <= baselineMetrics.shoots * 1.05);
        if (fallback) reserves.add(fallback.code);
        reserves.add(pool[0].code);
      }
      history.push({stage, generation:g+1, trials:batch.size, loss:pool[0].loss, rejected:offspring.filter(o => o.warnings.length).length});
    }
  }
  // Finalist selection is complete before any test geometry is generated.
  const shortlist = [...new Set([refCode, ...pool.map(c => c.code), ...reserves])].map(code => rank(code, seeds.selection));
  // Show the best eligible alternative even when the selection set favours
  // the starting tree. Never describe a loss or an identical code as a win.
  const eligibleSel = best(shortlist.filter(c => c.code !== refCode));
  const alternative = eligibleSel[0] ?? shortlist.filter(c => c.code !== refCode).sort((a,b) => a.warnings.length - b.warnings.length || a.loss - b.loss)[0];
  const selected = (fillOnly ? best(shortlist)[0] : alternative)?.code ?? refCode;
  const wonSelection = selected !== refCode && best(shortlist)[0]?.code === selected;
  const report = (code, evalSeeds) => {
    const rows = sample(code, evalSeeds);
    const emptyStages = [];
    const ages = lifeStageSizes(sp).map(({ key, size }, i) => {
      const tree = growCambiumTree({...sp,dna:code}, size, i+1);
      if (!tree.skeleton.count || !tree.clumps.count || !(tree.size.height > 0)) {
        emptyStages.push(key);
        return {key, height:size.height, spread:0, base:0, nodes:tree.skeleton.count, empty:true};
      }
      const { spread, base, nodes } = measure(tree);
      return {key, height:size.height, spread, base, nodes};
    });
    const graded = grade(rows, target, sample(refCode,evalSeeds));
    if (emptyStages.length) graded.warnings.push(`empty juvenile stage (${emptyStages.join(",")})`);
    return {code, ...graded, rows, ages};
  };
  const evalSet = selectionOnly ? seeds.selection : seeds.test;
  const before = report(refCode, evalSet), after = report(selected, evalSet);
  const wins = after.losses.filter((loss,i) => loss < before.losses[i]).length;
  const finalDna = decode(selected);
  const changed = Object.fromEntries(Object.keys(finalDna).filter(k =>
    typeof baseDna[k] === "number" && baseDna[k] !== finalDna[k]).map(k => [k,[baseDna[k],finalDna[k]]]));
  const passes = wonSelection && !after.warnings.length && wins > evalSet.length / 2 && after.loss < before.loss;
  return {name, height:sp.height, fillOnly, competition, boughs, selectionOnly, wonSelection, passes, seed, population, generations, seeds, target, changed, trace:traceFor(name)?.photo,
    baselineSource:initial ? "Prior trial" : "Catalogue", evaluations:cache.size, history, shortlist, before, after, wins};
}

// Keep a compact review queue beside the full seed-by-seed audit trail.
export function summaryCsv(rows) {
  const headings = ["species","group","targets","photo_outline","selection_win","paired_wins","test_seeds",
    "baseline_loss","trial_loss","checks_passed","guards","changed_genes","seed","cover_before","cover_after","bridge_before","bridge_after","spray_fill","crown_recruitment","shoot_cohesion","shoot_gap_response","inner_shoot_reduction","bough_coordination","shade_response"];
  const fields = r => [
    r.name, r.target.group, r.target.provisional ? "provisional" : "pilot",
    !!r.trace, r.wonSelection, r.wins, r.seeds.test.length, r.before.loss, r.after.loss,
    r.passes, r.after.warnings.join(" / "), Object.keys(r.changed).length, r.seed,
    r.before.metrics?.cover,r.after.metrics?.cover,r.before.metrics?.bridge,r.after.metrics?.bridge,r.changed.sprayFill?.[1],
    r.changed.crownRecruitment?.[1],r.changed.shootCohesion?.[1],r.changed.shootGapResponse?.[1],r.changed.innerShootReduction?.[1],r.changed.boughCoordination?.[1],r.changed.shadeResponse?.[1],
  ];
  const escape = value => typeof value === "string" ? '"' + value.replaceAll('"','""') + '"' : value;
  return [headings.join(","), ...rows.map(r => fields(r).map(escape).join(","))].join("\n") + "\n";
}
