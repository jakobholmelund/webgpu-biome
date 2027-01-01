import * as THREE from "three/webgpu";

/**
 * For a material that hands its cover to the samples (`alphaToCoverage`): the cover chooses the samples and is not kept as the picture's alpha.
 * Kept, it leaves a dot at the edge of a petal half clear even where another petal stands behind it, and tone mapping, which works on
 * the colour divided by its alpha, then turns every such dot dark: a thin dotted line round all that is pale. The colour is written as it
 * is; of the alpha the larger one stays, so that a picture on a clear ground still has its edge.
 */
export function keepAlphaWhole<T extends THREE.Material>(mat: T): T {
  mat.blending = THREE.CustomBlending;
  mat.blendEquation = THREE.AddEquation; mat.blendSrc = THREE.OneFactor; mat.blendDst = THREE.ZeroFactor;
  mat.blendEquationAlpha = THREE.MaxEquation; mat.blendSrcAlpha = THREE.OneFactor; mat.blendDstAlpha = THREE.OneFactor;
  return mat;
}
