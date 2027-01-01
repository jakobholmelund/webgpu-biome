// What lies loose on a wood's floor, as things and not as a picture: single fallen leaves, curled and lying across each
// other, twigs, and cones under the pines. It is strewn round the eye and stays where it lies: a place in the world always
// has the same leaf. Nothing is worked out on the CPU: the graphics card looks at each cell round the eye once a frame, and
// draws what lies in those the picture shows, each set from its cell's own numbers.

import * as THREE from "three/webgpu";
import { Fn, If, abs, atomicAdd, atomicStore, cos, cross, dot, float, floor, fract, instanceIndex, max, mix, normalGeometry, normalize, positionGeometry, select, sin, smoothstep, step, storage, texture, uint, uniform, uv, varying, vec2, vec3, vec4 } from "three/tsl";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;

export interface LitterLies {
  /** 0 none .. 1 as thick as it gets. (What `GroundLitterOptions.kinds` leaves out need not be told.) */
  leaves?: Float;
  twigs?: Float;
  cones?: Float;
  /** Small stones, one to five centimetres. */
  pebbles?: Float;
  /** How many trees over it have leaves to lose (`environment.falling`). Left out: as `leaves`. */
  over?: Float;
}
export interface GroundLitterOptions {
  /** The ground (m) and its normal at a place. Asked in a compute shader. */
  ground: (xz: Vec2) => { height: Float; normal: Vec3 };
  /** How much of each lies at a place. Asked in a compute shader. */
  lies: (xz: Vec2) => LitterLies;
  /** How much of the sun reaches a place, 0..1, and the air before the eye. Asked in the fragment shader. */
  sun?: (xz: Vec2) => Float;
  air?: (color: Vec3, at: Vec3) => Vec3;
  /** How far from the eye leaves are strewn (m): twigs and cones half as far again (12). */
  reach?: number;
  /** What is strewn: only these are looked for and drawn. (Leaves, twigs and cones: the leaves with those that fall.) */
  kinds?: readonly LitterKind[];
  /** Two colours that the pebbles lie between (linear): the rock they broke off. Grey limestone, left out. */
  rock?: readonly [Rgb, Rgb];
}
export type LitterKind = "leaves" | "twigs" | "cones" | "pebbles";
type Rgb = readonly [number, number, number];
export interface GroundLitter {
  object: THREE.Group;
  environment: { sun: THREE.Vector3; sunTint: THREE.Vector3; shadeTint: THREE.Vector3; wind: THREE.Vector3 };
  /** The year's part in it: `fresh`, how many of the leaves came down this autumn and have their colour still; `falling`, how many are in the air. 0..1. */
  year: { fresh: number; falling: number };
  /** `reach`: how far it is strewn, as a share of `GroundLitterOptions.reach`, 0.1..1. */
  detail: { reach: number };
  /** Once a frame, before it is drawn with this camera. */
  update(renderer: THREE.WebGPURenderer, camera: THREE.Camera, seconds?: number): void;
  dispose(): void;
}

const LEAVES = new URL("./assets/ground/leaves.avif", import.meta.url);

/** Four numbers of its own for a cell of the world. */
const chance = (cell: Vec2, salt: number): Vec4 => {
  const p = fract(vec4(cell.x, cell.y, cell.x, cell.y).mul(vec4(0.1031, 0.103, 0.0973, 0.1099)).add(salt * 0.317));
  const q = p.add(dot(p, p.wzxy.add(33.33)));
  return fract(q.xxyz.add(q.yzzw).mul(q.zywx)) as unknown as Vec4;
};

async function leafSheet(): Promise<THREE.Texture> {
  const answer = await fetch(LEAVES);
  if (!answer.ok) throw new Error(`${LEAVES}: ${answer.status}`);
  const sheet = new THREE.Texture(await createImageBitmap(await answer.blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" }));
  sheet.generateMipmaps = true;
  sheet.minFilter = THREE.LinearMipmapLinearFilter;
  sheet.anisotropy = 4;
  sheet.needsUpdate = true;
  return sheet;
}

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

/** A broken stone round the origin (about half as wide as 1 each way), its corners worn: 80 triangles. `uv.y`: how high on it. */
function pebbleGeometry(): THREE.BufferGeometry {
  const ball = new THREE.IcosahedronGeometry(0.5, 1), from = ball.getAttribute("position"), position: number[] = [], index: number[] = [], known = new Map<string, number>();
  // (Flat faces where it broke, each its own way off the middle; the corners between them are worn, not sharp.)
  const breaks = ([[0.1, 1, 0.15, 0.36], [0.85, 0.35, 0.3, 0.42], [-0.7, 0.4, 0.55, 0.4], [-0.35, 0.3, -0.9, 0.41], [0.6, 0.25, -0.75, 0.4], [0.2, -0.3, 1, 0.43], [-1, -0.2, -0.15, 0.45], [0, -1, 0, 0.4]] as const).map(([x, y, z, off]) => [new THREE.Vector3(x, y, z).normalize(), off] as const), v = new THREE.Vector3();
  // (Its corners told apart by place only, so that it is shaded softly from one face to the next.)
  for (let i = 0; i < from.count; i++) {
    const at = [from.getX(i), from.getY(i), from.getZ(i)], key = at.map((v) => v.toFixed(4)).join();
    let k = known.get(key);
    if (k === undefined) { known.set(key, k = position.length / 3); v.set(at[0], at[1], at[2]).normalize(); const far = breaks.reduce((r, [n, off]) => { const c = n.dot(v); return c > 0.05 ? Math.min(r, off / c) : r; }, 0.5); position.push(v.x * far, v.y * far, v.z * far); }
    index.push(k);
  }
  ball.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(position.flatMap((_, i) => (i % 3 ? [] : [Math.atan2(position[i + 2], position[i]) / (2 * Math.PI) + 0.5, position[i + 1] + 0.5])), 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

export async function createGroundLitter(o: GroundLitterOptions): Promise<GroundLitter> {
  const environment = { sun: new THREE.Vector3(0.4, 0.8, 0.3).normalize(), sunTint: new THREE.Vector3(1.5, 1.4, 1.2), shadeTint: new THREE.Vector3(0.5, 0.56, 0.66), wind: new THREE.Vector3(1, 0, 1.5) };
  const year = { fresh: 0, falling: 0 };
  const uFresh = uniform(0), uFalling = uniform(0), uTime = uniform(0), uWind = uniform(environment.wind);
  const uSun = uniform(environment.sun), uSunTint = uniform(environment.sunTint), uShade = uniform(environment.shadeTint), uEye = uniform(new THREE.Vector3());
  const reach = o.reach ?? 12, detail = { reach: 1 }, uReach = uniform(1);
  /** The camera's whole matrix, and the room left round its picture for a thing's own size. */
  const uSeen = uniform(new THREE.Matrix4()), uRoom = uniform(0.5);

  const kinds = o.kinds ?? ["leaves", "twigs", "cones"], sheet = kinds.includes("leaves") ? await leafSheet() : null;

  const group = new THREE.Group();
  group.name = "ground-litter";
  const parts: { mesh: THREE.Mesh; middle: THREE.UniformNode<"vec2", THREE.Vector2>; cell: number; half: number; pick: THREE.ComputeNode; kept: THREE.StorageBufferAttribute }[] = [];
  const KINDS = kinds.length + (sheet ? 1 : 0), none = float(0) as unknown as Float;
  const args = new THREE.IndirectStorageBufferAttribute(new Uint32Array(KINDS * 5), 5), drawn = storage(args, "uint", KINDS * 5).toAtomic();
  const clear = Fn(() => { atomicStore(drawn.element(instanceIndex.mul(uint(5)).add(uint(1))), uint(0)); })().compute(KINDS).setName("litter-clear");

  /**
   * One kind of thing, in a square of cells round the eye, one to a cell. `set` gives it its size, how it is bent, and how
   * high it lies; `paint` its colour, from a number of its own.
   */
  const strew = (name: string, geometry: THREE.BufferGeometry, cell: number, far: number, share: (l: LitterLies) => Float,
    set: (p: Vec3, luck: Vec4, more: Vec4) => { at: Vec3; normal: Vec3; tilt: Float; lift: Float },
    paint: (luck: Vec4, st: Vec2) => { color: Vec3; alpha?: Float; through: number; /** 0 where it goes into the ground .. 1 clear of it. */ clear?: Float }, falls = 0) => {
    // (Centred a little before the eye: what lies behind the walker is not seen.)
    const half = Math.ceil((far * 0.82) / cell), side = half * 2, middle = uniform(new THREE.Vector2()), kind = parts.length;
    // What lies in the picture, two rows to a thing: its cell, its height and its share of its size; the ground's slope.
    const kept = new THREE.StorageBufferAttribute(new Float32Array(side * side * 8), 4), keep = storage(kept, "vec4", side * side * 2), read = storage(kept, "vec4", side * side * 2).toReadOnly();
    const pick = Fn(() => {
      const cellAt = vec2(float(instanceIndex.mod(uint(side))), float(instanceIndex.div(uint(side)))).sub(half).add(middle).toConst(), own = chance(cellAt, 1).toConst();
      const xz = cellAt.add(own.xy).mul(cell).toConst(), d = vec2(xz.x.sub(uEye.x), xz.y.sub(uEye.z)).length().toConst(), end = uReach.mul(far).toConst();
      If(d.lessThan(end), () => {
        const g = o.ground(xz), height = g.height.toConst(), at = uSeen.mul(vec4(xz.x, height, xz.y, 1)).toConst(), edge = at.w.add(uRoom).toConst();
        // (One on its way down may be anywhere over its cell.)
        If(falls ? uint(0).equal(uint(0)) : max(abs(at.x), abs(at.y)).lessThan(edge), () => {
          // (Fewer the farther off, and the last ones shrink away: nothing pops.)
          const thick = share(o.lies(xz)).mul(mix(float(1), float(0.35), smoothstep(end.mul(0.35), end.mul(0.9), d)));
          const size = smoothstep(0, 0.06, thick.sub(own.z)).mul(float(1).sub(smoothstep(end.mul(0.78), end, d))).toConst();
          If(size.greaterThan(0.004), () => {
            const slot = atomicAdd(drawn.element(uint(kind * 5 + 1)), uint(1)).mul(uint(2)).toConst();
            keep.element(slot).assign(vec4(cellAt, height, size));
            keep.element(slot.add(uint(1))).assign(vec4(g.normal, 0));
          });
        });
      });
    })().compute(side * side).setName(`litter-${name}`);
    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false });
    const row = read.element(instanceIndex.mul(uint(2))).toConst(), here = row.xy;
    const luck = chance(here, 1), more = chance(here, 2);
    const base = here.add(luck.xy).mul(cell);
    const placed = Fn(() => {
      const xz = base.toVar(), up = read.element(instanceIndex.mul(uint(2)).add(uint(1))).xyz.toConst(), there = row.w.toVar();
      const s = set(positionGeometry as unknown as Vec3, luck, more);
      // (One that falls comes down from `falls` metres up, over and over, at its own pace, swinging and turning over, and rests out of sight between.)
      const pace = more.y.mul(0.5).add(0.75), age = falls ? fract(uTime.mul(pace).div(falls * 1.35).add(more.w)).mul(1.35).toVar() : float(0), swing = uTime.mul(pace.mul(2.1)).add(more.z.mul(40));
      if (falls) {
        there.mulAssign(step(age, 1).mul(smoothstep(0, 0.08, age)));
        xz.addAssign(uWind.xy.mul(uWind.z).mul(age.mul(falls * 0.34)).add(vec2(sin(swing), cos(swing.mul(0.83))).mul(0.3)));
      }
      const turn = more.x.mul(Math.PI * 2).add(falls ? swing.mul(0.6) : float(0)), c = cos(turn), sn = sin(turn), roll = falls ? sin(swing).mul(0.9).add(swing.mul(0.35)) : s.tilt;
      const spin = (v: Vec3): Vec3 => {
        const t = vec3(v.x, v.y.mul(cos(roll)).sub(v.z.mul(sin(roll))), v.y.mul(sin(roll)).add(v.z.mul(cos(roll))));
        return vec3(t.x.mul(c).sub(t.z.mul(sn)), t.y, t.x.mul(sn).add(t.z.mul(c)));
      };
      // (Stood on the ground's own slope.)
      const side1 = normalize(cross(vec3(0, 0, 1), up)).toVar(), side2 = cross(up, side1).toVar();
      const lean = (v: Vec3): Vec3 => side1.mul(v.x).negate().add(up.mul(v.y)).add(side2.mul(v.z)) as unknown as Vec3;
      vNormal.assign(normalize(lean(spin(s.normal))));
      return vec3(xz.x, falls ? row.z.add(float(1).sub(age).mul(falls)) : row.z, xz.y).add(lean(spin(s.at.mul(there)))).add(up.mul(s.lift.mul(there)));
    });
    const vNormal = varying(vec3(0, 1, 0), `vLitterNormal_${name}`) as unknown as THREE.Node<"vec3"> & { assign(v: Vec3): void };
    const vAt = varying(vec3(0), `vLitterAt_${name}`) as unknown as THREE.Node<"vec3"> & { assign(v: Vec3): void };
    const vLuck = varying(luck, `vLitterLuck_${name}`) as unknown as Vec4;
    material.positionNode = Fn(() => { const p = placed().toVar(); vAt.assign(p); return p; })();
    const st = uv() as unknown as Vec2, made = paint(vLuck, st);
    if (made.alpha) { material.opacityNode = made.alpha; material.alphaTest = 0.42; }
    material.colorNode = Fn(() => {
      const look = normalize(uEye.sub(vAt)), n0 = normalize(vNormal), n = (made.clear ? n0 : n0.mul(select(dot(n0, look).lessThan(0), float(-1), float(1)))).toVar();
      const facing = dot(n, uSun), sunny = o.sun ? o.sun(vAt.xz) : float(1);
      const bright = uSunTint.mul(max(facing, 0).add(max(facing.negate(), 0).mul(made.through))).mul(sunny);
      const half1 = normalize(look.add(uSun)), sheen = max(dot(n, half1), 0).pow(18).mul(0.05);
      // (Low on a thing that sits in the ground there is less sky, and what light there is comes off the sunny soil beside it.)
      const sky = uShade.mul(n.y.mul(0.35).add(0.62)), shade = made.clear ? sky.mul(mix(vec3(0.66, 0.54, 0.4), vec3(1), made.clear)).add(uSunTint.mul(sunny).mul(max(uSun.y, 0)).mul(vec3(0.3, 0.24, 0.16)).mul(float(1).sub(n.y).mul(0.5))) : sky;
      const lit = made.color.mul(bright.add(shade)).add(uSunTint.mul(sheen).mul(sunny).mul(step(0, facing)));
      return o.air ? o.air(lit, vAt) : lit;
    })();
    (args.array as Uint32Array)[kind * 5] = geometry.getIndex()!.count;
    geometry.setIndirect(args, kind * 20);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `ground-litter-${name}`;
    mesh.frustumCulled = false;
    group.add(mesh);
    parts.push({ mesh, middle, cell, half, pick, kept });
  };

  // Leaves: oak most, beech among them, a birch leaf here and there. Each cupped along its rib and rolled at its end.
  type Set = Parameters<typeof strew>[5];
  type Paint = Parameters<typeof strew>[6];
  const cupped: Set = (p, luck, more) => {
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
  };
  const dead: Paint = (luck, st) => {
    const kind = fract(luck.w.mul(7.13)), col = floor(fract(luck.w.mul(91.7)).mul(4)), row = select(kind.lessThan(0.6), float(0), select(kind.lessThan(0.93), float(1), float(2)));
    const from = vec2(col.add(st.x), row.add(float(1).sub(st.y))).div(vec2(4, 3)), t = texture(sheet!, from) as unknown as Vec4;
    // (Some bleached grey by the winter, some dark and wet from below.)
    const age = fract(luck.w.mul(37.3)), rgb = max(t.rgb, vec3(0.001)).pow(2.2), grey = dot(rgb, vec3(0.3, 0.55, 0.15));
    // (This autumn's: gold, orange and copper over the brown of last year's.)
    const now = step(fract(luck.w.mul(613.1)), uFresh.mul(0.8)), gold = mix(vec3(2.3, 1.42, 0.5), vec3(2.0, 0.95, 0.42), fract(luck.w.mul(171.3)));
    const tone = mix(float(0.5), float(1.5), age.mul(age).mul(0.55).add(age.mul(0.45)));
    return { color: mix(rgb, vec3(grey).mul(vec3(1.1, 1, 0.86)), smoothstep(0.35, 0.95, age).mul(0.55).mul(float(1).sub(now))).mul(mix(vec3(tone), gold.mul(mix(float(0.8), float(1.15), age)), now)), alpha: t.a, through: 0.3 };
  };
  let falling: THREE.Mesh | null = null;
  if (sheet) {
    strew("leaves", leafGeometry(), 0.135, reach, (l) => l.leaves ?? none, cupped, dead);
    // And on their way down.
    strew("falling", leafGeometry(), 1.15, reach * 2.2, (l) => (l.over ?? l.leaves ?? none).mul(uFalling), cupped, dead, 11);
    falling = parts[1].mesh;
  }
  if (kinds.includes("twigs")) strew("twigs", twigGeometry(), 0.55, reach * 1.6, (l) => l.twigs ?? none, (p, luck, more) => {
    const long = more.y.mul(more.y).mul(0.5).add(0.14), q = vec3(p.x, p.z, p.y.sub(0.5));
    return { at: q.mul(vec3(long.mul(0.8), long.mul(0.8), long)), normal: normalize(vec3(p.x, p.z.add(0.004), 0).add(vec3(0, 0.0001, 0))), tilt: luck.w.sub(0.5).mul(0.12), lift: long.mul(0.012).add(0.006) };
  }, (luck, st) => {
    const age = fract(luck.w.mul(53.7));
    const ring = sin(st.y.mul(41).add(luck.w.mul(20))).mul(0.12).add(0.95);
    return { color: mix(vec3(0.1, 0.075, 0.052), vec3(0.26, 0.235, 0.2), age).mul(ring), through: 0 };
  });
  if (kinds.includes("cones")) strew("cones", coneGeometry(), 0.62, reach * 1.4, (l) => l.cones ?? none, (p, luck, more) => {
    const size = more.y.mul(0.018).add(0.045), q = vec3(p.x, p.z, p.y.sub(0.5));
    return { at: q.mul(size), normal: vec3(p.x, p.z, p.y.sub(0.5).mul(0.6)).normalize(), tilt: luck.w.sub(0.5).mul(0.6), lift: size.mul(0.3) };
  }, (luck, st) => ({ color: mix(vec3(0.05, 0.032, 0.02), mix(vec3(0.3, 0.2, 0.125), vec3(0.24, 0.205, 0.165), luck.w), smoothstep(0.1, 1, st.x)), through: 0 }));
  // Pebbles: most of them small, each flattened and lopsided its own way, half of it in the ground.
  if (kinds.includes("pebbles")) {
    const [from, to] = o.rock ?? [[0.2, 0.19, 0.165], [0.42, 0.405, 0.36]];
    strew("pebbles", pebbleGeometry(), 0.17, reach * 0.8, (l) => l.pebbles ?? none, (p, luck, more) => {
      const size = more.y.mul(more.y).mul(more.y).mul(0.036).add(0.011), wide = vec3(more.z.mul(0.5).add(0.9), more.w.mul(0.32).add(0.48), luck.w.mul(0.4).add(0.8)).toConst();
      const way = vec3(luck.w.sub(0.5), more.z.sub(0.5), more.w.sub(0.5)).mul(5).toConst(), out = sin(dot(p, way).mul(2).add(more.y.mul(6))).mul(0.16).add(1);
      return { at: p.mul(wide).mul(out).mul(size), normal: normalize((normalGeometry as unknown as Vec3).div(wide)), tilt: luck.w.sub(0.5).mul(0.7), lift: size.mul(wide.y).mul(0.04) };
    }, (luck, st) => {
      const own = fract(luck.w.mul(53.7)), fleck = fract(sin(dot(floor(st.mul(13)), vec2(12.99, 78.23)).add(luck.w.mul(90))).mul(4375.5));
      return { color: mix(vec3(...from), vec3(...to), own.mul(own)).mul(vec3(1).add(vec3(0.1, 0, -0.12).mul(fract(luck.w.mul(171.3)).sub(0.4)))).mul(fleck.mul(0.2).add(0.9)).mul(smoothstep(0.42, 0.68, st.y).mul(0.4).add(0.6)), through: 0, clear: smoothstep(0.42, 0.82, st.y) as unknown as Float };
    });
  }

  const ahead = new THREE.Vector3();
  return {
    object: group,
    environment,
    year,
    detail,
    update(renderer, camera, seconds = 0) {
      uFresh.value = year.fresh;
      uFalling.value = year.falling;
      uTime.value = seconds;
      if (falling) falling.visible = year.falling > 0.01;
      uEye.value.setFromMatrixPosition(camera.matrixWorld);
      uReach.value = Math.min(1, Math.max(0.1, detail.reach));
      camera.getWorldDirection(ahead);
      uSeen.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      uRoom.value = 0.3 * Math.max(camera.projectionMatrix.elements[0], camera.projectionMatrix.elements[5]);
      const flat = Math.hypot(ahead.x, ahead.z) || 1;
      for (const { middle, cell, half } of parts) middle.value.set(Math.round((uEye.value.x + (ahead.x / flat) * half * cell * 0.62) / cell), Math.round((uEye.value.z + (ahead.z / flat) * half * cell * 0.62) / cell));
      renderer.compute([clear, ...parts.filter((p) => p.mesh.visible).map((p) => p.pick)]);
    },
    dispose() {
      for (const { mesh, pick, kept } of parts) { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); pick.dispose(); kept.dispose(); }
      clear.dispose();
      args.dispose();
      sheet?.dispose();
    },
  };
}
