// The studio's table: one thing on its own ground, under the sun and the whole sky. It is the `.glb` itself that stands
// there, read back and lit plainly by what the file says, so that what is seen is what is taken away. Only the light is
// special: the sky is cut into patches and each has a depth picture of the thing from there, so shade gathers where it
// would. And while nothing moves, picture is added to picture, each with its patches of sky, its sun and its dots a little
// elsewhere, until every edge and every shadow is smooth.

import * as THREE from "three/webgpu";
import {
  Fn, Loop, abs, attribute, cameraPosition, cameraWorldMatrix, clamp, dot, exp, float, floor, fwidth, int, interleavedGradientNoise, max, mix, mod, normalMap, normalWorld, normalize, positionLocal, positionWorld, pow, reflect,
  saturate, screenCoordinate, select, sign, sin, smoothstep, step, texture, uniform, uniformArray, uv, vec2, vec3, vec4,
} from "three/tsl";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { REVERSED_DEPTH, initWebGpuRenderer, noiseTexture, pipelinesOf } from "webgpu-stage";
import { type GroundScan, type GroundTextures, groundTextures, layGrounds, seeGround } from "../../src/index.ts";
import { answered, workDone } from "../answered.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;

export const SHOWN = ["lit", "color", "normal", "roughness", "occlusion", "triangles"] as const;
export type Shown = (typeof SHOWN)[number];

export interface StudioView {
  /** Puts what a `.glb` holds on the table. `anew`: it is another thing, to be looked at from where one first does; "changed": the same thing with another outline, and one goes on looking from where one is. */
  show(file: Uint8Array, anew: boolean | "changed"): Promise<void>;
  /** What it stands on, or still water. `beyond`: what lies round that, past a tree's own shade. */
  ground(scan: GroundScan | "water", beyond?: GroundScan): void;
  /** The sun: how high it stands and where from (degrees). */
  sun(height: number, turn: number): void;
  /** 0 still, 1 a stiff breeze: moved by the numbers for it that the file has. */
  wind(strength: number): void;
  as(what: Shown): void;
  /** A person of 1.75 m beside it. */
  person(on: boolean): void;
  /** Resolves when what was asked for is on the screen, `smooth`: with every edge and shadow at its smoothest. */
  drawn(smooth?: boolean): Promise<void>;
  /** How large it is (m), and where its middle is. */
  size(): THREE.Vector3;
  middle(): THREE.Vector3;
  /** A square picture of it, with every edge and shadow smooth: from `seen`, or as one sees it now. The table is as it was after. */
  photo(side: number, seen?: { eye: THREE.Vector3; to: THREE.Vector3 }): Promise<Uint8ClampedArray<ArrayBuffer>>;
  /** Alone, on a plain dark sheet that shows its shade: for a card. */
  bare(on: boolean): void;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
}

/** Patches of the sky, how they lie in their picture, and dots a side of each. */
const SKIES = 32, ACROSS = 8, TILE = 512, SUN = 2048;
/** So many pictures are added up at most, and so many patches of sky are moved for each. */
const MOST = 80, MOVED = 8;
/** And so many for a photograph. */
const POSED = 40;
const FOV = 30, SUNLIGHT = 3.4, EXPOSURE = 0.4;
/** Under things up to this large (m) a ground's relief is followed dot by dot; under larger ones it is laid so that its tile does not show. */
const NEAR_BY = 1.5;
/** Beside things no larger than this (m) a person would only be a wall. */
export const SMALL = 0.7;
/** What a card is made of, as it is drawn. */
const CARD = [0.027, 0.037, 0.03] as const;

const golden = (i: number, k: number) => (i * [0.7548776662, 0.5698402909, 0.8191725134][k] + 0.5) % 1;
const depthPicture = (w: number, h: number, name: string) => {
  const depth = new THREE.DepthTexture(w, h);
  depth.type = THREE.FloatType;
  depth.compareFunction = REVERSED_DEPTH ? THREE.GreaterEqualCompare : THREE.LessEqualCompare;
  depth.minFilter = depth.magFilter = THREE.LinearFilter;
  depth.name = `studio-${name}`;
  return new THREE.RenderTarget(w, h, { count: 0, samples: 0, depthBuffer: true, depthTexture: depth });
};

/** Null where there is no WebGPU to draw with. `lost`: called when the graphics card stops. */
export async function createView(canvas: HTMLCanvasElement, lost: () => void): Promise<StudioView | null> {
  const boot = await initWebGpuRenderer(canvas, { antialias: false, onDeviceLost: (why) => { console.warn(why); lost(); } });
  if (!boot) return null;
  const { renderer } = boot;
  renderer.toneMapping = THREE.NoToneMapping;
  const scene = new THREE.Scene(), casters = new THREE.Scene(), camera = new THREE.PerspectiveCamera(FOV, 1, 0.02, 400), controls = new OrbitControls(camera, canvas);
  Object.assign(controls, { enableDamping: true, dampingFactor: 0.12, minPolarAngle: 0.02, maxPolarAngle: 1.6, zoomSpeed: 0.8, zoomToCursor: true, screenSpacePanning: true });

  // --- the light: the sun, and a sky that is brighter toward it and paler low down ---

  const sun = uniform(new THREE.Vector3(0.5, 0.6, 0.4)), sunTint = uniform(new THREE.Vector3(1, 0.95, 0.87)), skyTint = uniform(new THREE.Vector3(0.85, 0.95, 1.1)), haze = uniform(new THREE.Vector3(0.6, 0.66, 0.7));
  const zenith = vec3(0.2, 0.36, 0.66).mul(skyTint);
  const skyAlong = (d: Vec3): Vec3 => mix(haze as unknown as Vec3, zenith, pow(saturate(d.y), 0.55)) as unknown as Vec3;
  const row = () => uniformArray(Array.from({ length: SKIES + 1 }, () => new THREE.Vector4()), "vec4");
  /** For each patch, and last the sun: where a place falls in its picture (across, up, depth), the way to it with how far a dot of its picture reaches, and its light. */
  const across = row(), upward = row(), deep = row(), toward = row(), glow = row();
  const skyMap = depthPicture(TILE * ACROSS, (TILE * SKIES) / ACROSS, "sky"), sunMap = depthPicture(SUN, SUN, "sun");
  const skyLook = texture(skyMap.depthTexture!), sunLook = texture(sunMap.depthTexture!);
  /** How much of the light from patch `i` comes past the thing to `p`, whose side is turned as `n`. */
  const past = (look: THREE.TextureNode, i: THREE.Node<"int"> | number, p: Vec3, n: Vec3, tile: (at: Vec2) => Vec2, stray: Vec2 | null, dots: number): Float => {
    const t = toward.element(i) as unknown as Vec4, q = vec4(p.add(n.mul(t.w.mul(1.2).mul(sign(dot(n, t.xyz))))).add(t.xyz.mul(t.w)), 1).toConst();
    // (Behind the thing the way runs out of its picture: as deep as that goes.)
    const at = vec2(dot(q, across.element(i) as unknown as Vec4), dot(q, upward.element(i) as unknown as Vec4)).toConst(), z = clamp(dot(q, deep.element(i) as unknown as Vec4), 0, 1);
    const within = step(max(abs(at.x.sub(0.5)), abs(at.y.sub(0.5))), 0.5 - 1.5 / dots), here = clamp(stray ? at.add(stray.div(dots)) : at, 1 / dots, 1 - 1 / dots);
    return mix(float(1), look.sample(tile(here as unknown as Vec2)).compare(z) as unknown as Float, within) as unknown as Float;
  };
  const inSun = (p: Vec3, n: Vec3): Float => {
    // (Nine looks round about: an edge as soft as the sun is wide, before the pictures that are added up see to it.)
    const turn = interleavedGradientNoise(screenCoordinate.xy).mul(6.2832).toConst(), c = turn.cos().toConst(), s = turn.sin().toConst();
    let sum: Float = float(0);
    for (let k = 0; k < 9; k++) { const r = Math.sqrt((k + 0.5) / 9) * 2.4, a = k * 2.39996, x = Math.cos(a) * r, y = Math.sin(a) * r; sum = sum.add(past(sunLook, SKIES, p, n, (at) => at, vec2(c.mul(x).sub(s.mul(y)), s.mul(x).add(c.mul(y))) as unknown as Vec2, SUN)) as unknown as Float; }
    return sum.div(9) as unknown as Float;
  };
  /** The sky's light on a side turned as `n`; and on its other side, into `behind`, where that is asked for. */
  const fromSky = (p: Vec3, n: Vec3, behind: Vec3 | null): Vec3 => {
    const sum = vec3(0).toVar();
    Loop({ start: int(0), end: int(SKIES), type: "int", condition: "<" }, ({ i }: { i: THREE.Node<"int"> }) => {
      const k = float(i), corner = vec2(mod(k, ACROSS), floor(k.div(ACROSS))), faces = dot(n, (toward.element(i) as unknown as Vec4).xyz).toConst();
      const lit = past(skyLook, i, p, n, (at) => at.add(corner).div(vec2(ACROSS, SKIES / ACROSS)) as unknown as Vec2, null, TILE), light = (glow.element(i) as unknown as Vec4).xyz.mul(lit).toConst();
      sum.addAssign(light.mul(max(faces, 0)));
      if (behind) (behind as unknown as { addAssign(v: unknown): void }).addAssign(light.mul(max(faces.negate(), 0)));
    });
    return sum as unknown as Vec3;
  };
  /** The ground's own mean colour (linear), for the light it throws up. */
  const soil = uniform(new THREE.Vector3(0.12, 0.1, 0.07));

  // --- what a surface looks like in it ---

  const what = uniform(0), breeze = uniform(0), time = uniform(0), tall = uniform(1);
  const film = (c: Vec3): Vec3 => { const l = c.mul(EXPOSURE).toVar(); return saturate(l.mul(l.mul(2.51).add(0.03)).div(l.mul(l.mul(2.43).add(0.59)).add(0.14))) as unknown as Vec3; };
  const raw = (v: Vec3 | Float): Vec3 => pow(vec3(v as Vec3), vec3(2.2)) as unknown as Vec3;
  /** `through`: the light that comes through a leaf from its other side, as a share and a colour. */
  const lightOn = (albedo: Vec3, n: Vec3, side: Vec3, roughness: Float, open: Float, ownSun: Float | null, through: { share: number; colour: Vec3 } | null = null): Vec3 => Fn(() => {
    const p = positionWorld as unknown as Vec3, v = normalize(cameraPosition.sub(p)).toVar(), nl = saturate(dot(n, sun)).toVar(), nv = max(dot(n, v), 0.05).toVar(), rough = clamp(roughness, 0.06, 1).toVar();
    const behind = vec3(0).toVar(), lit = inSun(p, side).mul(ownSun ?? 1).toVar(), direct = nl.mul(lit).toVar(), sky = fromSky(p, n, through ? (behind as unknown as Vec3) : null).toVar();
    // What the ground throws back: where it lies in the sun itself, more.
    const below = vec3(p.x.add(n.x.mul(p.y)), 0, p.z.add(n.z.mul(p.y))), groundSun = past(sunLook, SKIES, below as unknown as Vec3, vec3(0, 1, 0) as unknown as Vec3, (at) => at, null, SUN);
    const floorLight = soil.mul(sunTint.mul(groundSun.mul(sun.y).mul(SUNLIGHT)).add(skyTint.mul(0.7))).toVar(), back = floorLight.mul(float(0.5).sub(n.y.mul(0.5)));
    const h = normalize(sun.add(v)), nh = saturate(dot(n, h)), a2 = pow(rough, 4), d = a2.div(pow(nh.mul(nh).mul(a2.sub(1)).add(1), 2).mul(Math.PI));
    const edge = float(1).sub(saturate(dot(v, h))), shine = d.mul(float(0.04).add(pow(edge, 5).mul(0.96))).mul(0.25).div(max(nv.mul(0.8).add(0.2).mul(nl.mul(0.8).add(0.2)), 0.05)).mul(direct).mul(SUNLIGHT);
    const mirror = reflect(v.negate(), n), fresnel = float(0.04).add(pow(float(1).sub(nv), 5).mul(float(1).sub(rough).max(0.04)));
    const kept = albedo.mul(sunTint.mul(direct.mul(SUNLIGHT)).add(sky.add(back).mul(open))).toVar();
    if (through) {
      const beyond = sunTint.mul(saturate(dot(n, sun).negate()).mul(lit).mul(SUNLIGHT)).add(behind.add(floorLight.mul(float(0.5).add(n.y.mul(0.5)))).mul(open));
      kept.assign(mix(kept, through.colour.mul(beyond), through.share));
    }
    return kept.add(sunTint.mul(shine.min(8))).add(mix(soil.mul(0.6) as unknown as Vec3, skyAlong(mirror as unknown as Vec3), saturate(mirror.y.mul(3).add(0.5))).mul(fresnel).mul(open).mul(sky.y.min(1)));
  })() as unknown as Vec3;
  const pick = (maps: Vec3[]): Vec3 => maps.reduceRight((rest, m, i) => (i === maps.length - 1 ? m : (select(what.lessThan(i + 0.5), m, rest) as unknown as Vec3)));

  /** Where the wind puts a corner, by the file's own numbers for it (webgpu-trees, docs/EXPORT.md). */
  const swayed = (g: THREE.BufferGeometry): Vec3 => {
    if (!g.getAttribute("uv1") || !g.getAttribute("uv2")) return positionLocal as unknown as Vec3;
    const a = attribute<"vec2">("uv1", "vec2"), b = attribute<"vec2">("uv2", "vec2"), own = b.x.mul(6.2832), gust = breeze.mul(sin(time.mul(0.37)).mul(0.3).add(0.8));
    const whole = gust.mul(tall).mul(0.05).mul(a.x.mul(a.x)).mul(sin(time.mul(1.1)).mul(0.35).add(0.6)), limb = gust.mul(pow(tall, 0.6)).mul(0.035).mul(a.y), leaf = gust.mul(pow(tall, 0.35)).mul(0.012).mul(b.y);
    return positionLocal.add(vec3(whole.add(limb.mul(sin(time.mul(1.9).add(own)).mul(0.6))), limb.mul(sin(time.mul(1.6).add(own.mul(1.7)))), limb.mul(sin(time.mul(2.3).add(own.mul(2.3))).mul(0.5))))
      .add(vec3(sin(time.mul(7).add(own.mul(5)).add(positionLocal.z.mul(3))), sin(time.mul(6.1).add(own.mul(7)).add(positionLocal.x.mul(3))), sin(time.mul(8.3).add(own.mul(3)).add(positionLocal.y.mul(3)))).mul(leaf)) as unknown as Vec3;
  };
  const clay = texture(new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)), lines = uniform(0);
  (clay.value as THREE.Texture).needsUpdate = true;
  /** A mesh of the file as it is drawn here, as it casts its shade, and as its triangles alone. */
  function dress(mesh: THREE.Mesh, level: THREE.Group, shade: THREE.Group, wires: THREE.Group): () => void {
    const m = mesh.material as THREE.MeshStandardMaterial, g = mesh.geometry, cut = m.alphaTest > 0, at = uv(), move = swayed(g), colour = (m.map ? texture(m.map, at) : vec4(1)) as unknown as Vec4;
    const alpha = m.vertexColors && g.getAttribute("color")?.itemSize === 4 ? colour.a.mul(attribute<"vec4">("color", "vec4").a) : colour.a;
    const lit = new THREE.MeshBasicNodeMaterial({ side: m.side }), plain = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, colorWrite: false }), wire = new THREE.MeshBasicNodeMaterial({ wireframe: true, side: THREE.DoubleSide, color: 0x1c2a22 });
    lit.positionNode = plain.positionNode = wire.positionNode = move;
    for (const t of [m.map, m.normalMap, m.roughnessMap]) if (t) t.anisotropy = 8;
    if (cut) {
      plain.alphaTest = m.alphaTest;
      plain.opacityNode = alpha;
      // (As much of a dot as the cut leaves of it, to either side alike: three's own soft edge lies all on the leaf's side of the cut, and far off nothing thin is left of it.)
      const a = alpha.toVar(), kept = saturate(a.sub(m.alphaTest).div(max(fwidth(a), 0.002)).add(0.5)).toVar();
      lit.alphaToCoverage = true;
      lit.opacityNode = kept;
      lit.maskNode = kept.greaterThan(0);
    }
    const tone = m.vertexColors ? (attribute<"vec4">("color", "vec4").rgb as unknown as Vec3) : (vec3(1) as unknown as Vec3), base = colour.rgb.mul(vec3(m.color.r, m.color.g, m.color.b)).mul(tone).toVar();
    const bump = m.normalMap ? normalMap(texture(m.normalMap, at), vec2(m.normalScale.x, m.normalScale.y)) : null, n = (bump ? normalize(cameraWorldMatrix.mul(vec4(bump as unknown as Vec3, 0)).xyz) : normalWorld).toVar() as unknown as Vec3;
    const surface = m.roughnessMap ? texture(m.roughnessMap, at) : null, rough = (surface ? surface.g.mul(m.roughness) : float(m.roughness)) as unknown as Float, open = (m.aoMap && surface ? surface.r : float(1)) as unknown as Float;
    // (A leaf lets light through, where the file says so.)
    const thin = (m.userData.gltfExtensions as Record<string, { diffuseTransmissionFactor: number; diffuseTransmissionColorFactor: [number, number, number] }> | undefined)?.KHR_materials_diffuse_transmission;
    const through = thin ? { share: thin.diffuseTransmissionFactor, colour: mix(colour.rgb.mul(vec3(...thin.diffuseTransmissionColorFactor)), vec3(0.42), lines) as unknown as Vec3 } : null;
    const picked = lightOn(mix(base as unknown as Vec3, vec3(0.42), lines) as unknown as Vec3, n, normalWorld as unknown as Vec3, rough, open, null, through);
    lit.colorNode = vec4(pick([film(picked), base as unknown as Vec3, raw(n.mul(0.5).add(0.5) as unknown as Vec3), raw(rough), raw(open), film(picked)]), 1);
    level.add(new THREE.Mesh(g, lit)); shade.add(new THREE.Mesh(g, plain)); wires.add(new THREE.Mesh(g, wire));
    for (const o of [level, shade, wires]) for (const c of o.children) c.frustumCulled = false;
    return () => { g.dispose(); for (const k of [lit, plain, wire]) k.dispose(); for (const t of new Set([m.map, m.normalMap, m.roughnessMap, m.aoMap])) t?.dispose(); };
  }

  // --- the ground under it ---

  const noise = noiseTexture(), far = uniform(6), crown = uniform(3), bareness = uniform(0);
  const backdrop = (): Vec3 => { const d = normalize(positionWorld.sub(cameraPosition)); return film(mix(haze as unknown as Vec3, zenith.mul(1.1), pow(saturate(d.y.mul(0.9)), 0.8)) as unknown as Vec3); };
  const faded = (lit: Vec3): Vec3 => { const away = positionWorld.xz.length(), eye = positionWorld.sub(cameraPosition).length(); return mix(film(haze as unknown as Vec3), lit, exp(away.div(far).pow(3).negate()).mul(exp(eye.div(far.mul(3.4)).pow(4).negate()))) as unknown as Vec3; };
  const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const groundMesh = new THREE.Mesh(plane, new THREE.MeshBasicNodeMaterial());
  groundMesh.frustumCulled = false;
  scene.add(groundMesh);
  let near: { textures: GroundTextures; material: THREE.MeshBasicNodeMaterial } | null = null, broad: { material: THREE.MeshBasicNodeMaterial; free: () => void } | null = null, scan: GroundScan | "water" | null = null, round: GroundScan | null = null;
  /** `mean`: its mean colour, where that is not `soil`. */
  const groundOf = (there: () => { color: Vec3; normal: Vec3; roughness: Float; open: Float; sunlit?: Float; mean?: Vec3 }) => {
    const material = new THREE.MeshBasicNodeMaterial(), flat = vec3(0, 1, 0) as unknown as Vec3, one = float(1) as unknown as Float;
    material.colorNode = Fn(() => {
      // (A calmer floor than it is: it is not what one came to see.)
      const g = there(), own = mix(g.mean ?? (soil as unknown as Vec3), g.color, g.mean ? 0.42 : 0.62).mul(0.86), calm = mix(vec3(dot(own, vec3(0.2126, 0.7152, 0.0722))), own, g.mean ? 0.78 : 1).toVar() as unknown as Vec3, plain = lightOn(vec3(0.25) as unknown as Vec3, flat, flat, one, one, null);
      // (Under a map shown alone the ground is a plain sheet.)
      return vec4(faded(film(select(what.lessThan(0.5), lightOn(calm, g.normal.toVar() as unknown as Vec3, flat, g.roughness, g.open.mul(0.55).add(0.45) as unknown as Float, g.sunlit ? (g.sunlit.mul(0.65).add(0.35) as unknown as Float) : null), plain) as unknown as Vec3)), 1);
    })();
    return material;
  };
  /** A pond's still water: dark, and the sky in it. */
  const water = groundOf(() => {
    const at = positionWorld.xz, wave = texture(noise, at.mul(0.9) as unknown as Vec2).xy.add(texture(noise, at.mul(2.3) as unknown as Vec2).xy).sub(1).mul(0.05);
    return { color: vec3(0.012, 0.018, 0.012) as unknown as Vec3, normal: normalize(vec3(wave.x, 1, wave.y)) as unknown as Vec3, roughness: float(0.07) as unknown as Float, open: float(1) as unknown as Float };
  });
  /** For a picture of the thing alone: a sheet that shows nothing but its shade. */
  const sheet = new THREE.MeshBasicNodeMaterial();
  sheet.colorNode = Fn(() => {
    const p = positionWorld as unknown as Vec3, up = vec3(0, 1, 0) as unknown as Vec3;
    return vec4(vec3(...CARD).mul(mix(float(0.22), float(1), saturate(inSun(p, up).mul(0.6).add(saturate(fromSky(p, up, null).y.div(skyTint.y)).mul(0.4))))), 1);
  })();
  let laid: THREE.MeshBasicNodeMaterial | null = null;
  const lay = () => {
    layDown();
    groundMesh.material = bareness.value > 0 ? sheet : laid ?? groundMesh.material;
  };
  const layDown = () => {
    if (!scan) return;
    if (scan === "water") { laid = water; soil.value.set(0.012, 0.018, 0.012); return; }
    if (size <= NEAR_BY) {
      if (near && near.textures.n !== scan.n) { near.textures.dispose(); near.material.dispose(); near = null; }
      if (!near) {
        const textures = groundTextures(scan);
        near = { textures, material: groundOf(() => seeGround(textures, { xz: positionWorld.xz as unknown as Vec2, view: positionWorld.sub(cameraPosition) as unknown as Vec3, sun: normalize(sun) as unknown as Vec3 })) };
      } else near.textures.set(scan);
      laid = near.material;
    } else {
      broad?.free();
      const two = round && round.n === scan.n ? round : null, scans = layGrounds(two ? [scan, two] : [scan]), beyond = two ? meanOf(two) : null;
      const material = groundOf(() => {
        const xz = positionWorld.xz as unknown as Vec2;
        if (!beyond) return scans.lay({ xz, share: [float(1) as unknown as Float], noise });
        // (Its own litter lies under it, thick by the trunk, and thins out to the meadow about where its crown ends, further here than there.)
        const broadly = texture(noise, xz.div(crown.mul(2.6)) as unknown as Vec2), drift = broadly.r.sub(0.5).mul(0.9).add(texture(noise, xz.mul(0.23) as unknown as Vec2).r.sub(0.5).mul(0.55)).add(texture(noise, xz.mul(1.1) as unknown as Vec2).b.sub(0.5).mul(0.3));
        const own = smoothstep(1.25, 0.1, xz.length().div(crown).add(drift)).toVar() as unknown as Float, ground = scans.lay({ xz, share: [own, own.oneMinus().mul(0.9) as unknown as Float], noise, soft: 0.5 });
        // (No meadow is one green: paler and darker by the stride and by the stone's throw.)
        const patchy = float(0.72).add(texture(noise, xz.mul(0.045) as unknown as Vec2).r.mul(0.36)).add(broadly.b.mul(0.2)), tinge = mix(vec3(1.1, 1, 0.86), vec3(0.88, 1, 1), texture(noise, xz.mul(0.071) as unknown as Vec2).b);
        return { ...ground, color: ground.color.mul(patchy).mul(tinge) as unknown as Vec3, mean: mix(vec3(...beyond), soil as unknown as Vec3, own).mul(patchy).mul(tinge) as unknown as Vec3 };
      });
      broad = { material, free: () => { scans.dispose(); material.dispose(); } };
      laid = material;
    }
    soil.value.set(...meanOf(scan));
  };
  /** A ground's mean colour (linear). */
  function meanOf({ color }: GroundScan): [number, number, number] {
    const count = Math.ceil(color.length / (3 * 97)), sum: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < color.length; i += 3 * 97) for (let k = 0; k < 3; k++) sum[k] += (color[i + k] / 255) ** 2.2 / count;
    return sum;
  }
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false }));
  (dome.material as THREE.MeshBasicNodeMaterial).colorNode = vec4(mix(backdrop(), vec3(...CARD), bareness), 1);
  dome.renderOrder = -1;
  dome.frustumCulled = false;
  scene.add(dome);

  // --- a person, for scale ---

  const body = new THREE.Shape();
  // (Half of a standing figure's outline, in metres, from the crown of the head down; mirrored.)
  const half: [number, number][] = [[0, 1.75], [0.055, 1.74], [0.085, 1.69], [0.088, 1.62], [0.07, 1.55], [0.05, 1.52], [0.052, 1.475], [0.12, 1.445], [0.19, 1.42], [0.222, 1.36], [0.24, 1.2], [0.255, 1.02], [0.262, 0.84], [0.25, 0.75], [0.228, 0.76], [0.222, 0.86], [0.205, 1.04], [0.185, 1.2], [0.172, 1.1], [0.176, 0.95], [0.168, 0.7], [0.148, 0.47], [0.132, 0.24], [0.12, 0.08], [0.15, 0.02], [0.14, 0], [0.055, 0], [0.05, 0.08], [0.046, 0.3], [0.036, 0.5], [0.014, 0.8]];
  body.setFromPoints([...half, ...half.slice(1).reverse().map(([x, y]) => [-x, y] as [number, number])].map(([x, y]) => new THREE.Vector2(x, y)));
  const figure = new THREE.Mesh(new THREE.ShapeGeometry(body), new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide })), figureShade = new THREE.Mesh(figure.geometry, new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, colorWrite: false }));
  (figure.material as THREE.MeshBasicNodeMaterial).colorNode = vec4(film(vec3(0.16, 0.17, 0.17).mul(skyTint.mul(0.9).add(sunTint.mul(0.5))) as unknown as Vec3), 1);
  figure.visible = figureShade.visible = false;
  scene.add(figure); casters.add(figureShade);

  // --- drawing ---

  let on: { group: THREE.Group; shade: THREE.Group; wires: THREE.Group; free: () => void } | null = null, size = 1, windy = 0, shape: Shown = "lit";
  const box = new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5)), middle = new THREE.Vector3(), eye = new THREE.OrthographicCamera(), place = new THREE.Vector3(), R = new THREE.Vector3(), U = new THREE.Vector3(), D = new THREE.Vector3(), corner = new THREE.Vector3();
  /** Draws the thing's depth as seen from along `d` into the part of `target` that is patch `i`'s, and says where a place falls there. */
  const from = (target: THREE.RenderTarget, i: number, d: THREE.Vector3, dots: number, clear: boolean) => {
    const reach = box.getSize(corner).length() * 0.5 + 0.01, off = reach * 1.05;
    eye.position.copy(middle).addScaledVector(d, off);
    eye.up.set(0, Math.abs(d.y) > 0.99 ? 0 : 1, Math.abs(d.y) > 0.99 ? 1 : 0);
    eye.lookAt(middle);
    eye.updateMatrixWorld();
    eye.matrixWorld.extractBasis(R, U, D);
    let r = 0, u = 0;
    for (let k = 0; k < 8; k++) { place.set(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z).sub(middle); r = Math.max(r, Math.abs(place.dot(R))); u = Math.max(u, Math.abs(place.dot(U))); }
    r *= 1 + 4 / dots; u *= 1 + 4 / dots;
    const near0 = off - reach, far0 = off + reach, long = far0 - near0;
    Object.assign(eye, { left: -r, right: r, top: u, bottom: -u, near: near0, far: far0 });
    eye.updateProjectionMatrix();
    (across.array[i] as THREE.Vector4).set(R.x / (2 * r), R.y / (2 * r), R.z / (2 * r), 0.5 - middle.dot(R) / (2 * r));
    (upward.array[i] as THREE.Vector4).set(-U.x / (2 * u), -U.y / (2 * u), -U.z / (2 * u), 0.5 + middle.dot(U) / (2 * u));
    const c = middle.dot(D);
    if (REVERSED_DEPTH) (deep.array[i] as THREE.Vector4).set(D.x / long, D.y / long, D.z / long, (far0 - off - c) / long);
    else (deep.array[i] as THREE.Vector4).set(-D.x / long, -D.y / long, -D.z / long, (off + c - near0) / long);
    (toward.array[i] as THREE.Vector4).set(D.x, D.y, D.z, (2 * Math.max(r, u)) / dots);
    if (i < SKIES) target.viewport.set((i % ACROSS) * TILE, Math.floor(i / ACROSS) * TILE, TILE, TILE);
    renderer.setRenderTarget(target);
    renderer.autoClear = clear;
    renderer.render(casters, eye);
    renderer.autoClear = true;
  };
  const way = new THREE.Vector3(), sunAt = new THREE.Vector3();
  /** Patch `i` of the sky at its `turn`-th place: each stays in its own part, so that they always cover the whole. */
  const patch = (i: number, turn: number) => {
    const y = (i + (turn ? golden(turn, 0) : 0.5)) / SKIES, a = 2 * Math.PI * ((i * 0.6180339887 + (turn ? golden(turn, 1) - 0.5 : 0) * 0.36) % 1), s = Math.sqrt(1 - y * y);
    way.set(Math.cos(a) * s, y, Math.sin(a) * s);
    const g = 1.12 - 0.24 * y, ring = 0.9 * Math.max(0, way.dot(sun.value)) ** 6, k = 2 / SKIES;
    (glow.array[i] as THREE.Vector4).set((skyTint.value.x * g + ring * sunTint.value.x) * k, (skyTint.value.y * g + ring * sunTint.value.y) * k, (skyTint.value.z * g + ring * sunTint.value.z) * k, 0);
    return way;
  };
  /** The picture of the sky's patches cannot be emptied in part: a sheet at the far end is drawn over a part instead. */
  const wipe = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicNodeMaterial({ colorWrite: false, depthFunc: THREE.AlwaysDepth, side: THREE.DoubleSide }));
  (wipe.material as THREE.MeshBasicNodeMaterial).vertexNode = vec4(attribute<"vec3">("position", "vec3").xy, REVERSED_DEPTH ? 0 : 1, 1);
  wipe.frustumCulled = false;
  wipe.renderOrder = -10;
  casters.add(wipe);
  const drawSun = (turn: number) => {
    sunAt.copy(sun.value);
    if (turn) { const r = 0.022 * Math.sqrt(golden(turn, 0)), a = 6.2832 * golden(turn, 1); R.set(-sun.value.z, 0, sun.value.x).normalize(); U.crossVectors(sun.value, R); sunAt.addScaledVector(R, Math.cos(a) * r).addScaledVector(U, Math.sin(a) * r).normalize(); }
    wipe.visible = false;
    from(sunMap, SKIES, sunAt, SUN, true);
  };
  const drawSky = (first: number, many: number, turn: number) => { wipe.visible = true; for (let i = first; i < first + many; i++) from(skyMap, i % SKIES, patch(i % SKIES, turn), TILE, false); };

  const target = (samples: number) => { const t = new THREE.RenderTarget(4, 4, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, samples, depthBuffer: samples > 0 }); t.texture.minFilter = t.texture.magFilter = THREE.NearestFilter; t.texture.generateMipmaps = false; return t; };
  const frame = target(4), sums = [target(0), target(0)], share = uniform(1);
  const now = texture(frame.texture), before = texture(sums[0].texture), after = texture(sums[1].texture);
  const add = new THREE.QuadMesh(new THREE.MeshBasicNodeMaterial({ depthTest: false, depthWrite: false })), put = new THREE.QuadMesh(new THREE.MeshBasicNodeMaterial({ depthTest: false, depthWrite: false }));
  (add.material as THREE.MeshBasicNodeMaterial).fragmentNode = mix(before.sample(uv()), now.sample(uv()), share);
  // (A grain finer than a step of the screen, or a soft sky shows bands.)
  (put.material as THREE.MeshBasicNodeMaterial).colorNode = vec4(after.sample(uv()).rgb.add(interleavedGradientNoise(screenCoordinate.xy).sub(0.5).mul(0.0035)), 1);

  /** Draws the thing as `lens` sees it and adds that to `n` pictures there are, in the first of `kept`. */
  const addTo = (lens: THREE.PerspectiveCamera, shot: THREE.RenderTarget, kept: THREE.RenderTarget[], n: number, x: number, y: number) => {
    if (n > 0) lens.setViewOffset(x, y, golden(n, 0) - 0.5, golden(n, 1) - 0.5, x, y); else lens.clearViewOffset();
    dome.position.copy(lens.position);
    dome.scale.setScalar(lens.far * 0.5);
    renderer.setRenderTarget(shot);
    renderer.render(scene, lens);
    share.value = 1 / (n + 1);
    now.value = shot.texture;
    before.value = kept[0].texture;
    renderer.setRenderTarget(kept[1]);
    add.render(renderer);
    kept.reverse();
  };

  let turn = 0, summed = 0, relit = true, posing = false, waiting: { smooth: boolean; done: () => void }[] = [], last = performance.now();
  const again = () => { summed = 0; };
  controls.addEventListener("change", again);
  const fit = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(w, h, false);
    const { x, y } = renderer.getDrawingBufferSize(new THREE.Vector2());
    for (const t of [frame, ...sums]) t.setSize(x, y);
    camera.aspect = w / h;
    camera.fov = w / h < 1 ? (2 * Math.atan(Math.tan((FOV * Math.PI) / 360) / Math.sqrt(w / h)) * 180) / Math.PI : FOV;
    camera.updateProjectionMatrix();
    again();
  };
  new ResizeObserver(fit).observe(canvas);
  renderer.setAnimationLoop(() => {
    controls.update();
    const t = performance.now(), pass = Math.min(0.1, (t - last) / 1000);
    last = t;
    if (!on || posing) return;
    if (windy > 0) { time.value += pass; summed = 0; }
    if (summed >= MOST) return;
    const pending = (pipelinesOf(renderer)?.pending() ?? 0) > 0;
    if (pending) { summed = 0; relit = true; }
    if (relit) { turn = 0; drawSun(0); drawSky(0, SKIES, 0); relit = false; }
    else if (windy > 0) { drawSun(0); turn++; drawSky(turn * MOVED, MOVED, 0); }
    else if (summed > 0) { turn++; drawSun(turn); drawSky(turn * MOVED, MOVED, turn); }
    const { x, y } = renderer.getDrawingBufferSize(place as unknown as THREE.Vector2) as THREE.Vector2;
    addTo(camera, frame, sums, summed, x, y);
    after.value = sums[0].texture;
    renderer.setRenderTarget(null);
    put.render(renderer);
    if (pending) return;
    summed++;
    if (windy > 0) summed = MOST;
    for (const w of waiting.filter((k) => !k.smooth || summed >= MOST)) w.done();
    waiting = waiting.filter((k) => k.smooth && summed < MOST);
  });

  const loader = new GLTFLoader(), measure = new THREE.Vector3();
  let standing = false;
  /** Puts the person to the left of the thing as one sees it, the eye stepping back until both have room between the panes; beside a tree they stand under its crown. */
  /** For a card: moves the camera, turned as it is, to where every corner of a thing over the ground just fits into `share` of the picture. */
  const fitIn = (group: THREE.Object3D, share: number) => {
    const up = Math.tan((camera.fov * Math.PI) / 360) * share, wide = up * camera.aspect, v = new THREE.Vector3();
    let right = -Infinity, left = -Infinity, top = -Infinity, foot = -Infinity;
    camera.updateMatrixWorld();
    group.updateWorldMatrix(true, true);
    group.traverse((o) => {
      const corners = (o as THREE.Mesh).geometry?.getAttribute("position");
      if (corners) for (let i = 0; i < corners.count; i++) {
        v.fromBufferAttribute(corners, i).applyMatrix4(o.matrixWorld);
        v.y = Math.max(0, v.y);
        v.applyMatrix4(camera.matrixWorldInverse);
        right = Math.max(right, v.x + wide * v.z); left = Math.max(left, wide * v.z - v.x);
        top = Math.max(top, v.y + up * v.z); foot = Math.max(foot, up * v.z - v.y);
      }
    });
    const before = camera.position.clone();
    camera.position.copy(v.set((right - left) / 2, (top - foot) / 2, Math.max((right + left) / (2 * wide), (top + foot) / (2 * up))).applyMatrix4(camera.matrixWorld));
    controls.target.add(before.subVectors(camera.position, before));
    controls.update();
  };
  const beside = () => {
    const back = camera.position.clone().sub(controls.target), far = back.length(), slope = Math.tan((camera.fov * Math.PI) / 360), c = new THREE.Vector2(back.x, back.z).normalize();
    const across = (Math.abs(c.y) * measure.x + Math.abs(c.x) * measure.z) / 2, seen = far * slope * camera.aspect * (canvas.clientWidth > 1080 ? 1 - 720 / canvas.clientWidth : 0.92);
    let left = across + 0.42;
    if (left + 0.4 > seen && measure.y > 3) left = seen * 0.6;
    else if (standing && size > SMALL) {
      const more = Math.max((left + 0.4) / seen, (1.9 - controls.target.y) / (far * slope * 0.85));
      if (more > 1) { camera.position.copy(controls.target).addScaledVector(back, more); controls.update(); }
    }
    for (const f of [figure, figureShade]) { f.position.set(middle.x - c.y * left, 0, middle.z + c.x * left); f.rotation.y = Math.atan2(c.x, c.y); }
  };
  let asked = 0;
  fit();
  return {
    camera, controls,
    async show(file, anew) {
      const mine = ++asked, gltf = await loader.parseAsync((file.buffer as ArrayBuffer).slice(file.byteOffset, file.byteOffset + file.byteLength), "");
      if (mine !== asked) return;
      const group = new THREE.Group(), shade = new THREE.Group(), wires = new THREE.Group(), frees: (() => void)[] = [];
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) frees.push(dress(o as THREE.Mesh, group, shade, wires)); });
      const old = on, was = size;
      if (anew) {
        box.setFromObject(group);
        // (What is in the ground is not seen.)
        box.min.y = Math.min(Math.max(0, box.min.y), box.max.y * 0.5);
        box.getSize(measure);
        box.getCenter(middle);
        size = Math.max(measure.x, measure.y, measure.z);
        tall.value = measure.y;
      }
      wires.visible = shape === "triangles";
      scene.add(group, wires);
      casters.add(shade);
      on = { group, shade, wires, free: () => { scene.remove(group, wires); casters.remove(shade); for (const f of frees) f(); } };
      old?.free();
      if (anew === true) {
        const card = bareness.value > 0, wide = Math.max(measure.x, measure.z), d = Math.max(measure.y, wide / Math.min(1.25, camera.aspect)) / (2 * Math.tan((FOV * Math.PI) / 360));
        // (A little over the middle of the picture: what one moves lies along its foot.)
        controls.target.set(middle.x, card ? middle.y : measure.y * 0.4, middle.z);
        Object.assign(controls, { minDistance: size * 0.06, maxDistance: size * 9 });
        const lift = Math.atan(size > 3 && measure.y > 0.6 * wide ? 0.1 : 0.34), way = d * (card ? 1.14 : 1.62);
        camera.position.set(middle.x - Math.sin(0.5) * Math.cos(lift) * way, controls.target.y + Math.sin(lift) * way, middle.z + Math.cos(0.5) * Math.cos(lift) * way);
        camera.near = size * 0.01; camera.far = size * 60;
        camera.updateProjectionMatrix();
        controls.update();
        if (card) fitIn(group, 0.93);
        far.value = size * 3;
        crown.value = wide / 2;
        groundMesh.scale.setScalar(size * 40);
        beside();
        figure.visible = figureShade.visible = standing && size > SMALL;
        if (was > NEAR_BY !== size > NEAR_BY || !near !== !broad) lay();
      }
      relit = true;
      again();
    },
    ground(to, beyond) { scan = to; round = beyond ?? null; lay(); again(); },
    sun(height, turned) {
      const h = (height * Math.PI) / 180, a = (turned * Math.PI) / 180, warm = 1 - Math.min(1, Math.max(0, (height - 4) / 34));
      sun.value.set(Math.cos(a) * Math.cos(h), Math.sin(h), -Math.sin(a) * Math.cos(h));
      sunTint.value.set(1, 0.95 - 0.3 * warm ** 1.4, 0.87 - 0.5 * warm ** 1.2).multiplyScalar(1.02 - 0.2 * warm);
      skyTint.value.set(0.85 - 0.08 * warm, 0.95 - 0.08 * warm, 1.1).multiplyScalar(1 - 0.25 * warm);
      haze.value.set(0.66 + 0.3 * warm, 0.74 - 0.02 * warm, 0.82 - 0.24 * warm);
      relit = true;
      again();
    },
    wind(strength) { windy = strength; breeze.value = strength; relit = true; again(); },
    as(kind) { shape = kind; what.value = SHOWN.indexOf(kind); lines.value = kind === "triangles" ? 1 : 0; if (on) on.wires.visible = kind === "triangles"; again(); },
    person(show) {
      standing = show;
      if (show) beside();
      figure.visible = figureShade.visible = show && size > SMALL;
      relit = true;
      again();
    },
    size: () => measure.clone(),
    middle: () => middle.clone(),
    async photo(side, seen) {
      const lens = new THREE.PerspectiveCamera(seen ? FOV : camera.fov, 1, camera.near, camera.far), shot = target(4), kept = [target(0), target(0)];
      for (const t of [shot, ...kept]) t.setSize(side, side);
      if (seen) { lens.position.copy(seen.eye); lens.lookAt(seen.to); } else { lens.position.copy(camera.position); lens.quaternion.copy(camera.quaternion); }
      lens.updateMatrixWorld();
      const { device } = renderer.backend as unknown as { device: GPUDevice };
      posing = true;
      try {
        // (Not by the screen's own beat: a page behind another has none.)
        for (let n = 0, thing = on; n < POSED; ) {
          if (thing !== on) { thing = on; n = 0; }
          drawSun(n);
          if (n) drawSky(n * MOVED, MOVED, n); else drawSky(0, SKIES, 0);
          addTo(lens, shot, kept, n, side, side);
          const pending = (pipelinesOf(renderer)?.pending() ?? 0) > 0;
          n = pending ? 0 : n + 1;
          if (pending) await new Promise((r) => setTimeout(r, 40)); else if (n % 4 === 0) await workDone(device);
        }
        const seenThere = (await answered(device, renderer.readRenderTargetPixelsAsync(kept[0], 0, 0, side, side))) as unknown as Uint16Array, out = new Uint8ClampedArray(side * side * 4);
        for (let i = 0; i < out.length; i++) { const v = i % 4 === 3 ? 1 : THREE.DataUtils.fromHalfFloat(seenThere[i]); out[i] = 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055); }
        return out;
      } finally {
        posing = false;
        renderer.setRenderTarget(null);
        for (const t of [shot, ...kept]) t.dispose();
        relit = true;
        again();
      }
    },
    bare(is) { bareness.value = is ? 1 : 0; if (is) soil.value.set(...CARD); lay(); again(); },
    drawn: (smooth = false) => new Promise((done) => { waiting.push({ smooth, done }); again(); }),
  };
}
