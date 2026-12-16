// A map of mixes: a host's map says where its stands are, and this says which of each stand's grasses grows
// at a place in it (the arithmetic, and why, is mixshare.ts, the twin of what is worked out here).

import * as THREE from "three/webgpu";
import { Break, Continue, Fn, If, Loop, cos, dot, exp, float, floor, int, max, mod, sin, sqrt, uniformArray, vec2 } from "three/tsl";
import { type MapSource, NO_GRASS } from "./field.ts";
import { type GrassMix, memberSalt, mixChances } from "./mixshare.ts";
import { hashCell } from "./placement.ts";
import { MAX_SPECIES } from "./species.ts";

type Vec2 = THREE.Node<"vec2">;
type Float = THREE.Node<"float">;

/** Shared TSL function: 1 where `xz` is in a member's colony (`inColony` in mixshare.ts, its twin). */
const inColonyFn = Fn(
  ([xz, size, kept, salt]: [Vec2, Float, Float, Float]) => {
    const p = xz.div(size).toVar();
    const home = floor(p).toVar();
    const f = p.sub(home).toVar();
    const sx = f.x.lessThan(0.5).select(float(-1), float(1)).toVar();
    const sz = f.y.lessThan(0.5).select(float(-1), float(1)).toVar();
    const saltShift = vec2(salt.mul(0.731), salt.mul(0.317)).toVar();
    const stepOf = (idx: THREE.Node<"int">, s: Float): Float =>
      idx.equal(0).select(float(0), idx.equal(1).select(s, s.negate()));
    const inside = float(0).toVar();

    Loop({ start: int(0), end: int(9), type: "int", condition: "<" }, ({ i }) => {
      const iz = i.div(3).toVar();
      const ix = i.sub(iz.mul(3)).toVar();
      const dz = stepOf(iz, sz).toVar();
      const mz = max(max(dz.add(0.15).sub(f.y), float(0)), f.y.sub(dz.add(0.85))).toVar();
      const dx = stepOf(ix, sx).toVar();
      const mx = max(max(dx.add(0.15).sub(f.x), float(0)), f.x.sub(dx.add(0.85))).toVar();
      If(mx.mul(mx).add(mz.mul(mz)).greaterThanEqual(1.22), () => {
        Continue();
      });
      const cell = home.add(vec2(dx, dz)).toVar();
      const hc = mod(cell, float(1024)).add(saltShift).toVar();
      // (Most squares have no colony: for those none of the rest is worked out.)
      If(hashCell(hc.add(2.9)).lessThan(kept), () => {
        const centreCell = cell.add(vec2(hashCell(hc.add(1.3)), hashCell(hc.add(7.9))).mul(0.7).add(0.15));
        const off = p.sub(centreCell).toVar();
        const d2 = dot(off, off).toVar();
        // (No colony can reach sqrt(1.22) = 1.1045 cells: skip `exp` and edge math outside it.)
        If(d2.lessThan(1.22), () => {
          const reach = exp(hashCell(hc.add(4.1)).sub(0.5).mul(0.8)).mul(0.5).toVar();
          const rIn = reach.mul(0.52).toVar();
          If(d2.lessThanEqual(rIn.mul(rIn)), () => {
            inside.assign(1);
            Break();
          });
          const rOut = reach.mul(1.48).toVar();
          If(d2.lessThanEqual(rOut.mul(rOut)), () => {
            // (The edge's grain is computed lazily only in the boundary band.)
            const grain = hashCell(xz.mul(29.7)).mul(2).sub(1).mul(0.16).toVar();
            const rLo = reach.mul(float(0.68).add(grain)).toVar();
            If(d2.lessThanEqual(rLo.mul(rLo)), () => {
              inside.assign(1);
              Break();
            });
            const rHi = reach.mul(float(1.32).add(grain)).toVar();
            If(d2.lessThanEqual(rHi.mul(rHi)), () => {
              const d = sqrt(d2).toVar();
              const n = off.div(max(d, float(1e-6))).toVar();
              const a = hashCell(hc.add(5.3)).mul(6.2832).toVar();
              const b = hashCell(hc.add(6.7)).mul(6.2832).toVar();
              const along = dot(n, vec2(cos(a), sin(a))).toVar();
              const edge = float(1)
                .add(along.mul(along).mul(2).sub(1).mul(0.2))
                .add(dot(n, vec2(cos(b), sin(b))).mul(0.12))
                .add(grain);
              If(d.lessThanEqual(reach.mul(edge)), () => {
                inside.assign(1);
                Break();
              });
            });
          });
        });
      });
    });

    return inside;
  },
  {
    name: "grassInColony",
    type: "float",
    inputs: [
      { name: "xz", type: "vec2" },
      { name: "size", type: "float" },
      { name: "kept", type: "float" },
      { name: "salt", type: "float" },
    ],
  },
);

export interface MixedMapInternal {
  base: MapSource;
  resolve: (xz: Vec2, baseSpecies: Float) => Float;
}

const MIXED_MAPS = new WeakMap<MapSource, MixedMapInternal>();

/** Internal accessor for `engine.ts` so `lookup` resolves stand-border straying before mix colonies. */
export function unwrapMixedMap(source: MapSource): MixedMapInternal | null {
  return MIXED_MAPS.get(source) ?? null;
}

/**
 * A map whose stands are mixes: where `source` says a mix's lead (`GrassMix.species`), the place is the
 * member's whose colony it is in, if any, and the lead's if none. How far a place is from another stand
 * (`edge`) is the source's: a patch is part of its stand, so tufts, flowers and an edge's straying go by
 * the stand's edge, not by the patches'. (Two grasses of a stand do still run into each other at a patch's
 * edge, as far as each lets its edge stray: `Species.edgeBlend`.)
 *
 * A member may be `NO_GRASS`: bare ground in the stand, in patches (sandy scrapes on a links, thin ground
 * on a heath), where the host's own ground shows.
 *
 * Each member's chance of a colony is worked out here, once (`mixChances`): it throws on shares a mix cannot
 * have.
 */
export function mixedMap(source: MapSource, mixes: readonly GrassMix[]): MapSource {
  const worked = mixes.map((m) => {
    for (const row of [m.species, ...m.members.map((x) => x.species)]) {
      const bare = row === NO_GRASS && row !== m.species;
      if (!bare && !(row >= 0 && row < MAX_SPECIES && Number.isInteger(row))) throw new Error(`A mix's rows are whole numbers below ${MAX_SPECIES} (or a member's NO_GRASS), not ${row}`);
    }
    return { mix: m, chances: mixChances(m) };
  });
  const active = worked.filter((w) => w.chances.some((c) => c > 0));
  const inner = MIXED_MAPS.get(source) ?? null;
  const base = inner ? inner.base : source;

  const ranges = Array.from({ length: MAX_SPECIES }, () => new THREE.Vector4(0, 0, 0, 0));
  const packed: THREE.Vector4[] = [];
  for (const { mix: m, chances } of active) {
    const start = packed.length;
    for (let j = 0; j < m.members.length; j++) {
      if (!(chances[j] > 0)) continue;
      packed.push(new THREE.Vector4(m.members[j].patchSize, chances[j], memberSalt(j), m.members[j].species));
    }
    if (packed.length > start) ranges[m.species].set(MAX_SPECIES + start, MAX_SPECIES + packed.length, 0, 0);
  }
  const hasAny = packed.length > 0;
  // Pack per-species ranges (0..MAX_SPECIES-1) and member entries (MAX_SPECIES..) into one uniform buffer.
  const mixArr = hasAny ? uniformArray([...ranges, ...packed], "vec4") : null;

  const resolveSelf = Fn(([xz, baseSpecies]: [Vec2, Float]) => {
    const mixXZ = xz.toVar();
    const out = baseSpecies.toVar();
    if (mixArr) {
      If(baseSpecies.greaterThanEqual(-0.5).and(baseSpecies.lessThan(MAX_SPECIES - 0.5)), () => {
        const idx = int(baseSpecies.add(0.5)).toVar();
        const span = (mixArr.element(idx) as unknown as THREE.Node<"vec4">).toVar();
        const start = int(span.x.add(0.5)).toVar();
        const end = int(span.y.add(0.5)).toVar();
        If(start.lessThan(end), () => {
          Loop({ start, end, type: "int", condition: "<" }, ({ i: mIdx }) => {
            const mem = (mixArr.element(mIdx) as unknown as THREE.Node<"vec4">).toVar();
            If(inColonyFn(mixXZ, mem.x, mem.y, mem.z).greaterThan(0.5), () => {
              out.assign(mem.w);
              Break();
            });
          });
        });
      });
    }
    return out;
  });

  const resolve = (xz: Vec2, baseSpecies: Float): Float => {
    const s = inner ? inner.resolve(xz, baseSpecies) : baseSpecies;
    return (hasAny ? resolveSelf(xz, s) : s) as unknown as Float;
  };

  const mapped: MapSource = {
    // (The source's as it says now: a source pointed at another hole says where that lies, `Grass.moved`.)
    get bounds() {
      return source.bounds;
    },
    edgeReach: source.edgeReach,
    sample(xz) {
      const here = source.sample(xz);
      return { species: hasAny ? (resolveSelf(xz, here.species) as unknown as Float) : here.species, edge: here.edge };
    },
    dispose() {
      source.dispose();
    },
  };
  MIXED_MAPS.set(mapped, { base, resolve });
  return mapped;
}
