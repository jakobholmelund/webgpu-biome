// What lies loose on a wood's floor, as things and not as a picture: single fallen leaves, curled and lying across each
// other, twigs, and cones under the pines. It is strewn round the eye and stays where it lies: a place in the world always
// has the same leaf. Nothing is worked out on the CPU and nothing is stored: each is set from its place, in the vertex shader.

import * as THREE from "three/webgpu";
import { Fn, cos, cross, dot, float, floor, fract, instanceIndex, int, max, mix, normalize, positionGeometry, select, sin, smoothstep, step, texture, uniform, uv, varying, vec2, vec3, vec4 } from "three/tsl";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;

export interface LitterLies {
  /** 0 none .. 1 as thick as it gets. */
  leaves: Float;
  twigs: Float;
  cones: Float;
}
export interface GroundLitterOptions {
  /** The ground (m) and its normal at a place. Asked in the vertex shader. */
  ground: (xz: Vec2) => { height: Float; normal: Vec3 };
  /** How much of each lies at a place. Asked in the vertex shader. */
  lies: (xz: Vec2) => LitterLies;
  /** How much of the sun reaches a place, 0..1, and the air before the eye. Asked in the fragment shader. */
  sun?: (xz: Vec2) => Float;
  air?: (color: Vec3, at: Vec3) => Vec3;
  /** How far from the eye leaves are strewn (m): twigs and cones half as far again (12). */
  reach?: number;
}
export interface GroundLitter {
  object: THREE.Group;
  environment: { sun: THREE.Vector3; sunTint: THREE.Vector3; shadeTint: THREE.Vector3 };
  /** Once a frame. */
  update(camera: THREE.Camera): void;
  dispose(): void;
}

const LEAVES = new URL("./assets/ground/leaves.avif", import.meta.url);

/** Four numbers of its own for a cell of the world. */
const chance = (cell: Vec2, salt: number): Vec4 => {
  const p = fract(vec4(cell.x, cell.y, cell.x, cell.y).mul(vec4(0.1031, 0.103, 0.0973, 0.1099)).add(salt * 0.317));
  const q = p.add(dot(p, p.wzxy.add(33.33)));
  return fract(q.xxyz.add(q.yzzw).mul(q.zywx)) as unknown as Vec4;
};

/** A leaf: 2 by 2 quads, x across (-0.5..0.5), y up it (0..1). */
function leafGeometry(): THREE.BufferGeometry {
  return new THREE.PlaneGeometry(1, 1, 2, 3).translate(0, 0.5, 0);
}
/** A twig along y (0..1): three joints, five sides, a side shoot. */
function twigGeometry(): THREE.BufferGeometry {
  const position: number[] = [], index: number[] = [];
  const tube = (points: readonly (readonly [number, number, number, number])[]) => {
    const first = position.length / 3;
    for (const [x, y, z, r] of points) for (let s = 0; s < 5; s++) { const a = (s / 5) * Math.PI * 2; position.push(x + Math.cos(a) * r, y, z + Math.sin(a) * r); }
    for (let j = 0; j + 1 < points.length; j++) for (let s = 0; s < 5; s++) {
      const a = first + j * 5 + s, b = first + j * 5 + ((s + 1) % 5);
      index.push(a, a + 5, b, b, a + 5, b + 5);
    }
  };
  tube([[0, 0, 0, 0.017], [0.02, 0.3, 0.012, 0.015], [-0.025, 0.62, 0, 0.011], [0.03, 1, 0.02, 0.004]]);
  tube([[0.0, 0.42, 0.005, 0.009], [0.1, 0.56, 0.02, 0.007], [0.16, 0.74, 0.0, 0.003]]);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(position.flatMap((_, i) => (i % 3 ? [] : [0, position[i + 1]])), 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}
/** An opened pine cone lying along y: rows of scales, each a small wedge. */
function coneGeometry(): THREE.BufferGeometry {
  const position: number[] = [], normal: number[] = [], up: number[] = [], index: number[] = [];
  const v = new THREE.Vector3(), n = new THREE.Vector3();
  const rows = 7, around = 7;
  for (let j = 0; j < rows; j++) for (let s = 0; s < around; s++) {
    const t = (j + 0.5) / rows, a = ((s + (j % 2) * 0.5) / around) * Math.PI * 2, r = 0.42 * Math.sin(Math.PI * Math.min(1, 0.16 + 0.8 * t)) ** 0.8, first = position.length / 3;
    const w = 0.62 / around + 0.05, out = (k: number, y: number, side: number) => v.set(Math.cos(a + side * w) * k, y, Math.sin(a + side * w) * k);
    for (const [k, y, side] of [[r * 0.3, t - 0.06, -1], [r * 0.3, t - 0.06, 1], [r * 1.06, t + 0.03, 0.75], [r * 1.06, t + 0.03, -0.75], [r * 1.02, t - 0.035, 0]] as const) {
      out(k, y, side);
      position.push(v.x, v.y, v.z);
      n.set(Math.cos(a), k > r * 0.5 ? 0.5 : 0.9, Math.sin(a)).normalize();
      normal.push(n.x, n.y, n.z);
      up.push(k > r * 0.5 ? 1 : 0, t);
    }
    index.push(first, first + 3, first + 2, first, first + 2, first + 1, first + 3, first + 4, first + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(up, 2));
  g.setIndex(index);
  return g;
}

export async function createGroundLitter(o: GroundLitterOptions): Promise<GroundLitter> {
  const environment = { sun: new THREE.Vector3(0.4, 0.8, 0.3).normalize(), sunTint: new THREE.Vector3(1.5, 1.4, 1.2), shadeTint: new THREE.Vector3(0.5, 0.56, 0.66) };
  const uSun = uniform(environment.sun), uSunTint = uniform(environment.sunTint), uShade = uniform(environment.shadeTint), uEye = uniform(new THREE.Vector3());
  const reach = o.reach ?? 12;

  const answer = await fetch(LEAVES);
  if (!answer.ok) throw new Error(`${LEAVES}: ${answer.status}`);
  const sheet = new THREE.Texture(await createImageBitmap(await answer.blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" }));
  sheet.generateMipmaps = true;
  sheet.minFilter = THREE.LinearMipmapLinearFilter;
  sheet.anisotropy = 4;
  sheet.needsUpdate = true;

  const group = new THREE.Group();
  group.name = "ground-litter";
  const parts: { mesh: THREE.InstancedMesh; middle: THREE.UniformNode<"vec2", THREE.Vector2>; cell: number; half: number }[] = [];

  /**
   * One kind of thing, in a square of cells round the eye, one to a cell. `set` gives it its size, how it is bent, and how
   * high it lies; `paint` its colour, from a number of its own.
   */
  const strew = (name: string, geometry: THREE.BufferGeometry, cell: number, far: number, share: (l: LitterLies) => Float,
    set: (p: Vec3, luck: Vec4, more: Vec4) => { at: Vec3; normal: Vec3; tilt: Float; lift: Float },
    paint: (luck: Vec4, st: Vec2) => { color: Vec3; alpha?: Float; through: number }) => {
    // (Centred a little before the eye: what lies behind the walker is not seen.)
    const half = Math.ceil((far * 0.82) / cell), side = half * 2, middle = uniform(new THREE.Vector2());
    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false });
    const i = int(instanceIndex), here = vec2(float(i.mod(int(side))), float(i.div(int(side)))).sub(half).add(middle);
    const luck = chance(here, 1), more = chance(here, 2);
    const base = here.add(luck.xy).mul(cell);
    const placed = Fn(() => {
      const xz = base.toVar(), d = vec2(xz.x.sub(uEye.x), xz.y.sub(uEye.z)).length().toVar();
      const g = o.ground(xz), up = g.normal.toVar();
      // (Fewer the farther off, and the last ones shrink away: nothing pops.)
      const thick = share(o.lies(xz)).mul(mix(float(1), float(0.35), smoothstep(far * 0.35, far * 0.9, d)));
      const there = smoothstep(0, 0.06, thick.sub(luck.z)).mul(float(1).sub(smoothstep(far * 0.78, far, d))).toVar();
      const s = set(positionGeometry as unknown as Vec3, luck, more);
      const turn = more.x.mul(Math.PI * 2), c = cos(turn), sn = sin(turn), roll = s.tilt;
      const spin = (v: Vec3): Vec3 => {
        const t = vec3(v.x, v.y.mul(cos(roll)).sub(v.z.mul(sin(roll))), v.y.mul(sin(roll)).add(v.z.mul(cos(roll))));
        return vec3(t.x.mul(c).sub(t.z.mul(sn)), t.y, t.x.mul(sn).add(t.z.mul(c)));
      };
      // (Stood on the ground's own slope.)
      const side1 = normalize(cross(vec3(0, 0, 1), up)).toVar(), side2 = cross(up, side1).toVar();
      const lean = (v: Vec3): Vec3 => side1.mul(v.x).negate().add(up.mul(v.y)).add(side2.mul(v.z)) as unknown as Vec3;
      vNormal.assign(normalize(lean(spin(s.normal))));
      return vec3(xz.x, g.height, xz.y).add(lean(spin(s.at.mul(there)))).add(up.mul(s.lift.mul(there)));
    });
    const vNormal = varying(vec3(0, 1, 0), `vLitterNormal_${name}`) as unknown as THREE.Node<"vec3"> & { assign(v: Vec3): void };
    const vAt = varying(vec3(0), `vLitterAt_${name}`) as unknown as THREE.Node<"vec3"> & { assign(v: Vec3): void };
    const vLuck = varying(luck, `vLitterLuck_${name}`) as unknown as Vec4;
    material.positionNode = Fn(() => { const p = placed().toVar(); vAt.assign(p); return p; })();
    const st = uv() as unknown as Vec2, made = paint(vLuck, st);
    if (made.alpha) { material.opacityNode = made.alpha; material.alphaTest = 0.42; }
    material.colorNode = Fn(() => {
      const look = normalize(uEye.sub(vAt)), n0 = normalize(vNormal), n = n0.mul(select(dot(n0, look).lessThan(0), float(-1), float(1))).toVar();
      const facing = dot(n, uSun), sunny = o.sun ? o.sun(vAt.xz) : float(1);
      const bright = uSunTint.mul(max(facing, 0).add(max(facing.negate(), 0).mul(made.through))).mul(sunny);
      const half1 = normalize(look.add(uSun)), sheen = max(dot(n, half1), 0).pow(18).mul(0.05);
      const lit = made.color.mul(bright.add(uShade.mul(n.y.mul(0.35).add(0.62)))).add(uSunTint.mul(sheen).mul(sunny).mul(step(0, facing)));
      return o.air ? o.air(lit, vAt) : lit;
    })();
    const mesh = new THREE.InstancedMesh(geometry, material, side * side);
    mesh.name = `ground-litter-${name}`;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.needsUpdate = false;
    group.add(mesh);
    parts.push({ mesh, middle, cell, half });
  };

  // Leaves: oak most, beech among them, a birch leaf here and there. Each cupped along its rib and rolled at its end.
  strew("leaves", leafGeometry(), 0.135, reach, (l) => l.leaves, (p, luck, more) => {
    const size = more.y.mul(0.05).add(0.062), x = p.x, y = p.y.sub(0.5);
    const cup = luck.w.sub(0.35).mul(1.5), roll = more.z.sub(0.4).mul(1.4), twist = more.w.sub(0.5).mul(0.9);
    const h = x.mul(x).mul(cup).add(y.mul(y).mul(roll)).add(x.mul(y).mul(twist));
    return {
      at: vec3(x, h, y).mul(size),
      normal: normalize(vec3(x.mul(cup).mul(2).add(y.mul(twist)).negate(), 1, y.mul(roll).mul(2).add(x.mul(twist)).negate())),
      tilt: luck.w.sub(0.5).mul(0.7),
      // (Off the picture of the leaves it lies on, by about what those are thick.)
      lift: more.w.mul(0.012).add(0.007),
    };
  }, (luck, st) => {
    const kind = fract(luck.w.mul(7.13)), col = floor(fract(luck.w.mul(91.7)).mul(4)), row = select(kind.lessThan(0.6), float(0), select(kind.lessThan(0.93), float(1), float(2)));
    const from = vec2(col.add(st.x), row.add(float(1).sub(st.y))).div(vec2(4, 3)), t = texture(sheet, from) as unknown as Vec4;
    // (Some bleached grey by the winter, some dark and wet from below.)
    const age = fract(luck.w.mul(37.3)), rgb = max(t.rgb, vec3(0.001)).pow(2.2), grey = dot(rgb, vec3(0.3, 0.55, 0.15));
    const tone = mix(float(0.5), float(1.5), age.mul(age).mul(0.55).add(age.mul(0.45)));
    return { color: mix(rgb, vec3(grey).mul(vec3(1.1, 1, 0.86)), smoothstep(0.35, 0.95, age).mul(0.55)).mul(tone), alpha: t.a, through: 0.3 };
  });
  strew("twigs", twigGeometry(), 0.55, reach * 1.6, (l) => l.twigs, (p, luck, more) => {
    const long = more.y.mul(more.y).mul(0.5).add(0.14), q = vec3(p.x, p.z, p.y.sub(0.5));
    return { at: q.mul(vec3(long.mul(0.8), long.mul(0.8), long)), normal: normalize(vec3(p.x, p.z.add(0.004), 0).add(vec3(0, 0.0001, 0))), tilt: luck.w.sub(0.5).mul(0.12), lift: long.mul(0.012).add(0.006) };
  }, (luck, st) => {
    const age = fract(luck.w.mul(53.7));
    const ring = sin(st.y.mul(41).add(luck.w.mul(20))).mul(0.12).add(0.95);
    return { color: mix(vec3(0.1, 0.075, 0.052), vec3(0.26, 0.235, 0.2), age).mul(ring), through: 0 };
  });
  strew("cones", coneGeometry(), 0.62, reach * 1.4, (l) => l.cones, (p, luck, more) => {
    const size = more.y.mul(0.018).add(0.045), q = vec3(p.x, p.z, p.y.sub(0.5));
    return { at: q.mul(size), normal: vec3(p.x, p.z, p.y.sub(0.5).mul(0.6)).normalize(), tilt: luck.w.sub(0.5).mul(0.6), lift: size.mul(0.3) };
  }, (luck, st) => ({ color: mix(vec3(0.05, 0.032, 0.02), mix(vec3(0.3, 0.2, 0.125), vec3(0.24, 0.205, 0.165), luck.w), smoothstep(0.1, 1, st.x)), through: 0 }));

  const ahead = new THREE.Vector3();
  return {
    object: group,
    environment,
    update(camera) {
      uEye.value.setFromMatrixPosition(camera.matrixWorld);
      camera.getWorldDirection(ahead);
      const flat = Math.hypot(ahead.x, ahead.z) || 1;
      for (const { middle, cell, half } of parts) middle.value.set(Math.round((uEye.value.x + (ahead.x / flat) * half * cell * 0.62) / cell), Math.round((uEye.value.z + (ahead.z / flat) * half * cell * 0.62) / cell));
    },
    dispose() {
      for (const { mesh } of parts) { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); mesh.dispose(); }
      sheet.dispose();
    },
  };
}
