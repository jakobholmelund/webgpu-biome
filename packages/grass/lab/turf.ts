import * as THREE from "three/webgpu";
import { abs, cos, dot, float, length, max, min, mix, normalize, sin, smoothstep, uniform, vec2, vec3 } from "three/tsl";
import { mowStripes, type MowSource, type CourseMower, type Species } from "../src/index.ts";

export const CONDITIONS = {
  fresh: "Fresh cut", dew: "Morning dew", grown: "Grown out", wear: "Worn", repair: "Recovering", autumn: "Autumn",
};
export type Condition = keyof typeof CONDITIONS;
export function conditionKey(key: string | null): Condition {
  return key && Object.hasOwn(CONDITIONS, key) ? key as Condition : "fresh";
}

// Each adjustment is relative to the original cut. Edits made to other
// properties in the inspector survive a change of condition.
export function conditionSpecies(species: Species[], original: Species[], key: Condition) {
  for (let i = 0; i < Math.min(4, species.length); i++) {
    const s = species[i];
    const base = original[i];
    const grown = key === "grown";
    s.height = base.height * (grown ? 1.26 : 1);
    s.heightSpread = base.heightSpread * (grown ? 1.65 : 1);
    s.lay = base.lay * (grown ? 0.55 : 1);
    s.cutTip = grown ? Math.min(1, base.cutTip + 0.22) : base.cutTip;
    s.dry = base.dry + (key === "autumn" ? 0.06 : 0);
    s.color = key === "autumn" ? "#" + new THREE.Color(base.color).multiply(new THREE.Color(1.38, 0.94, 0.71)).getHexString() : base.color;
  }
}

/** The green is striped independently of the fairway. Follow the
 * tangent to the oval in scenes.ts for the cleanup pass on the collar. */
export function courseMower(primary: CourseMower) {
  const green = mowStripes({ width: 1.55, heading: 32 });
  const fairway = mowStripes({ width: 2.65, heading: -14 });
  const mode = uniform(0);
  const source: MowSource = {
    cacheKey: () => mode.value + "/" + primary.cacheKey!(),
    course(xz, row, elevation) {
      const dx = xz.x.sub(xz.y.mul(0.14));
      const oval = vec2(dx, xz.y.mul(0.83));
      const radius = length(oval);
      const tangent = normalize(vec2(dx.mul(0.14).sub(xz.y.mul(0.83 ** 2)), dx).add(vec2(1e-5, 0)));
      // Work in the coordinates of the centre line used by the surface
      // map. Transform the direction back to the tangent of the fairway.
      const bend = xz.y.div(9);
      const lane = xz.x.sub(sin(bend).mul(2));
      const side = float(14).sub(abs(lane));
      const putting = row.equal(0);
      const greenScale = mode.equal(2).select(float(2.65 / 1.55), float(1));
      const driveScale = mode.equal(1).select(float(1.55 / 2.65), float(1));
      const local = putting.select(oval.mul(greenScale), vec2(lane, xz.y).mul(driveScale));
      const toEnd = putting.select(float(10).sub(radius).mul(greenScale),
        min(radius.sub(11), min(side, float(58).sub(xz.y))).mul(driveScale));
      const pass = primary.course(local, row, elevation, toEnd);
      const direction = vec2(pass.x.add(pass.y.mul(cos(bend)).mul(2 / 9)), pass.y);
      const lap = smoothstep(float(9.1), float(9.32), radius);
      const seam = float(1).sub(smoothstep(float(0.015), float(0.09), abs(radius.sub(9.21))));
      const clean = vec3(mix(pass.xy, tangent, lap), max(seam.mul(0.66), pass.z.mul(float(1).sub(lap))));
      const collar = vec3(tangent.negate(), smoothstep(float(0.32), float(0.48), abs(radius.sub(10.5))).mul(0.52));
      return putting.select(clean, row.equal(1).select(collar, row.equal(2).select(vec3(direction, pass.z), vec3(0))));
    },
    groom(xz, row, elevation) {
      const main = primary.groom!(xz, row, elevation);
      const putting = mode.equal(1).select(main, green.groom!(xz, row, elevation));
      const drive = mode.equal(2).select(main, fairway.groom!(xz, row, elevation));
      // A cleanup lap inside the green and a separate one on the collar.
      const dx = xz.x.sub(xz.y.mul(0.14));
      const radius = length(vec2(dx, xz.y.mul(0.83)));
      const tangent = normalize(vec2(dx.mul(0.14).sub(xz.y.mul(0.83 ** 2)), dx).add(vec2(1e-5, 0)));
      const outer = smoothstep(float(9.14), float(9.32), radius);
      const lap = float(1).sub(smoothstep(float(0.02), float(0.12), abs(radius.sub(9.25))));
      const cross = smoothstep(float(-0.1), float(0.1), sin(xz.x.mul(1.32).add(xz.y.mul(1.68))));
      const grain = vec2(-0.79, 0.61).mul(cross.sub(0.5).mul(0.68));
      const double = putting.xy.mul(0.81).add(grain);
      const cut = vec3(mix(double, tangent, outer), max(putting.z.mul(float(1).sub(outer)), lap.mul(0.56)));
      const collar = vec3(tangent.negate(), smoothstep(float(0.31), float(0.47), abs(radius.sub(10.5))).mul(0.44));
      return row.equal(0).select(cut, row.equal(1).select(collar, drive));
    },
    sample(xz, row) {
      const main = primary.sample(xz);
      if (row === undefined) return main;
      const dx = xz.x.sub(xz.y.mul(0.14));
      const tangent = normalize(vec2(dx.mul(0.14).sub(xz.y.mul(0.83 ** 2)), dx).add(vec2(1e-5, 0)));
      const onGreen = mode.equal(1).select(main, green.sample(xz));
      const onFairway = mode.equal(2).select(main, fairway.sample(xz));
      const track = row.equal(0).select(onGreen, row.equal(1).select(tangent, onFairway));
      return mode.equal(0).select(main, track);
    },
  };
  return { source, mode };
}

/** A host can provide a wear map. Here two small marks beside the lie
 * and a wider patch of foot traffic are evaluated directly in metres. */
export function turfWear() {
  const mark = uniform(new THREE.Vector4());
  const shape = uniform(new THREE.Vector2());
  const wear = (xz: THREE.Node<"vec2">) => {
    const rel = xz.sub(mark.xy);
    const disk = (p: THREE.Node<"vec2">) => float(1).sub(smoothstep(float(0.29), float(1.2), dot(p, p)));
    const spot = rel.mul(shape);
    const hit = max(disk(spot), disk(spot.add(vec2(-0.23, 0.46)).mul(1.27)));
    const old = disk(rel.sub(vec2(0.106, 0.081)).mul(shape).mul(0.87)).mul(0.55);
    const path = disk(rel.add(vec2(0.23, 0.08)).mul(vec2(9, 3))).mul(mark.w);
    return max(max(hit, old), path).mul(mark.z);
  };
  function set(x: number, z: number, short: boolean, key: Condition) {
    const amount = key === "wear" ? (short ? 0.87 : 1) : key === "repair" ? 0.48 : 0;
    mark.value.set(x + (short ? 0.045 : 0.09), z - 0.018, amount, short ? 0 : 0.35);
    shape.value.set(short ? 64 : 27, short ? 52 : 11);
  }
  return { set, wear };
}
