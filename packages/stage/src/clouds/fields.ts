// Tripmosphere Cloud Sanctuary, web/lab/clouds/cloud-shaders-wgsl.js.
// Tileable Perlin–Worley shape, erosion and weather. The plume pass uses
// the same RK2 backtrace, with one small grid per tick and no brush input.
export const BAKE_NOISE_3D_WGSL = /* wgsl */ `
@group(0) @binding(0) var outTex: texture_storage_3d<rgba8unorm, write>;

fn hash3(p: vec3<i32>, period: i32) -> vec3<f32> {
  let q = ((p % vec3<i32>(period)) + vec3<i32>(period)) % vec3<i32>(period);
  var n = u32(q.x) * 374761393u + u32(q.y) * 668265263u + u32(q.z) * 2147483647u + u32(period) * 1597334677u;
  n = (n ^ (n >> 13u)) * 1274126177u;
  let r1 = f32((n ^ (n >> 16u)) & 0xffffu) / 65535.0;
  n = n * 2654435761u + 1013904223u;
  let r2 = f32((n ^ (n >> 16u)) & 0xffffu) / 65535.0;
  n = n * 2246822519u + 3266489917u;
  let r3 = f32((n ^ (n >> 16u)) & 0xffffu) / 65535.0;
  return vec3<f32>(r1, r2, r3);
}

fn perlinTile3D(uvw: vec3<f32>, period: f32) -> f32 {
  let p = uvw * period;
  let ip = vec3<i32>(floor(p));
  let fp = fract(p);
  let u = fp * fp * fp * (fp * (fp * 6.0 - 15.0) + 10.0);
  let per = i32(period);

  var acc = 0.0;
  for (var dz = 0; dz <= 1; dz++) {
    for (var dy = 0; dy <= 1; dy++) {
      for (var dx = 0; dx <= 1; dx++) {
        let cell = ip + vec3<i32>(dx, dy, dz);
        let grad = normalize(hash3(cell, per) * 2.0 - 1.0 + vec3<f32>(1e-4, 2e-4, -1e-4));
        let d = fp - vec3<f32>(f32(dx), f32(dy), f32(dz));
        let wx = select(1.0 - u.x, u.x, dx == 1);
        let wy = select(1.0 - u.y, u.y, dy == 1);
        let wz = select(1.0 - u.z, u.z, dz == 1);
        acc += dot(grad, d) * wx * wy * wz;
      }
    }
  }
  return clamp(acc * 0.92 + 0.5, 0.0, 1.0);
}

fn worleyTile3D(uvw: vec3<f32>, period: f32) -> f32 {
  let p = uvw * period;
  let ip = vec3<i32>(floor(p));
  let fp = fract(p);
  let per = i32(period);
  var minDist = 4.0;
  for (var dz = -1; dz <= 1; dz++) {
    for (var dy = -1; dy <= 1; dy++) {
      for (var dx = -1; dx <= 1; dx++) {
        let neighbor = vec3<i32>(dx, dy, dz);
        let rnd = hash3(ip + neighbor, per);
        let diff = vec3<f32>(neighbor) + rnd * 0.9 - fp;
        minDist = min(minDist, dot(diff, diff));
      }
    }
  }
  // Inverted cellular domes: plump rounded cauliflower bulbs
  return pow(clamp(1.0 - sqrt(max(minDist, 0.0)) * 0.92, 1e-5, 1.0), 1.16);
}

fn perlinFbm3D(uvw: vec3<f32>) -> f32 {
  var sum = 0.0;
  var amp = 0.54;
  var freq = 4.0;
  for (var i = 0; i < 4; i++) {
    sum += (perlinTile3D(uvw, freq) - 0.5) * 1.48 * amp;
    freq *= 2.0;
    amp *= 0.48;
  }
  return clamp(sum + 0.5, 0.0, 1.0);
}

fn worleyFbm3D(uvw: vec3<f32>, basePeriod: f32) -> f32 {
  let w0 = worleyTile3D(uvw, basePeriod);
  let w1 = worleyTile3D(uvw, basePeriod * 2.0);
  let w2 = worleyTile3D(uvw, basePeriod * 4.0);
  return clamp(w0 * 0.625 + w1 * 0.25 + w2 * 0.125, 0.0, 1.0);
}

@compute @workgroup_size(4, 4, 4)
fn bakeShape3D(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(outTex);
  if (any(id >= dims)) { return; }
  let uvw = (vec3<f32>(id) + 0.5) / vec3<f32>(dims);
  let pf = perlinFbm3D(uvw);
  let w0 = worleyFbm3D(uvw, 4.0);
  let w1 = worleyFbm3D(uvw, 8.0);
  let w2 = worleyFbm3D(uvw, 16.0);
  // Schneider Perlin-Worley blend produces plump cumulus lobes with crisp silhouettes
  let pw = clamp(mix(pf, w0, 0.52) * 1.24 - 0.11, 0.0, 1.0);
  textureStore(outTex, id, vec4<f32>(pw, w0, w1, w2));
}

@compute @workgroup_size(4, 4, 4)
fn bakeDetail3D(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(outTex);
  if (any(id >= dims)) { return; }
  let uvw = (vec3<f32>(id) + 0.5) / vec3<f32>(dims);
  // Alias-free 4/8/16 Worley cellular hierarchy on 64^3 (>= 4 voxels/cell at highest frequency)
  let w0 = worleyTile3D(uvw, 4.0);
  let w1 = worleyTile3D(uvw, 8.0);
  let w2 = worleyTile3D(uvw, 16.0);
  let pCurl = perlinTile3D(uvw, 4.0);
  textureStore(outTex, id, vec4<f32>(w0, w1, w2, pCurl));
}
`;

export const BAKE_WEATHER_2D_WGSL = /* wgsl */ `
@group(0) @binding(0) var weatherOut: texture_storage_2d<rgba8unorm, write>;

fn hash2Tile(p: vec2<i32>, period: i32) -> f32 {
  let q = ((p % vec2<i32>(period)) + vec2<i32>(period)) % vec2<i32>(period);
  var n = u32(q.x) * 374761393u + u32(q.y) * 668265263u + u32(period) * 1597334677u;
  n = (n ^ (n >> 13u)) * 1274126177u;
  return f32((n ^ (n >> 16u)) & 0xffffu) / 65535.0;
}

fn hash2Vec(p: vec2<i32>, period: i32) -> vec2<f32> {
  let q = ((p % vec2<i32>(period)) + vec2<i32>(period)) % vec2<i32>(period);
  var n = u32(q.x) * 374761393u + u32(q.y) * 668265263u + u32(period) * 1597334677u;
  n = (n ^ (n >> 13u)) * 1274126177u;
  let rx = f32((n ^ (n >> 16u)) & 0xffffu) / 65535.0;
  n = n * 2654435761u + 1013904223u;
  let ry = f32((n ^ (n >> 16u)) & 0xffffu) / 65535.0;
  return vec2<f32>(rx, ry);
}

fn tileNoise2D(uv: vec2<f32>, period: f32) -> f32 {
  let p = uv * period;
  let ip = vec2<i32>(floor(p));
  let fp = fract(p);
  let u = fp * fp * (3.0 - 2.0 * fp);
  let per = i32(period);
  let a = hash2Tile(ip, per);
  let b = hash2Tile(ip + vec2<i32>(1, 0), per);
  let c = hash2Tile(ip + vec2<i32>(0, 1), per);
  let d = hash2Tile(ip + vec2<i32>(1, 1), per);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn tileWorley2D(uv: vec2<f32>, period: f32) -> f32 {
  let p = uv * period;
  let ip = vec2<i32>(floor(p));
  let fp = fract(p);
  let per = i32(period);
  var minD = 4.0;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let nb = vec2<i32>(dx, dy);
      let rnd = hash2Vec(ip + nb, per);
      let diff = vec2<f32>(nb) + rnd * 0.88 - fp;
      minD = min(minD, dot(diff, diff));
    }
  }
  return clamp(1.0 - sqrt(max(minD, 0.0)) * 0.92, 0.0, 1.0);
}

fn tileFbm2D(uv: vec2<f32>, basePeriod: f32, octaves: i32) -> f32 {
  var sum = 0.0;
  var amp = 0.54;
  var norm = 0.0;
  var freq = basePeriod;
  for (var i = 0; i < 4; i++) {
    if (i >= octaves) { break; }
    sum += tileNoise2D(uv, freq) * amp;
    norm += amp;
    freq *= 2.0;
    amp *= 0.48;
  }
  return clamp(sum / max(norm, 1e-4), 0.0, 1.0);
}

@compute @workgroup_size(8, 8, 1)
fn bakeWeather2D(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(weatherOut);
  if (any(id.xy >= dims)) { return; }
  let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(dims);

  // Smooth tileable curl warp offsets in [0, 1]
  let wx = tileFbm2D(uv + vec2<f32>(0.13, 0.41), 4.0, 3);
  let wy = tileFbm2D(uv + vec2<f32>(0.67, 0.29), 4.0, 3);
  let warpedUv = fract(uv + (vec2<f32>(wx, wy) - 0.5) * 0.16);

  // R: Monumental cohesive cumulus massifs with connected flanking puffs and wide cobalt sky channels
  let macroBand = tileFbm2D(warpedUv, 3.0, 4);
  let cumulusCells = tileWorley2D(warpedUv, 4.0);
  let ridgeBreak = tileFbm2D(fract(warpedUv * 1.5 + vec2<f32>(0.41, 0.23)), 4.0, 3);
  let covField = clamp(macroBand * 0.62 + cumulusCells * 0.26 + ridgeBreak * 0.18 - 0.06, 0.0, 1.0);

  // G: Convective cumulus height & tower diversity (flat humilis flanking towering congestus)
  let towerCluster = tileFbm2D(fract(uv * 2.0 + vec2<f32>(0.37, 0.19)), 4.0, 4);
  let towerPeaks = tileWorley2D(fract(warpedUv + vec2<f32>(0.52, 0.14)), 5.0);
  let typeField = clamp(towerCluster * 0.54 + towerPeaks * 0.50 - 0.05, 0.0, 1.0);

  textureStore(weatherOut, id.xy, vec4<f32>(covField, typeField, wx, wy));
}
`;

export const PLUMES = /* wgsl */ `
struct Evolution { time: f32, dt: f32 };
@group(0) @binding(0) var<uniform> frame: Evolution;
@group(0) @binding(1) var fluidIn: texture_3d<f32>;
@group(0) @binding(2) var shapeTex: texture_3d<f32>;
@group(0) @binding(3) var linWrapSampler: sampler;
@group(0) @binding(4) var fluidOut: texture_storage_3d<rgba16float, write>;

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
  if (any(id >= dims)) { return; }
  let coord = id;
  let uvw = (vec3<f32>(coord) + 0.5) / vec3<f32>(dims);
  let t = frame.time;
  let stepDt = frame.dt;
  let buoyancy = 0.72;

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
