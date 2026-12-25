// What the eye makes of the grove: the air lit by the sun where leaves let it through, the mist over the water, the
// glow round what is very bright, and the last touch of colour.

import * as THREE from "three/webgpu";
import { Fn, If, Loop, clamp, cos, cross, dot, exp, float, floor, int, interleavedGradientNoise, ivec2, length, max, min, mix, normalize, pass, pow, rtt, screenCoordinate, select, sign, sin, smoothstep, sqrt, step, texture, textureLoad, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { type LookGrade, finishTsl } from "webgpu-stage";
import type { lightAtHour } from "./hours.ts";
import type { Shade } from "./shade.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;

/** The film's curve (Narkowicz' fit of ACES) before it: deep shade, a long shoulder. How bright it is exposed. */
const EXPOSURE = 0.96;
/** A light hand: a little more depth in the shade and warmth in the sun. */
const GRADE: LookGrade = { shadow: [-0.008, -0.004, 0.008], light: [0.014, 0.006, -0.012], contrast: 0.04, saturation: 1.02 };
/** How far a beam is followed (m), and in how many steps. */
const FAR = 150, STEPS = 28;
/** What is farther than this is the sky (m): the last hills stand at 1,250. */
const SKY = 1600;
/** How far about a place is looked for what shuts it in (m), and at how many places. */
const REACH = 0.9, TAPS = 12;

export interface FinishOptions {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  shade: Shade;
  /** Toward the sun. */
  sun: THREE.Vector3;
  noise: THREE.Texture;
  time: THREE.Node<"float">;
}

export function createFinish(renderer: THREE.WebGPURenderer, o: FinishOptions) {
  const seen = pass(o.scene, o.camera, { samples: 4 });
  const colour = seen.getTextureNode("output"), depth = seen.getTextureNode("depth");
  const back = uniform(new THREE.Matrix4()), eye = uniform(new THREE.Vector3()), sun = uniform(o.sun);
  const sunTint = uniform(new THREE.Vector3()), shadeTint = uniform(new THREE.Vector3());
  const beams = uniform(0), mist = uniform(0), gain = uniform(1), dusk = uniform(0), glow = uniform(0.22), corners = uniform(1), lens = uniform(1), full = uniform(new THREE.Vector2(1, 1));

  /** Where the thing seen at a place on the screen stands, by its depth there. */
  const thingAt = (at: Vec2): Vec3 => {
    const d = textureLoad(depth, ivec2(clamp(floor(at.mul(full)), vec2(0), full.sub(1))), int(0)).r as unknown as Float;
    const p = back.mul(vec4(at.x.mul(2).sub(1), float(1).sub(at.y.mul(2)), d, 1));
    return p.xyz.div(p.w) as unknown as Vec3;
  };
  const awayAt = (at: Vec2) => length(thingAt(at).sub(eye)) as unknown as Float;

  // The light in the air, at half the size: colour, and how much of what is behind still comes through.
  const airNode = Fn(() => {
    const to = thingAt(uv()).sub(eye).toConst(), long = min(length(to), FAR).toConst(), way = normalize(to).toConst();
    const toward = dot(way, sun).toConst();
    // Light goes mostly on ahead when haze scatters it: looking at the sun, the air is bright.
    const g = 0.74, ahead = float((1 - g * g) / (4 * Math.PI)).div(pow(max(float(1 + g * g).sub(toward.mul(2 * g)), 0.02), 1.5));
    const phase = min(ahead.mul(0.8).add(0.045), 0.62).toConst();
    const out = vec3(0).toVar(), left = float(1).toVar(), before = float(0).toVar();
    const jitter = interleavedGradientNoise(screenCoordinate).toConst();
    If(beams.add(mist).greaterThan(0.004), () => {
      Loop({ start: int(0), end: int(STEPS), type: "int", condition: "<" }, ({ i }) => {
        const u = float(i).add(jitter).div(STEPS), t = pow(u, 1.45).mul(long).toConst(), ds = t.sub(before).toConst(), p = eye.add(way.mul(t)).toConst();
        before.assign(t);
        const haze = exp(max(p.y, 0).div(-26)).mul(0.0042).mul(beams);
        // (Mist lies in banks that drift, thickest on the water.)
        const drift = texture(o.noise, vec2(p.x.div(37).add(o.time.mul(0.004)), p.z.div(23).sub(o.time.mul(0.0026)))).level(float(1)).r.toConst();
        const curl = texture(o.noise, vec2(p.x.div(9.7).add(p.y.mul(0.05)).add(o.time.mul(0.009)), p.z.div(6.3).add(p.y.mul(0.09)))).level(float(0)).g;
        const bank = exp(max(p.y, 0).div(mix(float(0.45), float(1.5), drift)).negate()).mul(smoothstep(0.3, 0.75, drift.mul(0.6).add(curl.mul(0.45))).mul(0.9).add(0.1)).mul(float(1).sub(smoothstep(26, 78, length(vec2(p.x, p.z.add(4))))));
        const fog = bank.mul(0.055).mul(mist).toConst(), thick = haze.add(fog).toConst();
        const lit = o.shade.inAir(p).toConst();
        const here = sunTint.mul(lit).mul(phase.mul(thick).mul(5.2)).add(shadeTint.mul(fog.mul(0.9)));
        const through = exp(thick.mul(ds).negate()).toConst();
        out.addAssign(here.mul(ds).mul(left));
        left.mulAssign(mix(float(1), through, 0.9));
      });
    });
    return vec4(out, left);
  })();
  const air = rtt(airNode, null, null, { type: THREE.HalfFloatType, depthBuffer: false });
  (air as unknown as { setResolutionScale(v: number): void }).setResolutionScale?.(0.5);

  // How shut in a place is, at half the size: how much of what lies about it, within a stride, stands up before it. It
  // is what sets a trunk, a stone or a fern down on its ground.
  const shutNode = Fn(() => {
    const at = uv().toConst(), here = thingAt(at).toConst(), away = length(here.sub(eye)).toConst(), out = float(0).toVar();
    If(away.lessThan(90), () => {
      const dot1 = vec2(2).div(full).toConst();
      const px = thingAt(at.add(vec2(dot1.x, 0))).toConst(), nx = thingAt(at.sub(vec2(dot1.x, 0))).toConst(), py = thingAt(at.add(vec2(0, dot1.y))).toConst(), ny = thingAt(at.sub(vec2(0, dot1.y))).toConst();
      // (The nearer neighbour each way, or an edge would bend the surface it ends.)
      const dx = mix(px.sub(here), here.sub(nx), step(length(nx.sub(here)), length(px.sub(here)))), dy = mix(py.sub(here), here.sub(ny), step(length(ny.sub(here)), length(py.sub(here))));
      const n0 = normalize(cross(dy, dx)), n = n0.mul(sign(dot(n0, eye.sub(here)))).toConst();
      const turn = interleavedGradientNoise(screenCoordinate).mul(Math.PI * 2).toConst(), wide = clamp(lens.mul(REACH).div(away), 0.004, 0.16).toConst();
      for (let i = 0; i < TAPS; i++) {
        const r = Math.sqrt((i + 0.6) / TAPS), a = turn.add(i * 2.39996323), to = thingAt(at.add(vec2(cos(a).div(full.x.div(full.y)), sin(a)).mul(wide.mul(r)))).sub(here), far2 = dot(to, to);
        out.addAssign(max(dot(to, n).div(sqrt(far2.add(1e-4))).sub(0.12), 0).mul(clamp(float(1).sub(far2.div(REACH * REACH * 1.6)), 0, 1)));
      }
      out.assign(clamp(out.mul(2.3 / TAPS), 0, 1).mul(float(1).sub(smoothstep(50, 90, away))));
    });
    return vec4(out, 0, 0, 1);
  })();
  const shut = rtt(shutNode, null, null, { type: THREE.HalfFloatType, depthBuffer: false });
  (shut as unknown as { setResolutionScale(v: number): void }).setResolutionScale?.(0.5);

  const lit = Fn(() => {
    const at = uv(), base = colour.sample(at).rgb, away = awayAt(at).toConst(), dot1 = vec2(2).div(full);
    // (The small picture's dots are shared out by how near in depth they are, or a trunk would have a bright rim.)
    const sum = vec4(0).toVar(), all = float(0).toVar(), dark = float(0).toVar();
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
      const p = clamp(at.add(vec2(x, y).mul(dot1)), 0.001, 0.999), w = exp(min(awayAt(p), FAR).sub(min(away, FAR)).abs().div(max(away.mul(0.05), 0.4)).negate()).add(0.002).mul((x ? 1 : 2) * (y ? 1 : 2));
      sum.addAssign((air as unknown as THREE.TextureNode).sample(p).mul(w));
      dark.addAssign((shut as unknown as THREE.TextureNode).sample(p).r.mul(w));
      all.addAssign(w);
    }
    const a = sum.div(all), air3 = a.rgb.div(dot(a.rgb, vec3(0.3, 0.5, 0.2)).mul(0.55).add(1));
    // (What the sun is on keeps most of its light: only the sky's is shut out.)
    const full1 = dot(base, vec3(0.25, 0.62, 0.13)), closed = dark.div(all).mul(corners).mul(mix(float(0.92), float(0.45), smoothstep(0.12, 0.7, full1)));
    const day = base.mul(float(1).sub(closed)).mul(a.a).add(air3).toConst(), much = dot(day, vec3(0.25, 0.62, 0.13)).toConst();
    // (In the dark an eye sees shapes and little colour, and that bluish. What glows keeps its own.)
    const night = much.mul(vec3(0.8, 0.95, 1.3)), dim = dusk.mul(0.72).mul(float(1).sub(smoothstep(0.16, 0.6, much)));
    // (One stray dot a thousand times too bright, among far leaves or on the water, would be a flash across the picture once
    // the halo has spread it. Only the sky, which has the sun in it, may be brighter than a glint.)
    return vec4(min(mix(day, night, dim).mul(gain), select(away.lessThan(SKY), float(8), float(80))), 1);
  })();
  const whole = rtt(lit, null, null, { type: THREE.HalfFloatType, depthBuffer: false });
  const halo = bloom(whole, glow, 0.55, 1.12) as unknown as THREE.Node<"vec4"> & { strength: unknown; setResolutionScale?(v: number): void; dispose(): void };
  halo.setResolutionScale?.(0.5);

  const pipeline = new THREE.RenderPipeline(renderer, Fn(() => {
    const c = (whole as unknown as THREE.TextureNode).sample(uv()).rgb.add(halo.rgb), from = uv().sub(0.5);
    // A little less light at the corners, and a grain too fine to see, which keeps a dusk sky from showing steps.
    const edge = float(1).sub(smoothstep(0.32, 0.86, length(from.mul(vec2(1.12, 1)))).mul(0.16));
    const x = c.mul(EXPOSURE).mul(edge), film = clamp(x.mul(x.mul(2.51).add(0.03)).div(x.mul(x.mul(2.43).add(0.59)).add(0.14)), 0, 1);
    return vec4(finishTsl(film, GRADE).add(interleavedGradientNoise(screenCoordinate.add(vec2(5, 11))).sub(0.5).div(255)), 1);
  })());
  pipeline.outputColorTransform = false;
  const forward = new THREE.Matrix4();
  return {
    /** `off`: "air" leaves the beams and the mist out, to see what they cost. */
    render(hour: ReturnType<typeof lightAtHour>, off: ReadonlySet<string>) {
      const c = o.camera;
      forward.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
      back.value.copy(forward).invert();
      eye.value.setFromMatrixPosition(c.matrixWorld);
      renderer.getDrawingBufferSize(full.value);
      corners.value = off.has("corners") ? 0 : 1;
      lens.value = c.projectionMatrix.elements[5] * 0.5;
      sunTint.value.set(...hour.sun);
      shadeTint.value.set(...hour.shade);
      beams.value = off.has("air") ? 0 : hour.beams; mist.value = off.has("air") ? 0 : hour.mist; gain.value = hour.gain; dusk.value = hour.dusk;
      pipeline.render();
    },
    dispose() { pipeline.dispose(); halo.dispose(); air.dispose(); shut.dispose(); whole.dispose(); seen.dispose(); },
  };
}
