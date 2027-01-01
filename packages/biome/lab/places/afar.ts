// A meadow as it is seen from forty metres on, where no blade of it is drawn any more. Grass seen along the ground shows
// its tussocks one behind the other and nothing of what they stand on, which no picture laid on flat land can give: so
// they stand there, as a few points each. With them go the patches of drier and of damper grass, and the flowers past the
// last of those that are drawn, by the same rules that sow them near by.

import * as THREE from "three/webgpu";
import { Fn, If, abs, attribute, clamp, dFdx, dFdy, dot, float, int, log2, max, min, mix, normalize, positionGeometry, positionWorld, pow, smoothstep, sqrt, step, texture, uniform, uniformArray, vec2, vec3, vec4 } from "three/tsl";
import { type FloraHabit, type FloraSpecies, evalFloraSeason } from "webgpu-flora";
import { NO_GRASS } from "webgpu-grass";
import { PlantSite } from "../grove/site.ts";
import type { PlaceOf, Site } from "./make.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;

/** How far apart tussocks stand (m), from where to where they come up as the blades leave off, and where they are gone. */
const APART = 1.7, FROM = 38, FULL = 62, GONE = 192;
/** And where the last flower is (m): past it hardly anything of one is left to be seen. */
const LAST = 150;
/** The most heads of flowers to a tussock's own ground. */
const HEADS = 4;
/** The side of the squares that are in view or left out together (m). */
const SQUARE = 32;
/** From here on (m) most dots are bigger than the flowers are, and so many fewer of them are drawn. */
const THIN = 58;
/** Half as wide as a head is (m), for the kinds with small ones; the others' are 0.045, a spire is 0.055. */
const SMALL: Partial<Record<FloraHabit, number>> = { daisy: 0.026, cornflower: 0.024, campion: 0.018, poppy: 0.04 };

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** Where flowers stand close, and where hardly any do, a few metres on (0..1). */
const flock = (x: number, z: number) => clamp01(0.5 + 0.9 * Math.sin(x * 0.71 + 1.7 * Math.sin(z * 0.43 + 0.6)) * Math.sin(z * 0.63 - 1.3 * Math.sin(x * 0.37 - 1.1)));
/** How many of the tussocks are left so far away (m), where those behind stand hidden by those before them. */
const LEFT = { from: 80, to: 160, least: 0.4 };
const leftAt = (away: number) => 1 - (1 - LEFT.least) * THREE.MathUtils.smoothstep(away, LEFT.from, LEFT.to);
const luck = (i: number, j: number, k: number) => { const s = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453; return s - Math.floor(s); };
/** Flowers that are seen from afar: those that stand over the grass, and are more petal than leaf. */
const showy = (s: FloraSpecies) => s.archetype === "forb" && s.accentShare >= 0.8 && s.height >= 0.4;

/** Eight numbers for each: where it stands and how tall (a flower: its kind's row), then for a tussock its own number, how much of a shrub it is, and the land's fall along x and z; for a flower how many of its kind are drawn there as plants (0..1), its rank among its neighbours, and the land's fall. */
export interface Afar { tufts: Float32Array; heads: Float32Array }

/** Where they stand: worked out with the rest of the land. */
export function layAfar(o: PlaceOf, site: Site, kindAt: (x: number, z: number) => number): Afar {
  const tufts: number[] = [], heads: number[] = [], n = Math.floor((o.side - 10) / APART), from = (-n * APART) / 2, { heightAt, coverAt, slopeAt } = site;
  const near = o.plants.rules(site), kinds = o.plants.rules(site, true).flatMap((all, i) => (showy(o.plants.species[all.speciesIndex]) ? [{ all, near: near[i], row: all.speciesIndex, species: o.plants.species[all.speciesIndex] }] : []));
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = from + (i + luck(i, j, 1)) * APART, z = from + (j + luck(i, j, 2)) * APART;
    if (kindAt(x, z) === NO_GRASS || (o.pathAt?.(x, z) ?? -9) > -1.1) continue;
    const y = heightAt(x, z), cover = coverAt(x, z);
    if (y < 0.16 || luck(i, j, 6) < Math.min(0.9, 1.4 * cover - 0.4) || o.marksAt(x, z, site)[0] > 0.3 || site.onRock(x, z)) continue;
    // (Under a crown fewer the nearer its trunk, down to one in ten: a line where they end would be a ring round every tree.)
    const shrub = cover > 0.08 && luck(i, j, 3) < 0.75 ? 1 : 0, e = 0.5;
    const fall = [(heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e), (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e)] as const;
    tufts.push(x, y, z, (0.72 + 0.56 * luck(i, j, 4)) * (shrub ? 0.62 : 0.44), luck(i, j, 5), shrub, ...fall);
    // (How many of each kind stand on its ground, as the rules sow them wherever one looks, and how many of those are drawn as plants.)
    const spot = new PlantSite(x, z, y, { moisture: 0.4, soilPh: 6, fertility: 0.5, exposure: 1 - cover, shelter: cover, litter: cover, coniferShare: 0, mycorrhiza: 0 }, slopeAt);
    let all = 0;
    const here: { many: number; of: (typeof kinds)[number] }[] = [];
    for (const k of kinds) { const many = clamp01(k.all.suitability(spot)) / k.all.spacing ** 2; if (many > 0.15) { here.push({ many, of: k }); all += many; } }
    for (let q = 0, most = here.length ? Math.min(HEADS, all * 1.6 + luck(i, j, 20) - 0.5) : 0; q < most; q++) {
      // (Each of the kind that its place in the crowd falls to.)
      let c = luck(i, j, 30 + q) * all;
      const { many, of: { near: own, all: { spacing }, row, species } } = here.find((h) => (c -= h.many) <= 0) ?? here[0], inside = Math.max(Math.abs(x), Math.abs(z)) < o.plants.half;
      const hx = x + (luck(i, j, 40 + q) - 0.5) * APART * 1.3, hz = z + (luck(i, j, 60 + q) - 0.5) * APART * 1.3;
      heads.push(hx, heightAt(hx, hz) + species.height * (0.72 + 0.3 * luck(i, j, 80 + q)), hz, row, inside ? clamp01(own.suitability(spot) / spacing ** 2 / many) : 0, luck(i, j, 100 + q) * (1.7 - 1.4 * flock(hx, hz)), ...fall);
    }
  }
  return { tufts: Float32Array.from(tufts), heads: Float32Array.from(heads) };
}

export interface AfarOptions {
  noise: THREE.Texture;
  species: readonly FloraSpecies[];
  sun: Vec3; sunTint: Vec3; shadeTint: Vec3;
  /** How much of the sun reaches the ground at a place. */
  sunAt(xz: Vec2): Float;
  air(colour: Vec3, at: Vec3): Vec3;
}

export function createAfar(o: AfarOptions) {
  const eye = uniform(new THREE.Vector3()), group = new THREE.Group(), { noise } = o;
  group.name = "place-afar";
  const awayOf = (xz: Vec2) => xz.distance(vec2(eye.x, eye.z)) as unknown as Float;
  /** The noise with one tile `wide` metres across, as fine as a dot `away` metres off can show it. */
  const slow = (xz: Vec2, wide: number, away: Float) => texture(noise, xz.div(wide)).level(max(log2(away.mul((0.004 * 256) / wide).add(1e-3)), 0)) as unknown as Vec4;

  /** What the grass's colour is multiplied by: patches five to forty metres wide that have gone to seed or stand in the damp, and nothing near by, where the grass is as it is. */
  const patches = (xz: Vec2): Vec3 => Fn(() => {
    // (Most blades stand nearer than that: they need not ask.)
    const away = awayOf(xz).toVar() as unknown as Float, out = vec3(1).toVar();
    If(away.greaterThan(24), () => {
      const broad = slow(vec2(xz.x.mul(0.83).add(xz.y.mul(0.56)), xz.y.mul(0.83).sub(xz.x.mul(0.56))) as unknown as Vec2, 163, away), small = slow(xz.add(37) as unknown as Vec2, 61, away);
      const dry = smoothstep(0.47, 0.68, broad.g.mul(0.5).add(small.r.mul(0.32)).add(small.g.mul(0.18))), damp = smoothstep(0.5, 0.7, broad.r.mul(0.42).add(broad.a.mul(0.3)).add(small.a.mul(0.28)));
      const tint = mix(vec3(1), vec3(1.5, 1.26, 0.92), dry.mul(0.8)).mul(mix(vec3(1), vec3(0.68, 0.79, 0.58), damp.mul(float(1).sub(dry)).mul(0.85))).mul(small.g.sub(0.5).mul(0.3).add(small.a.sub(0.5).mul(0.34)).add(1));
      out.assign(mix(vec3(1), tint, smoothstep(24, 50, away)));
    });
    return out;
  })() as unknown as Vec3;

  /** And what where the sun does not reach. Grass there has its light from the sky, but most of it by way of other blades, which leaves it green: as flat ground it would be as blue as the sky. */
  const inShade = (sunny: Float) => mix(vec3(1.13, 1.02, 0.78), vec3(1), sunny);
  /** What the light on the meadow is multiplied by for the tussocks' own shade on the ground between them: each side toward the sun lighter, the hollows dark. In a fragment shader; `stand`: how much grass is there, for elsewhere none of it is asked for. */
  const grain = (xz: Vec2, away: Float, sunny: Float, stand: Float): Vec3 => {
    const out = vec3(1).toVar(), dx = dFdx(xz).toVar(), dy = dFdy(xz).toVar();
    If(away.greaterThan(30).and(stand.greaterThan(0.05)), () => {
      const turn = (v: Vec2) => vec2(v.x.mul(0.77).add(v.y.mul(0.64)), v.y.mul(0.77).sub(v.x.mul(0.64)));
      const tall = (at: Vec2) => { const a = texture(noise, at.div(37.1)).grad(dx.div(37.1), dy.div(37.1)), b = texture(noise, turn(at).div(23.3)).grad(turn(dx as unknown as Vec2).div(23.3), turn(dy as unknown as Vec2).div(23.3)); return a.g.mul(0.34).add(b.g.mul(0.26)).add(a.a.mul(0.2)).add(b.a.mul(0.2)).sub(0.5); };
      const toward = normalize(vec2(o.sun.x, o.sun.z).add(1e-4)), here = tall(xz).toVar(), low = float(1).sub(smoothstep(0.15, 0.7, o.sun.y)).mul(0.9).add(0.5);
      const side = here.sub(tall(xz.add(toward.mul(0.45)) as unknown as Vec2)).mul(low).mul(sunny.mul(0.8).add(0.2));
      out.assign(mix(vec3(1), inShade(sunny).mul(clamp(here.mul(1.5).add(side.mul(2.4)).add(1), 0.5, 1.55)), smoothstep(30, 58, away)));
    });
    return out as unknown as Vec3;
  };

  // ---- Tussocks: five points each, turned to the eye ----
  const SPIKES = 5, spike = new Float32Array(SPIKES * 12), corner = new Float32Array(SPIKES * 9);
  for (let s = 0; s < SPIKES; s++) {
    const r = 0.62 * Math.sqrt((s + 0.4) / SPIKES), a = s * 2.39996, own = [Math.cos(a) * r, Math.sin(a) * r, 0.62 + 0.38 * luck(s, 3, 7), 0.11 + 0.07 * luck(s, 5, 9)];
    for (let v = 0; v < 3; v++) { spike.set(own, (s * 3 + v) * 4); corner.set([[-1, 0, 0], [1, 0, 0], [(luck(s, 8, 2) - 0.5) * 1.6, 1, 0]][v], (s * 3 + v) * 9 / 3); }
  }
  const at = attribute("aAt", "vec4") as unknown as Vec4, look = attribute("aLook", "vec4") as unknown as Vec4, own = attribute("aSpike", "vec4") as unknown as Vec4;
  const toRoot = vec2(at.x.sub(eye.x), at.z.sub(eye.z)), far = toRoot.length(), across = vec2(toRoot.y.negate(), toRoot.x).div(max(far, 0.01));
  const tuft = new THREE.MeshBasicNodeMaterial({ fog: false, side: THREE.DoubleSide });
  {
    const left = float(1).sub(smoothstep(LEFT.from, LEFT.to, far).mul(1 - LEFT.least)), rank = look.x.mul(57.3).fract();
    const stands = smoothstep(FROM, FULL, far).mul(float(1).sub(smoothstep(165, GONE, far))).mul(float(1).sub(smoothstep(left.sub(0.1), left, rank.mul(0.9)))), turn = look.x.mul(6.283), c = turn.cos(), s = turn.sin(), wide = look.y.mul(0.5).add(1).mul(left.oneMinus().mul(0.6).add(1));
    const off = vec2(own.x.mul(c).sub(own.y.mul(s)), own.x.mul(s).add(own.y.mul(c))).mul(wide), side = positionGeometry.x.mul(max(own.w.mul(wide), far.mul(0.0011))), xz = vec2(at.x, at.z).add(off).add(across.mul(side)), fall = xz.sub(vec2(at.x, at.z));
    tuft.positionNode = vec3(xz.x, at.y.add(fall.x.mul(look.z)).add(fall.y.mul(look.w)).sub(0.04).add(positionGeometry.y.mul(at.w).mul(own.z).mul(stands)), xz.y).mul(step(0.004, stands)) as unknown as Vec3;
  }
  // ---- Flowers: one dot a head, a spire for those that are one ----
  const kinds = o.species.map(() => new THREE.Vector4()), uKinds = uniformArray(kinds, "vec4"), uReach = uniform(1);
  // (Their colour as a crowd of them has it: each head has its own shade in it, which makes the blue ones deeper and takes the glare from the white.)
  o.species.forEach((s, i) => { const c = new THREE.Color(s.accentColor), pale = Math.min(c.r, c.g, c.b), deep = (v: number) => v ** 1.3 * (1.08 - 0.42 * pale); kinds[i].set(deep(c.r), deep(c.g), deep(c.b), 0); });
  /** How far each is drawn as a plant (m), whether it is a spire, and half as wide as a head is (m). */
  const shapes = uniformArray(o.species.map((s) => new THREE.Vector3(s.maxRange, s.height > 0.8 ? 1 : 0, s.height > 0.8 ? 0.055 : ((s.habit && SMALL[s.habit]) ?? 0.045))), "vec3");
  const head = new THREE.MeshBasicNodeMaterial({ fog: false, side: THREE.DoubleSide, transparent: true, depthWrite: false });
  {
    const row = int(at.w), kind = uKinds.element(row) as unknown as Vec4, shape = shapes.element(row) as unknown as Vec3, last = shape.x.mul(uReach), spire = shape.y, big = look.y.mul(57.3).fract().mul(0.4).add(0.8);
    // (As many as are not there as plants. Fewer the farther off, by as much as a dot is bigger than a head there. And fewer where one looks along the ground, for grass stands before them.)
    const toEye = normalize(eye.sub(at.xyz)), facing = smoothstep(0.005, 0.16, dot(normalize(vec3(look.z.negate(), 1, look.w.negate())), toEye)), crowd = min(float(THIN).div(far), 1).pow(2).mul(mix(float(0.3), float(1), facing));
    const missing = float(1).sub(look.x.mul(float(1).sub(smoothstep(last.mul(0.8), last, far)))), shown = step(look.y, missing.mul(kind.w).mul(smoothstep(34, 52, far)).mul(crowd).mul(float(1).sub(smoothstep(125, LAST, far)))).mul(step(0.01, kind.w));
    const own = shape.z.mul(big), least = far.mul(0.0008), tall = own.mul(mix(float(0.9), float(3.6), spire)), wide = max(own, least), high = max(tall, least), p = positionGeometry;
    head.positionNode = vec3(at.x.add(across.x.mul(p.x).mul(wide)), at.y.add(p.y.mul(high)), at.z.add(across.y.mul(p.x).mul(wide))).mul(shown) as unknown as Vec3;
    const sunny = o.sunAt(vec2(at.x, at.z) as unknown as Vec2), light = mix(o.shadeTint.mul(0.56), o.sunTint, sunny.mul(0.62)), petal = kind.xyz.mul(light).mul(p.y.mul(0.12).add(big.mul(0.4)).add(0.5));
    // (No dot is smaller than a pixel. A flower that is shows what is behind it, or they would be a grain over the hill; not by all that it is smaller, for each stands for some that are not drawn.)
    head.colorNode = vec4(o.air(petal as unknown as Vec3, vec3(at.x, at.y, at.z) as unknown as Vec3).toVarying(), sqrt(own.mul(tall).div(wide.mul(high))).toVarying());
  }
  const dot3 = new Float32Array([-1, -0.6, 0, 1, -0.6, 0, 0, 1.2, 0]);

  /** One square: where its rows begin among all of them, their ranks, the lowest first, and the ball it lies in. */
  interface Part { from: number; ranks: Float32Array; ball: THREE.Sphere }
  /** All tussocks, or all flowers: every row by its square, and one mesh that holds those of the squares in view. */
  interface Crowd { mesh: THREE.Mesh<THREE.InstancedBufferGeometry>; flowers: boolean; at: Float32Array; look: Float32Array; parts: Part[] }
  let crowds: Crowd[] = [], amount = 1, bloom = 1, hideTufts = false, stale = true;
  const clear = () => { for (const { mesh } of crowds) { group.remove(mesh); mesh.geometry.dispose(); } crowds = []; };
  /** How many of these, the lowest first, are no higher than `most`. */
  const upTo = (ranks: Float32Array, most: number) => { let low = 0, high = ranks.length; while (low < high) { const m = (low + high) >> 1; if (ranks[m] <= most) low = m + 1; else high = m; } return low; };
  // What is in view is gathered anew once one has gone `STEP` metres or turned by `TURN`, and so with that much to spare: a draw for each square would cost more than all that stands in them.
  const STEP = 1.5, TURN = 0.09, wider = new THREE.PerspectiveCamera(), view = new THREE.Frustum(), through = new THREE.Matrix4();
  const gather = (camera: THREE.PerspectiveCamera) => {
    if (!stale && wider.position.distanceTo(camera.position) < STEP && wider.quaternion.angleTo(camera.quaternion) < TURN && wider.fov === camera.fov + 18 && wider.aspect === camera.aspect) return;
    stale = false;
    wider.position.copy(camera.position); wider.quaternion.copy(camera.quaternion);
    wider.fov = camera.fov + 18; wider.aspect = camera.aspect; wider.near = camera.near; wider.far = GONE * 2;
    wider.updateProjectionMatrix(); wider.updateMatrixWorld();
    view.setFromProjectionMatrix(through.multiplyMatrices(wider.projectionMatrix, wider.matrixWorldInverse), THREE.WebGPUCoordinateSystem);
    for (const { mesh, flowers, at, look, parts } of crowds) {
      if (!flowers && hideTufts) { mesh.geometry.instanceCount = 0; mesh.visible = false; continue; }
      const { aAt, aLook } = mesh.geometry.attributes as Record<string, THREE.InstancedBufferAttribute>;
      let n = 0;
      for (const { from, ranks, ball } of parts) {
        const away = Math.hypot(ball.center.x - camera.position.x, ball.center.z - camera.position.z), nearest = Math.max(0, away - ball.radius - STEP);
        if (nearest > (flowers ? LAST : GONE) || away + ball.radius + STEP < (flowers ? 34 : FROM) || !view.intersectsSphere(ball)) continue;
        // (No more than are to be seen at the square's near edge.)
        const many = upTo(ranks, amount * (flowers ? bloom * Math.min(1, THIN / Math.max(1, nearest)) ** 2 : leftAt(nearest) / 0.9));
        aAt.array.set(at.subarray(from * 4, (from + many) * 4), n * 4); aLook.array.set(look.subarray(from * 4, (from + many) * 4), n * 4);
        n += many;
      }
      mesh.geometry.instanceCount = n;
      mesh.visible = n > 0;
      for (const a of [aAt, aLook]) { a.clearUpdateRanges(); a.addUpdateRange(0, n * 4); a.needsUpdate = true; }
    }
  };
  const put = (rows: Float32Array, name: string, material: THREE.Material, base: Readonly<Record<string, [Float32Array, number]>>, rankOf: (k: number) => number, flowers = false) => {
    const squares = new Map<string, number[]>(), count = rows.length / 8, at = new Float32Array(count * 4), look = new Float32Array(count * 4), parts: Part[] = [];
    if (!count) return;
    for (let k = 0; k < rows.length; k += 8) { const id = `${Math.floor(rows[k] / SQUARE)} ${Math.floor(rows[k + 2] / SQUARE)}`, there = squares.get(id); if (there) there.push(k); else squares.set(id, [k]); }
    let from = 0;
    for (const there of squares.values()) {
      const box = new THREE.Box3(), v = new THREE.Vector3();
      there.sort((a, b) => rankOf(a) - rankOf(b));
      there.forEach((k, i) => { at.set(rows.subarray(k, k + 4), (from + i) * 4); look.set(rows.subarray(k + 4, k + 8), (from + i) * 4); box.expandByPoint(v.fromArray(rows, k)); });
      parts.push({ from, ranks: Float32Array.from(there, rankOf), ball: box.expandByScalar(1.6).getBoundingSphere(new THREE.Sphere()) });
      from += there.length;
    }
    const geometry = new THREE.InstancedBufferGeometry(), own = () => new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
    for (const [key, [data, size]] of Object.entries(base)) geometry.setAttribute(key, new THREE.BufferAttribute(data, size));
    geometry.setAttribute("aAt", own()).setAttribute("aLook", own());
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.frustumCulled = mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false;
    // (Tussocks before the land, which then need not be drawn where they hide it; flowers after it and after the water, for what is behind them shows through.)
    mesh.renderOrder = flowers ? 6 : 1;
    group.add(mesh);
    crowds.push({ mesh, flowers, at, look, parts });
  };
  return {
    object: group, patches, grain,
    /** What a tussock is coloured with needs the grass, which needs `patches`: so it is told afterwards. `meadow`: the grass's colour in its light at a place where the land lies so. */
    dress(meadow: (xz: Vec2, up: Vec3, sunny: Float) => Vec3) {
      const xz = vec2(positionWorld.x, positionWorld.z) as unknown as Vec2, up = normalize(vec3(look.z.negate(), 1, look.w.negate())).toVarying() as unknown as Vec3, high = positionGeometry.y.toVarying(), mine = look.x.toVarying(), shrub = look.y.toVarying();
      const sunny = o.sunAt(vec2(at.x, at.z) as unknown as Vec2).toVarying() as unknown as Float, sight = normalize(positionWorld.sub(eye)), through = pow(max(dot(sight, o.sun), 0), 3).mul(sunny).mul(high).mul(high);
      // (Dark at its foot, where it stands in its own shade, and pale at its tips, much less so out of the sun; and the sun through those where one looks toward it.)
      const own = mix(vec3(mix(float(0.58), float(0.74), sunny)), mix(vec3(1.2, 1.18, 1.1), mix(vec3(1.34, 1.3, 1.2), vec3(1.62, 1.44, 1.16), abs(mine.sub(0.5)).mul(2)), sunny), high).mul(mine.sub(0.5).mul(0.34).add(1)).mul(inShade(sunny)).mul(mix(vec3(1), vec3(0.62, 0.74, 0.5), shrub)).mul(vec3(1.1, 1.05, 0.5).mul(through).mul(0.9).add(1));
      tuft.colorNode = vec4(o.air(meadow(xz, up, sunny).mul(own) as unknown as Vec3, positionWorld as unknown as Vec3), 1);
    },
    /** What stands there is another land's from now on. */
    become({ tufts, heads }: Afar) {
      clear(); stale = true;
      put(tufts, "place-tussocks", tuft, { position: [corner, 3], aSpike: [spike, 4] }, (k) => (tufts[k + 4] * 57.3) % 1);
      put(heads, "place-flowers-afar", head, { position: [dot3, 3] }, (k) => heads[k + 5], true);
    },
    /** The share of them that is drawn, how far the plants near by are, and whether tussock spikes are suppressed (when farStreaks is active). */
    use(share: number, range: number, noTufts = false) { stale ||= share !== amount || noTufts !== hideTufts; amount = share; hideTufts = noTufts; uReach.value = range; },
    /** The day of the year. */
    year(date: number) { o.species.forEach((s, i) => { kinds[i].w = evalFloraSeason(s.season, date).bloom; }); bloom = Math.max(...kinds.map((k) => k.w)); stale = true; },
    update(camera: THREE.PerspectiveCamera) { eye.value.copy(camera.position); gather(camera); },
    dispose() { clear(); tuft.dispose(); head.dispose(); },
  };
}
