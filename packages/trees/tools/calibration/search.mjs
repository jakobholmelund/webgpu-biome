import { ALL_SPECIES, decodeCambiumDna as decode, encodeCambiumDna as encode, growCambiumTree, lifeStageSizes } from "../../src/index.ts";
import { Random, hashSeed } from "../../src/random.ts";
import { average, mean, measure, specimen, sweepSprays, traceFor, variantFor } from "./metrics.mjs";
import { targetFor } from "./targets.mjs";

// Search only active loci. Do not change the fork plan, life span, height,
// growth form, or the species/scan identity as a way to improve a score.
export function stages(dna) {
  const planned = dna.scaffoldPlanForks > 0;
  const upright = dna.apicalDominance >= .68;
  const curtain = dna.curtainLength > .35;
  return {
    structure: planned
      ? { scaffoldLeaderRise:.15, scaffoldSweep:.14, clearStemFraction:.04, scaffoldSpacing:.02 }
      : { apicalDominance:.055, crownBreakFrac:.055, lateralPlagiotropism:.09,
          lowerLimbAngleDeg:9, branchAngleDeg:7, lateralExtension:.1, gnarl:.11,
          ...(dna.stemDiameterRatio ? { stemDiameterRatio:.006, woodCrook:.1 } : {}) },
    boughs: { boughCoordination:.6, shadeResponse:.5 },
    branches: planned
      ? { scaffoldLoadResponse:.14, scaffoldSideBranching:.18, scaffoldDaughterRise:.13, scaffoldDaughterRatio:.09 }
      : { axisPersistence:.16, reiterationRate:.1, branchAngleSpread:6, internodeLen:.04, reactionWood:.13,
          ...(curtain ? { curtainLength:.28, curtainOrder:1 } : upright ? { interwhorlRate:.16 }
            : { dorsalBranching:.22, fineBranching:.2, woodCrook:.16, scaffoldDaughterRise:.12, gapColonization:.12 }) },
    foliage: { ...(curtain ? {} : { crownRecruitment:.45, shootCohesion:.45, shootGapResponse:.55, innerShootReduction:.4 }), sprayFill:.7, foliageDensity:.19, foliageRetentionYears:1, subCrownClumping:.14, shadeTolerance:.08,
      roofFlattening:.12, sprayHang:.16 },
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
  costs.complexity = 0.12 * (m.nodes / baseline.nodes + m.clumps / baseline.clumps);
  // More projected spray area can increase fragment work even at a fixed
  // instance count. Prefer the lightest fill once the target is reached.
  if (baseline.sprayArea > 0) costs.complexity += .10 * Math.max(0,m.sprayArea / baseline.sprayArea - 1);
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
  for (const key of ["nodes","clumps","shoots"]) {
    if (metrics[key] > baseline[key] * 1.15) warnings.push(key + " cost above budget");
  }
  if (metrics.sprayArea > baseline.sprayArea * 2.65) warnings.push("spray area above budget");
  if (metrics.footprint < baseline.footprint * .93) warnings.push("lost projected foliage");
  if (metrics.cover < baseline.cover - .025) warnings.push("lost shoot cover");
  if (metrics.bridge < baseline.bridge - .05) warnings.push("weaker crown continuity");
  if (metrics.outline > baseline.outline + .015) warnings.push("outline regression");
  if (target.fixedForks && rows.some((r,i) => r.metrics.forks !== base[i].metrics.forks)) warnings.push("fork count changed");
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

export function calibrate({name, initial, seed, population, generations, fillOnly=false, competition=false, boughs=false}) {
  if ([fillOnly, competition, boughs].filter(Boolean).length > 1) throw Error("Choose a single DNA sweep");
  const sp = ALL_SPECIES.find(s => s.name === name);
  if (!sp?.dna || sp.architecture === "palm") throw Error("Not a Cambium candidate: " + name);
  const baseline = initial ?? sp.dna;
  const dna = decode(baseline);
  if (initial && dna.name !== name) throw Error("Baseline species mismatch for " + name);
  const target = { ...targetFor(sp), fixedForks: !!dna.scaffoldPlanForks };
  const rng = new Random(hashSeed(seed) ^ ALL_SPECIES.indexOf(sp));
  const seeds = seedSets(sp, seed);
  const cache = new Map();
  const sample = (code, list) => list.map(s => {
    const key = code + ":" + s;
    if (!cache.has(key)) cache.set(key, specimen(sp, code, s));
    return cache.get(key);
  });
  const rank = (code, list) => ({ code, ...grade(sample(code,list), target, sample(baseline,list)) });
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
  } else {
    pool = [rank(baseline, seeds.train)];
  }
  for (const [stage, genes] of Object.entries(fillOnly || competition || boughs ? {} : stages(dna))) {
    for (let g = 0; g < generations; g++) {
      const batch = new Set();
      const parent = () => pool[Math.floor(rng.next() ** 2 * pool.length)].code;
      for (let i = 0; i < 10 * population && batch.size < population; i++) {
        const code = breed(parent(), parent(), genes, rng, 1 / (1 + .4 * g));
        if (!cache.has(code + ":" + seeds.train[0])) batch.add(code);
      }
      const offspring = [...batch].map(code => rank(code, seeds.train));
      const ranked = best([...pool,...offspring]);
      pool = distinctParents(ranked,4);
      if (g === generations-1) {
        const baselineMetrics = rank(baseline,seeds.train).metrics;
        const fallback = ranked.find(r => r.code !== baseline &&
          r.metrics.nodes <= baselineMetrics.nodes * 1.05 && r.metrics.shoots <= baselineMetrics.shoots * 1.05);
        if (fallback) reserves.add(fallback.code);
        reserves.add(pool[0].code);
      }
      history.push({stage, generation:g+1, trials:batch.size, loss:pool[0].loss, rejected:offspring.filter(o => o.warnings.length).length});
    }
  }
  // Finalist selection is complete before any test geometry is generated.
  const shortlist = [...new Set([baseline, ...pool.map(c => c.code), ...reserves])].map(code => rank(code, seeds.selection));
  // Show the best eligible alternative even when the selection set favours
  // the starting tree. Never describe a loss or an identical code as a win.
  const alternative = best(shortlist.filter(c => c.code !== baseline))[0];
  const selected = (fillOnly ? best(shortlist)[0] : alternative)?.code ?? baseline;
  const wonSelection = selected !== baseline && best(shortlist)[0].code === selected;
  const report = code => {
    const rows = sample(code, seeds.test);
    const ages = lifeStageSizes(sp).map(({ key, size }, i) => {
      const tree = growCambiumTree({...sp,dna:code}, size, i+1);
      const { spread, base, nodes } = measure(tree);
      return {key, height:size.height, spread, base, nodes};
    });
    return {code, ...grade(rows, target, sample(baseline,seeds.test)), rows, ages};
  };
  const before = report(baseline), after = report(selected);
  const wins = after.losses.filter((loss,i) => loss < before.losses[i]).length;
  const finalDna = decode(selected);
  const changed = Object.fromEntries(Object.keys(finalDna).filter(k =>
    typeof dna[k] === "number" && dna[k] !== finalDna[k]).map(k => [k,[dna[k],finalDna[k]]]));
  const passes = wonSelection && !after.warnings.length && wins > seeds.test.length / 2 && after.loss < before.loss;
  return {name, height:sp.height, fillOnly, competition, boughs, wonSelection, passes, seed, population, generations, seeds, target, changed, trace:traceFor(name)?.photo,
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
