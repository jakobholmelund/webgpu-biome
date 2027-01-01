import { BANK_EXTENT, CLOUD_BASE, CLOUD_TOP } from "./banks.ts";
import { DOMES_LAYER_WGSL } from "../forms/domes.ts";
import { TOWERS_LAYER_WGSL } from "../forms/towers.ts";

// A cloud's body is one function, `density`, and how much of the sun comes in to
// a point of it another, `lightAt`. The view and the sun rays traverse exactly
// the same cells. Inputs are local east/up/south metres. Only the shell uses curvature.
const layerMarchWgsl = (body: string, thick: { view: string; shade: string }) => /* wgsl */ `
struct Frame {
  time: f32, dt: f32, phase: f32, stride: f32,
  sun: vec3f, cover: f32,
  origin: vec3f, extent: f32,
  wind: vec2f, seed: vec2f,
  clearing: f32, sculpt: f32,
};
@group(0) @binding(0) var<uniform> f: Frame;
@group(0) @binding(1) var weatherTex: texture_2d<f32>;
@group(0) @binding(2) var shapeTex: texture_3d<f32>;
@group(0) @binding(3) var detailTex: texture_3d<f32>;
@group(0) @binding(4) var plume: texture_3d<f32>;
@group(0) @binding(5) var linWrapSampler: sampler;
@group(0) @binding(6) var atlas: texture_storage_2d<rgba8unorm,write>;
@group(0) @binding(7) var banks: texture_3d<f32>;
@group(0) @binding(8) var<storage,read> ground: array<f32>;

const base = ${CLOUD_BASE}.0;
const top = ${CLOUD_TOP}.0;
const radius = 6371000.0;
const BANKS = ${BANK_EXTENT}.0;
// From shell to shell: a ray crosses the layer in at most 78 of them.
const grow = 1.0125;

// Positive root of the intersection with the lower/upper cloud boundary.
fn interval(ro: vec3f, rd: vec3f) -> vec2f {
  let b = (radius+ro.y)*rd.y + dot(ro.xz,rd.xz);
  let c = 2.0*radius*(vec2f(base,top)-ro.y)-dot(ro.xz,ro.xz);
  return min(vec2f(55000.0),sqrt(vec2f(b*b)+max(c,vec2f(0.0)))-b);
}

${body}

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
      let alpha = 1.0-exp(-rho*ds*${thick.view});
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
    tau += density(p,true)*ds*${thick.shade};
    if (tau>6.0) { break; }
  }
  let light = exp(-tau);
  textureStore(atlas,id.xy+vec2u(0u,dims.x/4u),vec4f(light));
}
`;

/** The layer's shader for each kind of cloud. The domes are denser: a crisp skin, and nothing to be seen behind it. */
export const LAYER_MARCH_WGSL = {
  towers: /* @__PURE__ */ layerMarchWgsl(TOWERS_LAYER_WGSL, { view: "0.009", shade: "0.004" }),
  domes: /* @__PURE__ */ layerMarchWgsl(DOMES_LAYER_WGSL, { view: "0.02", shade: "0.006" }),
};
