// Warm air that rises through the towers and folds them: a box of it that repeats, moved on a little at a time.
// From Tripmosphere, an earlier project by the same author.

/** What a mode tells the plumes: its bindings, which part of the box a pass moves on, and the numbers of it. */
interface PlumeWiring { bindings: string; slice: string; time: string; dt: string; buoyancy: string }

const plumesWgsl = (how: PlumeWiring) => /* wgsl */ `
${how.bindings}

const TAU: f32 = 6.28318530718;
const PI: f32 = 3.14159265359;

// Smooth periodic 3D vector potential on [0,1]^3 -> exact divergence-free convective curl velocity
fn potentialPsi(p: vec3<f32>, t: f32) -> vec3<f32> {
  let a = p * TAU;
  let b = p * (TAU * 2.0);
  // Zero vertical normal flux near y=0/1 prevents compressible cap pile-up shocks
  let capEnv = sin(clamp(p.y, 0.0, 1.0) * PI);
  let px = (sin(a.y + t * 0.38) * cos(a.z - t * 0.29) * 0.62
          + sin(b.z + a.x + t * 0.56) * 0.28) * (0.35 + 0.65 * capEnv);
  let py = sin(a.z - t * 0.34) * cos(a.x + t * 0.27) * 0.58
         + cos(b.x - a.y + t * 0.52) * 0.26;
  let pz = (sin(a.x + t * 0.33) * cos(a.y + t * 0.40) * 0.62
          + sin(b.y + a.z - t * 0.49) * 0.28) * (0.35 + 0.65 * capEnv);
  return vec3<f32>(px, py, pz);
}

fn divergenceFreeCurl(uvw: vec3<f32>, t: f32) -> vec3<f32> {
  let eps = 0.012;
  let px1 = potentialPsi(uvw + vec3<f32>(eps, 0.0, 0.0), t);
  let px0 = potentialPsi(uvw - vec3<f32>(eps, 0.0, 0.0), t);
  let py1 = potentialPsi(uvw + vec3<f32>(0.0, eps, 0.0), t);
  let py0 = potentialPsi(uvw - vec3<f32>(0.0, eps, 0.0), t);
  let pz1 = potentialPsi(uvw + vec3<f32>(0.0, 0.0, eps), t);
  let pz0 = potentialPsi(uvw - vec3<f32>(0.0, 0.0, eps), t);
  let inv2e = 1.0 / (2.0 * eps);
  let dFz_dy = (py1.z - py0.z) * inv2e;
  let dFy_dz = (pz1.y - pz0.y) * inv2e;
  let dFx_dz = (pz1.x - pz0.x) * inv2e;
  let dFz_dx = (px1.z - px0.z) * inv2e;
  let dFy_dx = (px1.y - px0.y) * inv2e;
  let dFx_dy = (py1.x - py0.x) * inv2e;
  return vec3<f32>(dFz_dy - dFy_dz, dFx_dz - dFz_dx, dFy_dx - dFx_dy);
}

fn evalFluidVelocity(uvw: vec3<f32>, temp: f32, t: f32, buoyancy: f32) -> vec3<f32> {
  let curlVel = divergenceFreeCurl(uvw, t * 0.36) * 0.040 * (0.35 + buoyancy * 0.65);
  let wallFade = sin(clamp(uvw.y, 0.0, 1.0) * PI);
  let upVel = (0.026 + temp * 0.088) * buoyancy * wallFade;
  return vec3<f32>(curlVel.x, upVel + curlVel.y * 0.55, curlVel.z);
}

@compute @workgroup_size(4, 4, 4)
fn initFluid3D(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(fluidOut);
  if (any(id >= dims)) { return; }
  let uvw = (vec3<f32>(id) + 0.5) / vec3<f32>(dims);

  let s0 = textureSampleLevel(shapeTex, linWrapSampler, uvw * vec3<f32>(1.0, 1.25, 1.0), 0.0);
  let s1 = textureSampleLevel(shapeTex, linWrapSampler, uvw * 2.0 + vec3<f32>(0.21, 0.43, 0.17), 0.0);

  // Smooth bounded initial cumulus convective columns + warm base updrafts
  let verticalEnv = smoothstep(0.02, 0.22, uvw.y) * (1.0 - smoothstep(0.76, 0.98, uvw.y));
  let plume = clamp((s0.r * 0.58 + s1.g * 0.42) * (0.38 + 0.68 * verticalEnv), 0.08, 0.90);
  let temp = clamp((1.0 - uvw.y * 0.72) * (s0.g * 0.65 + s1.b * 0.35), 0.05, 0.92);
  let curlVal = clamp(0.5 + (s1.b - s0.b) * 0.45, 0.12, 0.88);
  textureStore(fluidOut, id, vec4<f32>(plume, temp, curlVal, verticalEnv));
}

@compute @workgroup_size(4, 4, 4)
fn advectPlumes3D(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(fluidOut);
${how.slice}
  let uvw = (vec3<f32>(coord) + 0.5) / vec3<f32>(dims);
  let t = ${how.time};
  let stepDt = ${how.dt};
  let buoyancy = ${how.buoyancy};

  let cur = textureSampleLevel(fluidIn, linWrapSampler, uvw, 0.0);

  // True 2nd-order RK2 midpoint semi-Lagrangian backtrace (zero shock, zero wasted fetch)
  let vel0 = evalFluidVelocity(uvw, cur.g, t, buoyancy);
  let midUvw = vec3<f32>(
    fract(uvw.x - vel0.x * stepDt * 0.5),
    clamp(uvw.y - vel0.y * stepDt * 0.5, 0.015, 0.985),
    fract(uvw.z - vel0.z * stepDt * 0.5)
  );
  let midCur = textureSampleLevel(fluidIn, linWrapSampler, midUvw, 0.0);
  let velMid = evalFluidVelocity(midUvw, midCur.g, t, buoyancy);
  let backUvw = vec3<f32>(
    fract(uvw.x - velMid.x * stepDt),
    clamp(uvw.y - velMid.y * stepDt, 0.015, 0.985),
    fract(uvw.z - velMid.z * stepDt)
  );
  let adv = textureSampleLevel(fluidIn, linWrapSampler, backUvw, 0.0);

  // Mean-reverting thermal entrainment + condensation/evaporation equilibrium (never saturates on long soak runs)
  let seedNoise = textureSampleLevel(
    shapeTex,
    linWrapSampler,
    vec3<f32>(uvw.x + t * 0.008, uvw.y - t * 0.018, uvw.z - t * 0.006),
    0.0
  );
  let verticalEnv = smoothstep(0.02, 0.22, uvw.y) * (1.0 - smoothstep(0.76, 0.98, uvw.y));
  let targetMoisture = clamp((seedNoise.r * 0.58 + seedNoise.g * 0.42) * (0.38 + 0.68 * verticalEnv), 0.08, 0.90);
  let targetTemp = clamp((1.0 - uvw.y * 0.72) * (seedNoise.g * 0.65 + seedNoise.b * 0.35), 0.05, 0.92);

  let baseZone = 1.0 - smoothstep(0.04, 0.28, uvw.y);
  let topEvap = smoothstep(0.76, 0.98, uvw.y);
  let relaxM = clamp((0.20 + baseZone * 0.85) * stepDt * (0.45 + 0.55 * buoyancy), 0.0, 0.36);
  let relaxT = clamp((0.24 + baseZone * 0.95) * stepDt * (0.45 + 0.55 * buoyancy), 0.0, 0.40);
  let condense = clamp((adv.g - 0.45) * 0.14 * stepDt * buoyancy * (1.0 - topEvap), 0.0, 0.08);

  let nextMoisture = clamp(mix(adv.r, targetMoisture, relaxM) * (1.0 - topEvap * 0.45 * stepDt) + condense, 0.05, 0.92);
  let nextTemp = clamp(mix(adv.g, targetTemp, relaxT), 0.04, 0.94);
  let curlSignal = clamp(0.5 + (velMid.x - velMid.z) * 5.0, 0.08, 0.92);
  let nextVort = mix(adv.b, curlSignal, clamp(stepDt * 3.5, 0.0, 0.45));
  let nextAge = clamp(mix(adv.a, verticalEnv, 0.25), 0.0, 1.0);

  textureStore(fluidOut, coord, vec4<f32>(nextMoisture, nextTemp, nextVort, nextAge));
}
`;

/** Of the full sky: 64 a side, a quarter of it each frame. */
export const FLUID_PLUME_3D_WGSL = /* @__PURE__ */ plumesWgsl({
  bindings: /* wgsl */ `struct Uniforms { u: array<vec4<f32>, 16>, };
struct ExtraUniforms { e: array<vec4<f32>, 20>, };
@group(0) @binding(0) var<uniform> uni: Uniforms;
@group(0) @binding(1) var<uniform> extra: ExtraUniforms;
@group(0) @binding(2) var fluidIn: texture_3d<f32>;
@group(0) @binding(3) var shapeTex: texture_3d<f32>;
@group(0) @binding(4) var linWrapSampler: sampler;
@group(0) @binding(5) var fluidOut: texture_storage_3d<rgba16float, write>;`,
  slice: /* wgsl */ `  let zIdx = u32(extra.e[5].x) + id.z;
  if (id.x >= dims.x || id.y >= dims.y || id.z >= u32(extra.e[5].y) || zIdx >= dims.z) { return; }
  let coord = vec3<u32>(id.x, id.y, zIdx);`,
  time: "uni.u[0].z", dt: "extra.e[5].z", buoyancy: "extra.e[5].w",
});

/** Of the cloud layer: 32 a side, all of it some 13 times a second. */
export const LAYER_PLUMES_WGSL = /* @__PURE__ */ plumesWgsl({
  bindings: /* wgsl */ `struct Evolution { time: f32, dt: f32 };
@group(0) @binding(0) var<uniform> frame: Evolution;
@group(0) @binding(1) var fluidIn: texture_3d<f32>;
@group(0) @binding(2) var shapeTex: texture_3d<f32>;
@group(0) @binding(3) var linWrapSampler: sampler;
@group(0) @binding(4) var fluidOut: texture_storage_3d<rgba16float, write>;`,
  slice: /* wgsl */ `  if (any(id >= dims)) { return; }
  let coord = id;`,
  time: "frame.time", dt: "frame.dt", buoyancy: "0.72",
});
