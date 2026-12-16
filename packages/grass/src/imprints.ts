import * as THREE from "three/webgpu";
import { Fn, If, Loop, clamp, dot, float, int, length, max, smoothstep, step, uniform, uniformArray, vec4 } from "three/tsl";

/** A rounded stroke on the ground. Times use the clock passed to grass.update.
 * dx,dz are the displacement from the start to the end, in metres.
 * Damage exposes soil until this stroke is removed. */
export interface TurfImprint {
  x: number; z: number; dx: number; dz: number;
  radius: number; at: number; duration?: number;
  pressure: number; damage?: number;
}
export const MAX_IMPRINTS = 12;

type Int = THREE.Node<"int">;
type Vec2 = THREE.Node<"vec2">;
type Vec4 = THREE.Node<"vec4">;

export function createImprints(shared?: { values: THREE.Vector4[]; offset: number; row(i: Int): Vec4 }) {
  // The trample grid has 4 cm cells. Short analytic strokes keep a 1 cm
  // track continuous between cells, even when the camera leaves the area.
  const values = shared ? shared.values : Array.from({ length: MAX_IMPRINTS * 3 }, () => new THREE.Vector4());
  const offset = shared ? shared.offset : 0;
  const rows = shared ? null : uniformArray(values, "vec4");
  const rowAt = (i: Int): Vec4 => shared ? shared.row(i) : (rows!.element(i) as unknown as Vec4);
  const count = uniform(0).setName("grassImprintCount");
  const bounds = uniform(new THREE.Vector4());
  let marks: TurfImprint[] = [];
  function set(next: readonly TurfImprint[]) {
    marks = next.slice(-MAX_IMPRINTS).map(m => ({ ...m }));
  }
  function update(time: number, wet: number, enabled: boolean) {
    let n = 0, x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    const spring = 1.1 + 2.4 * wet;
    if (enabled) for (const m of marks) {
      const age = time - m.at, duration = Math.max(0, m.duration ?? 0);
      const damage = Math.max(0, Math.min(1, m.damage ?? 0));
      if (age < 0 || !(m.radius > 0) || (!damage && age > duration + (wet > 0 ? 240 : spring))) continue;
      if (!Number.isFinite(m.x + m.z + m.dx + m.dz + m.radius + m.pressure + duration + damage + age)) continue;
      const span = Math.hypot(m.dx, m.dz);
      const radius = m.radius * 1.35;
      x0 = Math.min(x0, Math.min(m.x, m.x + m.dx) - radius);
      z0 = Math.min(z0, Math.min(m.z, m.z + m.dz) - radius);
      x1 = Math.max(x1, Math.max(m.x, m.x + m.dx) + radius);
      z1 = Math.max(z1, Math.max(m.z, m.z + m.dz) + radius);
      values[offset + n * 3].set(m.x, m.z, span ? m.dx / span : 0, span ? m.dz / span : 1);
      values[offset + n * 3 + 1].set(span, m.radius, Math.max(0, Math.min(1, m.pressure)), damage);
      values[offset + n * 3 + 2].set(age, duration, spring, wet);
      n++;
    }
    count.value = n;
    if (n) bounds.value.set(x0, z0, x1, z1);
    else bounds.value.set(1, 1, 0, 0);
  }

  // xy is the bent grain, z wiped dew, w exposed soil. At overlaps
  // the strongest lean wins. A new stroke cannot replace missing grass.
  const sample = (xz: Vec2) => Fn(() => {
    const mark = vec4(0).toVar();
    If(count.greaterThan(0).and(xz.greaterThanEqual(bounds.xy).all()).and(xz.lessThanEqual(bounds.zw).all()), () => {
      Loop({ start: int(0), end: int(count), type: "int", condition: "<" }, ({ i }: { i: Int }) => {
        const line = rowAt(i.mul(3));
        const shape = rowAt(i.mul(3).add(1));
        const clock = rowAt(i.mul(3).add(2));
        const rel = xz.sub(line.xy);
        const along = clamp(dot(line.zw, rel), float(0), shape.x);
        const d = length(rel.sub(line.zw.mul(along))).div(max(shape.y, float(1e-5)));
        const rawAge = clock.x.sub(clock.y.mul(along.div(max(shape.x, float(1e-5)))));
        const reached = step(float(0), rawAge);
        const age = max(float(0), rawAge);
        const pressure = float(1).sub(smoothstep(float(0.32), float(1.26), d)).mul(shape.z).mul(reached);
        const spring = float(1).sub(smoothstep(float(0), clock.z, age));
        const edge = float(1).sub(smoothstep(float(0.45), float(1.32), d)).mul(reached);
        const lean = line.zw.mul(max(pressure.mul(spring), shape.w.mul(edge).mul(0.82)));
        const wipe = edge.mul(clock.w).mul(float(1).sub(smoothstep(float(45), float(240), age)));
        const bare = shape.w.mul(float(1).sub(smoothstep(float(0.54), float(1), d))).mul(reached);
        mark.assign(vec4(dot(lean, lean).greaterThan(dot(mark.xy, mark.xy)).select(lean, mark.xy),
          max(mark.z, wipe), max(mark.w, bare)));
      });
    });
    return mark;
  })() as unknown as Vec4;
  return { set, update, sample };
}
