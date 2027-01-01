// Persistent world-space tile-cached far-meadow streaks (`livingFields.farStreaks`).
//
// Static placement (`grass-streaks-fill`) runs ONLY on newly entered or invalidated world tiles
// (at most `MAX_FILLS_PER_FRAME` per frame while walking, 0 when standing or turning). Every
// frame the CPU frustum-culls occupied tiles and uploads a compact prefix-sum span table; a
// single instanced draw evaluates live wind sway, gust-light, sun/sky/cloud shadows, distance
// fade-in/out, and aerial perspective in the vertex shader.

import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  Loop,
  abs,
  clamp,
  cos,
  dot,
  float,
  floor,
  int,
  instanceIndex,
  length,
  max,
  min,
  mix,
  mod,
  normalize,
  positionGeometry,
  pow,
  sin,
  smoothstep,
  sqrt,
  step,
  storage,
  uint,
  uniform,
  uniformArray,
  varying,
  vec2,
  vec3,
  vec4,
  globalId,
} from "three/tsl";
import { grassRanks } from "./rank.ts";
import { hashCell } from "./placement.ts";
import { evalGustEnvelopeGpu, evalWorldGustPhaseGpu } from "./wind.ts";
import { MAX_SPECIES } from "./species.ts";

type Float = THREE.Node<"float">;
type Int = THREE.Node<"int">;
type UInt = THREE.Node<"uint">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;

export interface FarStreaksOptions {
  /** Start distance (m) where streaks begin fading in over far tufts. Default `12`. */
  from?: number;
  /** End distance (m) where streaks fade completely into the matched far ground. Default `228`. */
  to?: number;
  /** Density multiplier (`1` default). */
  density?: number;
  /** Maximum dirty tiles populated per frame when walking (`8` default). */
  fillsPerFrame?: number;
}

export const DEFAULT_FAR_STREAKS: Required<FarStreaksOptions> = {
  from: 12,
  to: 228,
  density: 1,
  fillsPerFrame: 12,
};

/** Cells along one edge of a cached world tile (32 × 32 = 1024 cells). */
const TILE_SIDE = 32;
const TILE_CELLS = TILE_SIDE * TILE_SIDE;
/** Sub-streaks per cell stored in rank order (4 × 1024 = 4096 streaks/tile). */
const SUB_STREAKS = 4;
const TILE_CAP = TILE_CELLS * SUB_STREAKS;
/** World cell spacing (m): 32 × 0.50 = 16.0 m per tile (covers full 228 m frustum well inside 256 tiles). */
const CELL_SP = 0.5;
const TILE_W = TILE_SIDE * CELL_SP;
/** Fixed pool of cached tile slots (256 × 4096 = 1,048,576 max streaks; 16.7 MB per vec4 buffer). */
const MAX_TILES = 256;
const TOTAL_STREAKS = MAX_TILES * TILE_CAP;
const MAX_FILLS_HARD = 16;

export interface FarStreaksContext {
  group: THREE.Group;
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  options: FarStreaksOptions;
  hasAir: boolean;
  air?: (colour: Vec3, at: Vec3) => Vec3;
  sunWorld?: (xz: Vec2) => Float;
  windShelter?: (xz: Vec2) => Float;
  /** Sample height & normal at world (x, z). */
  sampleHeight(xz: Vec2): { height: Float; normal: Vec3 };
  /** Lookup species/edge/density/vigor at world (x, z). */
  lookup(xz: Vec2): { species: Float; edge: Float; density?: Float; vigor?: Float };
  /** Species uniform row helper. */
  row(k: Int, slot: number): Vec4;
  /** Unlit species + patch + climate + growth + site colour helpers. */
  standColour(k: Int): Vec3;
  tone(xz: Vec2, base: Vec3, site: { height: Float; normal: Vec3; species: Float }, staticOnly?: boolean): Vec3;
  worldTint?: (xz: Vec2) => Vec3;
  siteTint(xz: Vec2): Vec3;
  inPatch(xz: Vec2, k: Int, edge: Float): Float;
  strainTint(xz: Vec2, k: Int): Vec3;
  scorchTint(xz: Vec2, k: Int, edge: Float): Vec3;
  nearestClump(xz: Vec2, k: Int): { best: Float; id: Vec2; out: Vec2 };
  tussockOf(best: Float, id: Vec2, k: Int, edge: Float, jitter: Float): Float;
  canopyAt(xz: Vec2): Float;
  climateAt(xz: Vec2, y: Float, normal: Vec3, k: Int): Vec4 | null | undefined;
  climateTint(site: Vec4): Vec3;
  growthAt(xz: Vec2, k: Int): { tint: Vec3; scale: Float; straw: Float; patch: Float } | null;
  deadAt(xz: Vec2, base: Float, patch: Float): Float;
  evalLocalForces(x: Float, z: Float): Vec3;
  standNoise(xz: Vec2): Vec4;
  noise(uv: Vec2): Vec4;
  hash21(p: Vec2): Float;
  light(normal: Vec3): Vec3;
  inShade(): Vec3;
  rootDark(k: Int): Float;
  skyOpen(xz: Vec2, h: Float): Float;
  gustLightAt(xz: Vec2, k: Int, toEye: Vec3, sunWeight: Float): Float;
  /** Shared engine uniforms. */
  uCamPos: THREE.UniformNode<"vec3", THREE.Vector3>;
  uSun: THREE.UniformNode<"vec3", THREE.Vector3>;
  uSunTint: THREE.UniformNode<"vec3", THREE.Vector3>;
  uShadeTint: THREE.UniformNode<"vec3", THREE.Vector3>;
  uEffWind: THREE.UniformNode<"vec3", THREE.Vector3>;
  uGust: THREE.UniformNode<"vec4", THREE.Vector4>;
  uPhase: THREE.UniformNode<"vec4", THREE.Vector4>;
  uWindStep: THREE.UniformNode<"vec4", THREE.Vector4>;
  uPixel: THREE.UniformNode<"float", number>;
  uAmount: THREE.UniformNode<"float", number>;
  uEyeUp: THREE.UniformNode<"float", number>;
  uThrough: THREE.UniformNode<"vec3", THREE.Vector3>;
  uStraw: THREE.UniformNode<"vec3", THREE.Vector3>;
  uEdgeBlendScale: THREE.UniformNode<"float", number>;
  uTransGround: THREE.UniformNode<"vec4", THREE.Vector4>;
  uGustLight: THREE.UniformNode<"float", number>;
  uSunDirect: THREE.UniformNode<"float", number>;
  edgeKeep: number;
  fringeM: number;
  standSun: number;
  seedPatchM: number;
  seedDriftM: number;
  /** Frustum culling planes helper `(x, z, offset)` for ground tiles. */
  groundPlanes(pad: number): readonly { x: number; z: number; offset: number }[];
}

export interface FarStreaksController {
  readonly mesh: THREE.Mesh;
  readonly compute: THREE.ComputeNode;
  enabled: boolean;
  /** Populate dirty tiles once the compute pipeline is ready, update visible spans, and return dispatched workgroup count. */
  frame(renderer: THREE.WebGPURenderer, eye: THREE.Vector3, amount: number, frustumCull: boolean): number;
  /** Mark all cached tiles dirty (called on terrain change, species/season change, etc.). */
  invalidate(): void;
  /** Current count of live visible streak instances (0 when disabled). */
  readonly visibleInstances: number;
  /** Current count of populated cached tiles. */
  readonly cachedTiles: number;
  /** Whether streaks are currently active for tuft handoff (uniform float 0|1). */
  readonly uOn: THREE.UniformNode<"float", number>;
  dispose(): void;
}

interface TileEntry {
  key: string;
  tx: number;
  tz: number;
  slot: number;
  lastUsed: number;
  dirty: boolean;
}

export function createFarStreaks(ctx: FarStreaksContext): FarStreaksController {
  const cfg = { ...DEFAULT_FAR_STREAKS, ...ctx.options };
  const fromM = Math.max(8, cfg.from);
  const toM = Math.max(fromM + 40, cfg.to);
  const fadeOutStart = Math.max(fromM + 20, toM - 85);
  const maxFills = Math.max(1, Math.min(MAX_FILLS_HARD, Math.round(cfg.fillsPerFrame)));

  // Three vec4 storage buffers per streak across the fixed tile pool:
  // A: (rootX, rootY, rootZ, baseHeight)  — baseHeight === 0 means empty/culled cell
  // B: (splayX, splayZ, windFlexShelter, packedMeta: seed + sheen*0.01 + speciesIdx*...)
  // C: (unlitTipR, unlitTipG, unlitTipB, packedUnlitFootRGB)
  const attrA = new THREE.StorageBufferAttribute(new Float32Array(TOTAL_STREAKS * 4), 4);
  const attrB = new THREE.StorageBufferAttribute(new Float32Array(TOTAL_STREAKS * 4), 4);
  const attrC = new THREE.StorageBufferAttribute(new Float32Array(TOTAL_STREAKS * 4), 4);
  const storeA = storage(attrA, "vec4", TOTAL_STREAKS);
  const storeB = storage(attrB, "vec4", TOTAL_STREAKS);
  const storeC = storage(attrC, "vec4", TOTAL_STREAKS);

  // Rank-ordered cell permutation within a 32×32 tile so any prefix [0..K) is blue-noise uniform.
  // Use the top-left 32×32 sub-block of grassRanks() (64×64) sorted by rank.
  const fullRanks = grassRanks();
  const order = Array.from({ length: TILE_CELLS }, (_, i) => i).sort((a, b) => {
    const ra = fullRanks[((a >> 5) << 6) + (a & 31)];
    const rb = fullRanks[((b >> 5) << 6) + (b & 31)];
    return ra - rb;
  });
  const orderAttr = new THREE.StorageBufferAttribute(Uint32Array.from(order), 1);
  const orderNode = storage(orderAttr, "uint", TILE_CELLS).toReadOnly();

  // Fill batch descriptors: (tileOriginCellX, tileOriginCellZ, slotIndex, 0)
  const fillJobsV = Array.from({ length: MAX_FILLS_HARD }, () => new THREE.Vector4());
  const uFillJobs = uniformArray(fillJobsV, "vec4");

  // Visible tile spans for single-draw prefix-sum lookup:
  // (prefixStart, prefixEnd, slotBaseOffset, tileNearDist)
  const spanV = Array.from({ length: MAX_TILES }, () => new THREE.Vector4());
  const uTileSpan = uniformArray(spanV, "vec4");
  const uSpanCount = uniform(0);
  const uOn = uniform(1);
  // Params: (fromM, fadeOutStart, toM, densityScale)
  const uRange = uniform(new THREE.Vector4(fromM, fadeOutStart, toM, cfg.density));

  const F = (x: number) => float(x) as unknown as Float;

  // ---- Static tile placement compute (runs ONLY on dirty tiles!) ----
  const fillCompute = Fn(() => {
    const job = uFillJobs.element(globalId.y) as unknown as Vec4;
    const localIdx = uint(globalId.x);
    If(localIdx.lessThan(uint(TILE_CAP)), () => {
      const sub = localIdx.div(uint(TILE_CELLS)); // 0, 1, 2
      const rankIdx = localIdx.mod(uint(TILE_CELLS)); // 0..1023 in blue-noise rank order
      const cellIdx = orderNode.element(rankIdx) as unknown as UInt;
      const cell = vec2(job.x, job.y).add(vec2(float(cellIdx.mod(uint(TILE_SIDE))), float(cellIdx.div(uint(TILE_SIDE))))).toVar() as unknown as Vec2;
      const slotBase = uint(job.z).mul(uint(TILE_CAP));
      const writeIdx = slotBase.add(localIdx);

      const subF = float(sub);
      const r0 = hashCell(cell.add(subF.mul(13.7))).toVar() as unknown as Float;
      const r1 = hashCell(cell.add(subF.mul(29.3)).add(31.7)).toVar() as unknown as Float;
      const r2 = hashCell(cell.add(subF.mul(7.3)).add(5.1)).toVar() as unknown as Float;
      const r3 = hashCell(cell.add(subF.mul(9.7)).add(63.0)).toVar() as unknown as Float;
      const r4 = hashCell(cell.add(subF.mul(4.1)).add(88.0)).toVar() as unknown as Float;

      const xz = cell.add(vec2(r0, r1)).mul(CELL_SP).toVar() as unknown as Vec2;
      const here = ctx.lookup(xz);
      const k = int(min(here.species, F(MAX_SPECIES - 1))).toVar() as unknown as Int;
      const stand = ctx.row(k, 0).toVar() as unknown as Vec4;
      const habit = ctx.row(k, 3).toVar() as unknown as Vec4;
      const grows = here.density ? stand.z.mul(clamp(here.density, F(0), F(1))) : stand.z;
      const cellRank = float(rankIdx).add(0.5).div(TILE_CELLS);
      // Only wild tufted stands (`stand.w > 0.5`), valid species, inside meadow edge, and surviving cell density rank.
      const alive = step(here.species, F(MAX_SPECIES - 0.5))
        .mul(stand.w)
        .mul(step(F(ctx.edgeKeep), here.edge))
        .mul(step(cellRank, clamp(grows.mul(1.15), F(0), F(1))));

      const outA = vec4(0, 0, 0, 0).toVar();
      const outB = vec4(0, 0, 0, 0).toVar();
      const outC = vec4(0, 0, 0, 0).toVar();

      If(alive.greaterThan(0.5), () => {
        const ground = ctx.sampleHeight(xz);
        const gy = ground.height.toVar() as unknown as Float;
        const tall0 = stand.x;
        const tallN = tall0.toVar() as unknown as Float;
        const chA = ctx.standNoise(xz);
        const chB = ctx.noise(xz.div(0.41).add(0.19) as unknown as Vec2);
        const patchHere = ctx.inPatch(xz, k, here.edge).toVar() as unknown as Float;
        const capped = ctx.row(k, 19).w;
        tallN.mulAssign(mix(F(1), mix(ctx.row(k, 8).w, min(ctx.row(k, 8).w, F(1)), capped), patchHere));
        const edge = max(smoothstep(F(0), ctx.row(k, 11).y.mul(ctx.uEdgeBlendScale).mul(0.9).add(ctx.uTransGround.w), here.edge), ctx.row(k, 12).y);
        tallN.mulAssign(mix(clamp(ctx.canopyAt(xz).div(max(tall0, F(1e-4))), F(0.3), F(1)), F(1), edge));
        const { best, id, out } = ctx.nearestClump(xz, k);
        const clumped = habit.x;
        const clumpRaw = mix(F(0.74), F(1.16), ctx.hash21(id.add(3.7) as unknown as Vec2)).mul(mix(F(1.08), F(0.85), smoothstep(F(0.05), F(0.6), best)));
        const clumpCap = mix(F(0.95), F(1.05), ctx.hash21(id.add(3.7) as unknown as Vec2));
        tallN.mulAssign(mix(F(1), mix(clumpRaw, clumpCap, capped), clumped));
        tallN.mulAssign(ctx.tussockOf(best, id, k, here.edge.add(chA.b.sub(0.5).mul(ctx.fringeM * 0.3)) as unknown as Float, chB.r.sub(0.5).mul(0.05) as unknown as Float));
        const site = ctx.climateAt(xz, gy, ground.normal, k);
        if (site) tallN.mulAssign(F(1).add(site.z));
        const grown = ctx.growthAt(xz, k);
        if (grown) tallN.mulAssign(grown.scale);
        if (here.vigor) tallN.mulAssign(mix(F(0.35), F(1.05), clamp(here.vigor, F(0), F(1))));

        // Natural per-streak height matching real stand height so near-to-far transition is seamless.
        const h = tallN
          .mul(F(0.92).add(r2.sub(0.5).mul(0.32)))
          .mul(F(1).add(r4.sub(0.5).mul(stand.y).mul(0.65)))
          .mul(F(1).add(stand.y.mul(0.26)))
          .toVar() as unknown as Float;

        If(h.greaterThan(0.03), () => {
          // Organic 3D splay so overhead views read as plush waving grass, never combed vertical pins.
          const ang = r0.add(subF.mul(0.381966)).mul(6.2831853);
          const way = vec2(cos(ang), sin(ang));
          const splayMag = ctx.row(k, 1).z.mul(F(0.18).add(r2.mul(0.28)));
          const natSplay = way.mul(splayMag).add(out.mul(0.24).mul(clumped));

          const flex = F(1).sub(ctx.row(k, 2).w);
          const windTakes = smoothstep(F(0.075), F(0.17), tall0).mul(site ? flex.mul(F(1).sub(site.x.mul(0.24))) : flex).mul(1.4);
          const shelter = ctx.windShelter ? clamp(ctx.windShelter(xz), F(0), F(1)) : F(1);

          // Unlit base albedo (tip & foot), preserving dry straw & seed-head colour variations.
          // Pass `staticOnly = true` so dynamic world tint (time-of-day/season) is evaluated live in `evalCol`.
          const tone1 = ctx.standColour(k).mul(vec3(1).add(vec3(0.22, 0.12, -0.07).mul(ctx.hash21(id.add(71.1) as unknown as Vec2).sub(0.5)).mul(clumped)));
          const baseCol = ctx.tone(xz, tone1 as unknown as Vec3, { height: gy, normal: ground.normal, species: here.species }, true)
            .mul(ctx.siteTint(xz))
            .mul(mix(vec3(1), ctx.row(k, 10).xyz, patchHere))
            .mul(ctx.strainTint(xz, k))
            .mul(ctx.scorchTint(xz, k, here.edge))
            .mul(ctx.skyOpen(xz, tall0.mul(ctx.standSun) as unknown as Float));
          const tinted = (site ? baseCol.mul(ctx.climateTint(site)) : baseCol).mul(grown ? grown.tint : vec3(1)).toVar() as unknown as Vec3;

          const deadShare = grown ? ctx.deadAt(xz, ctx.row(k, 5).w.add(grown.straw.mul(min(ctx.row(k, 5).w.mul(0.8), F(0.07)))) as unknown as Float, grown.patch) : ctx.row(k, 5).w;
          const isDry = step(r3, deadShare.mul(0.95));
          const seedy = min(
            F(1),
            ctx.row(k, 11).w
              .mul(mix(F(0.25), F(1.8), smoothstep(F(0.3), F(0.7), ctx.noise(xz.div(ctx.seedPatchM).add(0.37) as unknown as Vec2).g)))
              .mul(mix(F(0.55), F(1.3), smoothstep(F(0.25), F(0.75), ctx.noise(xz.div(ctx.seedDriftM).add(0.83) as unknown as Vec2).b))),
          ).mul(ctx.row(k, 2).z);
          const isSeed = step(hashCell(cell.add(subF.mul(5.9)).add(41.0)), seedy).mul(F(1).sub(isDry));

          const strawAl = vec3(ctx.uStraw).mul(dot(tinted, vec3(0.3, 0.5, 0.2)).div(max(dot(ctx.row(k, 4).xyz, vec3(0.3, 0.5, 0.2)), F(1e-3))));
          const tipBase = tinted.mul(mix(vec3(1), ctx.row(k, 5).xyz, 0.72)).mul(vec3(1.06, 1.04, 0.94)).mul(F(1).add(r3.sub(0.5).mul(habit.w).mul(0.68)));
          const tipAl = mix(mix(tipBase, tinted.mul(ctx.row(k, 6).xyz).mul(1.04), isSeed.mul(0.82)), strawAl, isDry.mul(0.85));
          const footAl = mix(tinted, strawAl, isDry.mul(0.85)).mul(mix(ctx.rootDark(k), F(1), 0.36));

          // Pack foot albedo (8 bits per channel, sqrt-encoded over [0, 2]) into C.w.
          const low = floor(sqrt(clamp(footAl.div(2), vec3(0), vec3(1))).mul(255));
          const packedFoot = low.x.add(low.y.mul(256)).add(low.z.mul(65536));

          // Pack species index (integer part 0..15) + streakSeed (fractional 0.001..0.999) into B.w.
          const seedFrac = clamp(r2.mul(0.98).add(0.01), F(0.01), F(0.99));
          outA.assign(vec4(xz.x, gy.sub(0.015), xz.y, h));
          outB.assign(vec4(natSplay.x, natSplay.y, windTakes.mul(shelter), float(k).add(seedFrac)));
          outC.assign(vec4(tipAl, packedFoot));
        });
      });

      storeA.element(writeIdx).assign(outA);
      storeB.element(writeIdx).assign(outB);
      storeC.element(writeIdx).assign(outC);
    });
  })().computeKernel([64]).setName("grass-streaks-fill");

  // ---- Single-draw prefix-sum instanced geometry & live-lit vertex shader ----
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3));
  geo.setIndex([0, 1, 2, 2, 1, 3]);
  geo.instanceCount = 0;

  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: !ctx.hasAir });
  const readA = storage(attrA, "vec4", TOTAL_STREAKS).toReadOnly();
  const readB = storage(attrB, "vec4", TOTAL_STREAKS).toReadOnly();
  const readC = storage(attrC, "vec4", TOTAL_STREAKS).toReadOnly();

  // Binary search over uTileSpan (8 iterations covers up to 256 visible tiles) inside a TSL Fn.
  const findStreakSlot = Fn(() => {
    const idx = float(instanceIndex);
    const lo = int(0).toVar();
    const hi = int(max(float(uSpanCount).sub(1), F(0))).toVar();
    Loop(8, () => {
      const mid = lo.add(hi).div(2);
      const spMid = uTileSpan.element(mid) as unknown as Vec4;
      const goRight = idx.greaterThanEqual(spMid.y);
      lo.assign(goRight.select(int(min(float(mid).add(1), float(hi))), lo));
      hi.assign(goRight.select(hi, mid));
    });
    const span = uTileSpan.element(lo) as unknown as Vec4;
    return uint(span.z).add(uint(max(idx.sub(span.x), F(0))));
  });

  const evalPos = Fn(() => {
    const globalSlot = findStreakSlot() as unknown as UInt;
    const a = readA.element(globalSlot) as unknown as Vec4;
    const b = readB.element(globalSlot) as unknown as Vec4;
    const g = positionGeometry;
    const root = vec3(a.x, a.y, a.z);
    const xz = vec2(a.x, a.z) as unknown as Vec2;
    const toEye3 = ctx.uCamPos.sub(root);
    const dist = max(length(toEye3), F(0.01));
    const V = toEye3.div(dist) as unknown as Vec3;
    const toEye2 = normalize(vec2(toEye3.x, toEye3.z).add(vec2(1e-4, 0)));
    const seed = b.w.sub(floor(b.w));

    const comes = smoothstep(F(0), F(10), dist.sub(uRange.x).sub(seed.mul(6)));
    const outSpan = max(uRange.z.sub(uRange.y), F(10));
    const goes = F(1).sub(smoothstep(uRange.y, uRange.z, dist.add(seed.sub(0.5).mul(outSpan).mul(0.35))));
    const alive = step(F(0.01), a.w).mul(comes).mul(goes);

    const wDir = normalize(vec2(ctx.uEffWind.x, ctx.uEffWind.y).add(vec2(1e-4, 0)));
    const windy = clamp(ctx.uEffWind.z.div(8.0), F(0), F(1.7));
    const gustAt = xz.sub(vec2(ctx.uGust.x, ctx.uGust.y));
    const flutter = sin(ctx.uPhase.z.add(sin(xz.x.mul(1.9).add(xz.y.mul(1.1))).mul(1.4)).add(sin(xz.y.mul(2.3).sub(xz.x.mul(0.7))).mul(1.2)).add(seed.sub(0.5).mul(5.0))).mul(0.055);
    const canon = clamp(F(0.5).add(evalGustEnvelopeGpu(evalWorldGustPhaseGpu(xz.x, xz.y, wDir, ctx.uWindStep.y), seed).mul(0.5)), F(0), F(1));
    const ownGust = clamp(smoothstep(F(0.3), F(0.72), ctx.noise(gustAt.div(61.0) as unknown as Vec2).r.mul(0.68).add(ctx.noise(gustAt.mul(1.35).div(19.0).add(0.43) as unknown as Vec2).g.mul(0.32))).add(flutter), F(0), F(1));
    const gust = clamp(mix(ownGust, canon, F(0.55)).add(flutter.mul(0.5)), F(0), F(1));
    const swirl = vec2(cos(ctx.uPhase.w.add(xz.x.mul(0.28))), sin(ctx.uGust.z.add(xz.y.mul(0.25)))).mul(0.055).mul(smoothstep(F(0), F(1.5), ctx.uEffWind.z));
    const localF = ctx.evalLocalForces(xz.x as unknown as Float, xz.y as unknown as Float);
    const windLean = wDir.mul(windy.mul(F(0.1).add(gust.mul(0.44)))).add(swirl).mul(b.z).add(vec2(localF.x, localF.y).mul(b.z).mul(0.42));
    const lean = vec2(b.x, b.y).add(windLean);

    const elev = abs(V.y);
    const overhead = smoothstep(F(0.18), F(0.58), elev);
    const h = a.w.mul(comes.mul(0.6).add(0.4)).mul(goes).mul(step(F(0.01), a.w));
    const topY = h.div(sqrt(F(1).add(dot(lean, lean))));
    // Width scales smoothly with distance so blades stay lush and continuous from eye level and overhead without comb striping.
    const pxW = ctx.uPixel.mul(dist).mul(mix(F(1.38), F(1.82), overhead));
    const baseW = max(F(0.028), pxW).mul(F(0.82).add(seed.mul(0.36))).mul(comes).mul(mix(F(1), F(0.35), F(1).sub(goes)));
    const tipTaper = mix(F(0.3), F(0.52), overhead);
    const half = baseW.mul(0.5).mul(mix(F(1), tipTaper, g.y)).mul(g.x).mul(step(F(0.005), alive));

    return vec3(
      a.x.add(toEye2.y.mul(half)).add(lean.x.mul(topY).mul(g.y)),
      a.y.add(topY.mul(g.y)),
      a.z.sub(toEye2.x.mul(half)).add(lean.y.mul(topY).mul(g.y)),
    );
  });

  const evalCol = Fn(() => {
    const globalSlot = findStreakSlot() as unknown as UInt;
    const a = readA.element(globalSlot) as unknown as Vec4;
    const b = readB.element(globalSlot) as unknown as Vec4;
    const c = readC.element(globalSlot) as unknown as Vec4;
    const g = positionGeometry;
    const root = vec3(a.x, a.y, a.z);
    const xz = vec2(a.x, a.z) as unknown as Vec2;
    const toEye3 = ctx.uCamPos.sub(root);
    const dist = max(length(toEye3), F(0.01));
    const V = toEye3.div(dist) as unknown as Vec3;
    const k = int(clamp(floor(b.w), F(0), F(MAX_SPECIES - 1))) as unknown as Int;

    const elev = abs(V.y);
    const overhead = smoothstep(F(0.22), F(0.65), elev);
    const footU = vec3(mod(c.w, 256), mod(floor(c.w.div(256)), 256), floor(c.w.div(65536))).div(255);
    const footAl = footU.mul(footU).mul(2);
    const footLifted = mix(footAl, c.xyz.mul(0.82), overhead.mul(0.45));
    const rawAl = mix(footLifted, c.xyz, pow(g.y, F(0.82)));
    const baseAl = ctx.worldTint ? rawAl.mul(ctx.worldTint(xz)) : rawAl;

    const sunny = ctx.sunWorld ? clamp(ctx.sunWorld(xz), F(0), F(1)) : F(1);
    const skyLit = ctx.light(vec3(0, 1, 0) as unknown as Vec3);
    const gustMul = ctx.gustLightAt(xz, k, V, smoothstep(F(0.05), F(0.45), sunny));
    const backSun = pow(max(dot(V.negate(), ctx.uSun), F(0)), F(3));
    const backGate = clamp(dot(skyLit, vec3(0.3, 0.5, 0.2)).mul(2.4), F(0.25), F(1));
    const throughAdd = vec3(ctx.uThrough).mul(backSun).mul(0.48).mul(g.y).mul(g.y).mul(sunny).mul(backGate);
    const shaded = baseAl.mul(skyLit).mul(mix(ctx.inShade(), vec3(1), sunny)).mul(gustMul).mul(vec3(1).add(throughAdd));
    const approxPos = vec3(a.x, a.y.add(a.w.mul(g.y)), a.z) as unknown as Vec3;
    return max(ctx.air ? ctx.air(shaded as unknown as Vec3, approxPos) : shaded, vec3(0));
  });

  mat.positionNode = evalPos();
  mat.colorNode = vec4(varying(evalCol() as unknown as Vec3, "vGrassStreak"), 1);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "grass-Streaks";
  mesh.frustumCulled = false;
  mesh.visible = false;
  ctx.group.add(mesh);
  ctx.geometries.push(geo);
  ctx.materials.push(mat);

  // ---- CPU tile residency manager ----
  const tiles = new Map<string, TileEntry>();
  const slots: (TileEntry | null)[] = Array.from({ length: MAX_TILES }, () => null);
  let clock = 0;
  let enabled = true;
  let visibleInstances = 0;

  const tileKey = (tx: number, tz: number) => `${tx},${tz}`;

  const allocateSlot = (tx: number, tz: number, eye: THREE.Vector3): TileEntry => {
    const key = tileKey(tx, tz);
    const existing = tiles.get(key);
    if (existing) {
      existing.lastUsed = clock;
      return existing;
    }
    let freeSlot = slots.findIndex((s) => s === null);
    if (freeSlot < 0) {
      // Evict the oldest / farthest unused tile slot.
      let bestScore = -Infinity;
      for (let s = 0; s < MAX_TILES; s++) {
        const e = slots[s]!;
        const cx = (e.tx + 0.5) * TILE_W;
        const cz = (e.tz + 0.5) * TILE_W;
        const d2 = (cx - eye.x) ** 2 + (cz - eye.z) ** 2;
        const age = clock - e.lastUsed;
        const score = age * 1e4 + d2;
        if (score > bestScore) {
          bestScore = score;
          freeSlot = s;
        }
      }
      const victim = slots[freeSlot]!;
      tiles.delete(victim.key);
    }
    const entry: TileEntry = { key, tx, tz, slot: freeSlot, lastUsed: clock, dirty: true };
    slots[freeSlot] = entry;
    tiles.set(key, entry);
    return entry;
  };

  const isComputePipelineReady = (renderer: THREE.WebGPURenderer, computeNode: THREE.ComputeNode): boolean => {
    const r = renderer as unknown as {
      _pipelines?: { get?(n: object): { pipeline?: object } | undefined };
      backend?: { get?(o: object): { pipeline?: unknown } | undefined };
    };
    if (!r._pipelines?.get || !r.backend?.get) return true;
    const pipe = r._pipelines.get(computeNode)?.pipeline;
    return Boolean(pipe && r.backend.get(pipe)?.pipeline);
  };

  return {
    mesh,
    compute: fillCompute,
    get enabled() {
      return enabled;
    },
    set enabled(v: boolean) {
      enabled = v;
      uOn.value = v ? 1 : 0;
      if (!v) {
        mesh.visible = false;
        geo.instanceCount = 0;
        visibleInstances = 0;
      }
    },
    get visibleInstances() {
      return visibleInstances;
    },
    get cachedTiles() {
      return tiles.size;
    },
    uOn,
    invalidate() {
      for (const e of tiles.values()) e.dirty = true;
    },
    frame(renderer: THREE.WebGPURenderer, eye: THREE.Vector3, amount: number, frustumCull: boolean): number {
      uOn.value = enabled ? 1 : 0;
      if (!enabled) {
        mesh.visible = false;
        geo.instanceCount = 0;
        visibleInstances = 0;
        return 0;
      }
      clock++;
      const planes = frustumCull ? ctx.groundPlanes(1.2) : [];
      const x0 = Math.floor((eye.x - toM) / TILE_W);
      const z0 = Math.floor((eye.z - toM) / TILE_W);
      const x1 = Math.floor((eye.x + toM) / TILE_W);
      const z1 = Math.floor((eye.z + toM) / TILE_W);
      const half = TILE_W * 0.5 + 0.5;
      const pxVal = Math.max(1e-5, ctx.uPixel.value);

      const candidates: { tx: number; tz: number; near: number; count: number }[] = [];
      for (let tz = z0; tz <= z1; tz++) {
        tileLoop: for (let tx = x0; tx <= x1; tx++) {
          const cx = (tx + 0.5) * TILE_W;
          const cz = (tz + 0.5) * TILE_W;
          const dx = Math.max(0, Math.abs(cx - eye.x) - half);
          const dz = Math.max(0, Math.abs(cz - eye.z) - half);
          const near = Math.hypot(dx, dz);
          if (near > toM) continue;
          const far = Math.hypot(Math.abs(cx - eye.x) + half, Math.abs(cz - eye.z) + half);
          if (far < fromM - 1) continue;
          for (const q of planes) {
            if (q.x * cx + q.z * cz + q.offset + (Math.abs(q.x) + Math.abs(q.z)) * half < 0) continue tileLoop;
          }
          // Density scales smoothly with distance & pixel width so near tiles draw full rank and far tiles thin gracefully.
          const dEff = Math.max(fromM, near + TILE_W * 0.35);
          const wide = Math.max(0.028, pxVal * dEff * 1.45);
          const targetShare = Math.min(1, ((0.145 * cfg.density) / wide) * amount);
          const count = Math.max(128, Math.min(TILE_CAP, Math.ceil(targetShare * TILE_CAP)));
          candidates.push({ tx, tz, near, count });
        }
      }

      // Always prioritize nearest visible tiles first so foreground tiles are never evicted or truncated by MAX_TILES.
      candidates.sort((a, b) => a.near - b.near);
      const activeCands = candidates.length > MAX_TILES ? candidates.slice(0, MAX_TILES) : candidates;
      const visList = activeCands.map((c) => ({ entry: allocateSlot(c.tx, c.tz, eye), near: c.near, count: c.count }));

      // Queue at most `maxFills` closest dirty tiles for static placement compute this frame.
      // Only mark tiles clean AFTER `renderer.compute` actually executes (if async pipelines are still
      // compiling `fillCompute`, keep them dirty so they dispatch cleanly once the pipeline is ready).
      const dirtyTiles = visList.filter((v) => v.entry.dirty).sort((a, b) => a.near - b.near);
      const fillN = Math.min(maxFills, dirtyTiles.length);
      let dispatched = 0;
      if (fillN > 0) {
        for (let i = 0; i < fillN; i++) {
          const e = dirtyTiles[i].entry;
          fillJobsV[i].set(e.tx * TILE_SIDE, e.tz * TILE_SIDE, e.slot, 0);
        }
        const dispatch: [number, number, number] = [Math.ceil(TILE_CAP / 64), fillN, 1];
        renderer.compute(fillCompute, dispatch);
        if (isComputePipelineReady(renderer, fillCompute)) {
          for (let i = 0; i < fillN; i++) dirtyTiles[i].entry.dirty = false;
          dispatched = dispatch[0] * dispatch[1] * 64;
        }
      }

      // Build compact prefix-sum span table for all populated visible tiles.
      let prefix = 0;
      let spanN = 0;
      for (const v of visList) {
        if (v.entry.dirty || spanN >= MAX_TILES) continue;
        spanV[spanN++].set(prefix, prefix + v.count, v.entry.slot * TILE_CAP, v.near);
        prefix += v.count;
      }
      uSpanCount.value = spanN;
      geo.instanceCount = prefix;
      visibleInstances = prefix;
      mesh.visible = prefix > 0;

      return dispatched;
    },
    dispose() {
      orderAttr.dispose();
      attrA.dispose();
      attrB.dispose();
      attrC.dispose();
      fillCompute.dispose();
    },
  };
}
