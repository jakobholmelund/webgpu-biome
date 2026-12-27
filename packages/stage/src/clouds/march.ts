import { BANK_EXTENT, CLOUD_BASE, CLOUD_TOP } from "./banks.ts";
// Cloud Sanctuary's fair-weather cumulus, reduced to a single shared density
// function. The view and the sun rays traverse exactly the same wind-sheared
// cells. Inputs are local east/up/south metres. Only the shell uses curvature.
export const MARCH = /* wgsl */ `
struct Frame {
  time: f32, dt: f32, phase: f32, stride: f32,
  sun: vec3f, cover: f32,
  origin: vec3f, extent: f32,
  wind: vec2f, seed: vec2f,
  clearing: f32, sculpt: f32,
};
@group(0) @binding(0) var<uniform> f: Frame;
@group(0) @binding(1) var weather: texture_2d<f32>;
@group(0) @binding(2) var shape: texture_3d<f32>;
@group(0) @binding(3) var detail: texture_3d<f32>;
@group(0) @binding(4) var plume: texture_3d<f32>;
@group(0) @binding(5) var repeatLinear: sampler;
@group(0) @binding(6) var atlas: texture_storage_2d<rgba8unorm,write>;
@group(0) @binding(7) var banks: texture_3d<f32>;
@group(0) @binding(8) var<storage,read> ground: array<f32>;

const base = ${CLOUD_BASE}.0;
const top = ${CLOUD_TOP}.0;
const radius = 6371000.0;
// From shell to shell: a ray crosses the layer in at most 78 of them.
const grow = 1.0125;

// Positive root of the intersection with the lower/upper cloud boundary.
fn interval(ro: vec3f, rd: vec3f) -> vec2f {
  let b = (radius+ro.y)*rd.y + dot(ro.xz,rd.xz);
  let c = 2.0*radius*(vec2f(base,top)-ro.y)-dot(ro.xz,ro.xz);
  return min(vec2f(55000.0),sqrt(vec2f(b*b)+max(c,vec2f(0.0)))-b);
}

fn density(p: vec3f, fine: bool) -> f32 {
  let h = (p.y+dot(p.xz,p.xz)/(2.0*radius)-base)/(top-base);
  if (h<=0.0 || h>=1.0) { return 0.0; }
  let drift = p.xz + f.seed - f.wind*(1.0+h*0.22);
  let uv = drift * 0.000038;
  let a = textureSampleLevel(weather,repeatLinear,uv,0.0);
  let b = textureSampleLevel(weather,repeatLinear,uv*1.44+(a.ba-0.5)*0.11,0.0);
  let low = 0.58-clamp(0.30+f.cover*0.68,0.0,1.0)*0.52;
  let cover = smoothstep(low,low+0.26,a.r*0.74+b.g*0.32-0.06);
  let local = drift-f.seed;
  let r = length(local);
  var bank = 0.0;
  if (f.sculpt>0.0 && r<${BANK_EXTENT/2}.0) {
    let warp = (a.ba-0.5)*650.0;
    bank = textureSampleLevel(banks,repeatLinear,vec3f((local+warp)/${BANK_EXTENT}.0+0.5,clamp(h,0.02,0.98)),0.0).r;
    bank *= smoothstep(0.008,0.08,h)*(1.0-smoothstep(0.93,0.99,h));
  }
  // A clear report dissolves the arrangement, overcast fills its gaps.
  let visible = smoothstep(0.0,0.18,f.cover);
  let overcast = smoothstep(0.34,0.82,f.cover);
  bank *= visible;
  let clearing = select(1.0,smoothstep(f.clearing*0.76,f.clearing+1.0,r),f.clearing>0.0);
  let wild = cover*mix(clearing,1.0,overcast)*visible;
  if (max(wild,bank)<0.04) { return 0.0; }
  let ceiling = 0.42+0.52*b.r;
  let envelope = smoothstep(0.016,0.13,h)*(1.0-smoothstep(ceiling-0.38,ceiling,h));
  if (max(envelope,bank)<0.05) { return 0.0; }
  let thermal = textureSampleLevel(plume,repeatLinear,vec3f(drift.x*0.00024,h,drift.y*0.00024),0.0);
  let pos = vec3f(drift.x,p.y-f.time*3.4,drift.y);
  let flow = (thermal.bgr-vec3f(0.5,0.45,0.46))*vec3f(0.035,-0.05,0.032);
  let s = textureSampleLevel(shape,repeatLinear,pos*vec3f(0.000208,0.000194,0.000208)+flow,0.0);
  let cell = dot(s.gba,vec3f(0.625,0.25,0.125));
  let lobes = (s.r+(1.0-cell)*0.54)/(1.0+(1.0-cell)*0.54);
  let threshold = 1.0-wild*0.87;
  var rho = ((lobes+(thermal.r-0.46)*0.16)*envelope-threshold)/max(0.04,1.0-threshold);
  let billow = bank*0.76 + (lobes-0.52)*1.56 + (thermal.r-0.45)*0.32 - 0.27;
  rho = max(rho,billow*smoothstep(0.09,0.29,bank));
  if (rho>0.0 && fine) {
    let d = textureSampleLevel(detail,repeatLinear,pos*0.00064+flow,0.0);
    rho -= (1.0-dot(d.rgb,vec3f(0.65,0.25,0.10)))*0.35;
  }
  return max(0.0,rho-0.025);
}

// Optical depth along the light, with shorter steps near the lit edge.
fn lightAt(p: vec3f) -> f32 {
  let sun = f.sun;
  let tau = density(p+sun*95.0,false)*0.86 + density(p+sun*260.0,false)*1.38
          + density(p+sun*550.0,false)*2.2 + density(p+sun*1120.0,false)*3.2;
  return exp(-tau*0.99);
}

// A directional cache remains valid through camera cuts, mirrored water
// passes and free flight. Update a different interleaved group each frame.
@compute @workgroup_size(8,8)
fn sky(@builtin(global_invocation_id) id: vec3u) {
  let w = textureDimensions(atlas).x;
  let dims = vec2u(w,w/4u);
  let step = u32(f.stride);
  let phase = u32(f.phase);
  let pixel = id.xy*step + vec2u(phase%step,phase/step);
  if (any(pixel>=dims)) { return; }
  let uv = (vec2f(pixel)+0.5)/vec2f(dims);
  let az = (uv.x-0.5)*6.283185307;
  let el = uv.y*1.570796327;
  let rd = vec3f(cos(az)*cos(el),sin(el),sin(az)*cos(el));
  let ro = vec3f(0.0,f.origin.y,0.0);
  let ray = interval(ro,rd);
  // Samples lie on shells that every ray shares, each a little farther than the
  // last. Counted from the ray's own entry they shift by a noise cell from one
  // row to the next, and the clouds' edges come out combed.
  var t = base*pow(grow,ceil(log(ray.x/base)/log(grow)));
  var trans = 1.0;
  var lit = 0.0;
  var height = 0.0;
  var depth = 0.0;
  for (var i=0; i<80; i++) {
    if (t>ray.y || trans<0.012) { break; }
    let ds = t*(grow-1.0);
    let p = ro + rd*t;
    let rho = density(p,true);
    if (rho>0.001) {
      let alpha = 1.0-exp(-rho*ds*0.009);
      let h = clamp((p.y-base)/(top-base),0.0,1.0);
      let weight = trans*alpha;
      lit += lightAt(p)*weight;
      height += h*weight;
      depth += weight/t;
      trans *= 1.0-alpha;
    }
    t += ds;
  }
  let inv = 1.0/max(0.001,1.0-trans);
  // Artist-facing fields: coverage, sunlight, height, inverse distance.
  textureStore(atlas,pixel,vec4f(1.0-trans,lit*inv,height*inv,depth*inv*1500.0));
}

@compute @workgroup_size(8,8)
fn shadow(@builtin(global_invocation_id) id: vec3u) {
  let dims = textureDimensions(atlas);
  let side = dims.y-dims.x/4u;
  if (any(id.xy>=vec2u(side))) { return; }
  let xz = ((vec2f(id.xy)+0.5)/f32(side)-0.5)*f.extent;
  let ro = vec3f(xz.x,ground[id.y*side+id.x],xz.y);
  let dir = normalize(vec3f(f.sun.x,max(f.sun.y,0.035),f.sun.z));
  let ray = interval(ro,dir);
  let ds = (ray.y-ray.x)/72.0;
  var tau = 0.0;
  for (var i=0; i<72; i++) {
    let p = ro + dir*(ray.x+ds*(f32(i)+0.5));
    tau += density(p,true)*ds*0.004;
    if (tau>6.0) { break; }
  }
  let light = exp(-tau);
  textureStore(atlas,id.xy+vec2u(0u,dims.x/4u),vec4f(light));
}
`;
