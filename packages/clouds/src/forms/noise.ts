// The noises all clouds here are made of. From Tripmosphere, an earlier project by the same author.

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
  let pw = clamp(mix(pf, w0, 0.52) * 1.24 - 0.11, 0.0, 1.0);
  textureStore(outTex, id, vec4<f32>(pw, w0, w1, w2));
}

@compute @workgroup_size(4, 4, 4)
fn bakeDetail3D(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(outTex);
  if (any(id >= dims)) { return; }
  let uvw = (vec3<f32>(id) + 0.5) / vec3<f32>(dims);
  let w0 = worleyTile3D(uvw, 4.0);
  let w1 = worleyTile3D(uvw, 8.0);
  let w2 = worleyTile3D(uvw, 16.0);
  let pCurl = perlinTile3D(uvw, 4.0);
  textureStore(outTex, id, vec4<f32>(w0, w1, w2, pCurl));
}
`;

/** Random numbers for a map that repeats. */
export const HASH_2D_WGSL = /* wgsl */ `fn hash2Tile(p: vec2<i32>, period: i32) -> f32 {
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
`;
