import * as THREE from "three/webgpu";
import { Fn, abs, clamp, dot, float, ivec2, length, max, min, mix, screenCoordinate, smoothstep, texture, textureLoad, uniform, vec2, vec3, vec4 } from "three/tsl";

type Vec4 = THREE.Node<"vec4">;

/** A moving object whose current and previous silhouettes must never accumulate. */
export interface StillwaterFocus { x: number; y: number; z: number; radius: number }

/**
 * Full-window temporal resolve for a perspective WebGPU view. Use one per
 * camera after grass.update. Holds linear colour and eye depth together so
 * reprojecting a sample takes one filtered read. No CPU pixel readback.
 */
export function createStillwater() {
  const depth = new THREE.DepthTexture(1, 1, THREE.FloatType);
  const current = new THREE.RenderTarget(1, 1, {
    samples: 4,
    depthTexture: depth,
    type: THREE.HalfFloatType,
    storeMultisampledColorBuffer: false,
    storeMultisampledDepthBuffer: true,
  });
  const history = [0, 1].map(() => new THREE.RenderTarget(1, 1, { depthBuffer: false, type: THREE.HalfFloatType }));
  const size = new THREE.Vector2();
  const invSize = uniform(new THREE.Vector2());
  const project = uniform(new THREE.Matrix4());
  const planes = uniform(new THREE.Vector2());
  const uReversedDepth = uniform(0);
  const useHistory = uniform(0);
  const focus = uniform(new THREE.Vector3());
  const oldFocus = uniform(new THREE.Vector3());
  const previous = new THREE.Matrix4(), vp = new THREE.Matrix4(), inverse = new THREE.Matrix4();
  const eye = new THREE.Vector3(), forward = new THREE.Vector3(), tmp = new THREE.Vector3();
  const old = texture(history[0].texture);
  const output = texture(history[1].texture);
  let read = 0, valid = false;

  const resolve = new THREE.MeshBasicNodeMaterial({ depthTest: false, depthWrite: false });
  resolve.fragmentNode = Fn(() => {
    const pixel = screenCoordinate.xy;
    const uv = pixel.mul(invSize);
    const rawZ = textureLoad(depth, ivec2(pixel)).x;
    const z = mix(rawZ, float(1).sub(rawZ), uReversedDepth);
    // Invert the perspective projection with WebGPU's 0..1 depth.
    const metres = planes.y.div(rawZ.add(planes.x)).toVar();
    const clip = project.mul(vec4(uv.mul(vec2(2, -2)).add(vec2(-1, 1)), rawZ, 1)).toVar();
    const prevUV = clip.xy.div(max(clip.w, float(1e-6))).mul(vec2(0.5, -0.5)).add(0.5).toVar();
    const safe = clamp(prevUV, vec2(0), vec2(1));
    const inside = prevUV.equal(safe).all().and(clip.w.greaterThan(0)).and(z.lessThan(1));
    const sample = (x: number, y: number) => texture(current.texture, uv.add(invSize.mul(vec2(x, y)))).level(float(0)).rgb;
    // Four bilinear taps integrate a 3x3 neighbourhood. Keep the exact
    // centre for stationary detail, thin silhouettes and the protected lie.
    const centre = sample(0, 0);
    const nw = sample(-0.72, -0.72), ne = sample(0.72, -0.72);
    const sw = sample(-0.72, 0.72), se = sample(0.72, 0.72);
    const lo = min(centre, min(min(nw, ne), min(sw, se)));
    const hi = max(centre, max(max(nw, ne), max(sw, se)));
    const mean = centre.mul(0.1).add(nw.add(ne).add(sw).add(se).mul(0.225));
    // The camera accounts for the rigid motion. Estimate residual blade
    // motion along the local intensity gradient, limited to a single texel.
    // A large colour or depth change means the old surface is no longer here.
    const weights = vec3(0.25, 0.65, 0.1);
    const first = old.sample(safe).level(float(0));
    const diag = dot(se.sub(nw), weights), cross = dot(ne.sub(sw), weights);
    const gradient = vec2(diag.add(cross), diag.sub(cross)).mul(0.35);
    const diff = dot(centre.sub(first.rgb), weights);
    const shift = clamp(gradient.mul(diff.div(dot(gradient, gradient).add(0.001))), vec2(-0.8), vec2(0.8));
    const prior = old.sample(safe.add(shift.mul(invSize))).level(float(0)) as unknown as Vec4;
    const depthError = abs(prior.a.sub(clip.w.mul(metres))).div(max(metres, float(0.08)));
    const reject = max(smoothstep(float(0.035), float(0.14), depthError),
      smoothstep(float(0.035), float(0.13), length(prior.rgb.sub(mean))));
    const clear = (p: typeof pixel, circle: typeof focus) =>
      smoothstep(circle.z, circle.z.add(5), length(p.sub(circle.xy)));
    const protect = min(clear(pixel, focus), clear(safe.div(invSize), oldFocus));
    const moving = useHistory.mul(smoothstep(float(0.05), float(1.4), length(prevUV.sub(uv).div(invSize))));
    const amount = smoothstep(float(0.09), float(0.2), metres).mul(protect);
    const keep = inside.select(useHistory.mul(float(1).sub(reject)).mul(amount), float(0));
    const detail = float(1).sub(smoothstep(float(0.18), float(0.52), length(hi.sub(lo))));
    const spatial = mix(centre, mean, moving.mul(amount).mul(detail).mul(0.54));
    const bounded = clamp(prior.rgb, lo, hi);
    return vec4(mix(spatial, bounded, keep.mul(0.68)), min(metres, float(65000)));
  })();
  const present = new THREE.MeshBasicNodeMaterial({ depthTest: false, depthWrite: false });
  present.colorNode = vec4(output.sample(screenCoordinate.xy.mul(invSize)).rgb, 1);
  const accumulate = new THREE.QuadMesh(resolve), display = new THREE.QuadMesh(present);
  return {
    /** Forget history after a scene cut, time jump or a discontinuous change in lighting. */
    reset() { valid = false; },
    render(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, protect?: StillwaterFocus) {
      renderer.getDrawingBufferSize(size);
      if (size.x < 1 || size.y < 1) return;
      if (current.width !== size.x || current.height !== size.y) {
        valid = false;
        current.setSize(size.x, size.y);
        for (const target of history) target.setSize(size.x, size.y);
        invSize.value.set(1 / size.x, 1 / size.y);
      }
      camera.updateMatrixWorld();
      vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      inverse.copy(vp).invert();
      project.value.multiplyMatrices(previous, inverse);
      const projection = camera.projectionMatrix.elements;
      planes.value.set(projection[10], projection[14]);
      uReversedDepth.value = renderer.reversedDepthBuffer ? 1 : 0;
      camera.getWorldPosition(tmp);
      if (eye.distanceToSquared(tmp) > 4) valid = false;
      eye.copy(tmp);
      camera.getWorldDirection(tmp);
      if (forward.dot(tmp) < 0.94) valid = false;
      forward.copy(tmp);
      oldFocus.value.copy(focus.value);
      focus.value.set(0, 0, -8);
      if (protect) {
        tmp.set(protect.x, protect.y, protect.z).applyMatrix4(camera.matrixWorldInverse);
        const d = -tmp.z;
        if (d > 0) {
          tmp.applyMatrix4(camera.projectionMatrix);
          focus.value.set((tmp.x + 1) * 0.5 * size.x, (1 - tmp.y) * 0.5 * size.y,
            3 + 0.6 * size.y * projection[5] * protect.radius / Math.max(d - protect.radius, 0.001));
        }
      }
      useHistory.value = Number(valid);
      valid = false; // A failed draw must not advance the camera or reuse partial history.
      old.value = history[read].texture;
      output.value = history[1 - read].texture;
      const before = renderer.getRenderTarget();
      try {
        renderer.setRenderTarget(current);
        renderer.render(scene, camera);
        renderer.setRenderTarget(history[1 - read]);
        accumulate.render(renderer);
        renderer.setRenderTarget(before);
        display.render(renderer);
      } finally {
        renderer.setRenderTarget(before);
      }
      previous.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      read = 1 - read;
      valid = true;
    },
    dispose() {
      valid = false;
      current.dispose();
      for (const target of history) target.dispose();
      resolve.dispose();
      present.dispose();
    },
  };
}
