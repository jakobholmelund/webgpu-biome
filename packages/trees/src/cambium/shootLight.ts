// Light through thin foliage, shared by full and reduced shoot meshes.
// Inputs are the already attenuated canopy samples, in linear light.
import type * as THREE from "three/webgpu";
import { clamp, dot, float, mix, normalize, pow, select, sqrt } from "three/tsl";

type Float = THREE.Node<"float">;
type Vec3 = THREE.Node<"vec3">;

// Mirroring a scan reverses vertex winding. Orient the surface from the
// actual normal instead, so a pair of adjacent leaves shares a lit side.
export function facingNormal(normal: Vec3, eye: Vec3): Vec3 {
  return normalize(select(dot(normal, eye).greaterThanEqual(0), normal, normal.negate()));
}

/**
 * How much of the sky that comes in through the crown (`sky`, 0 to 1) a branch has. The twigs of a shoot are one wood
 * with the branch it grows from and take theirs from here too: by `shootSky` they had a sixth of its light in the
 * shade, and stood on a grey limb like black wires.
 */
export function branchSky(sky: Float): Float {
  return mix(float(0.38), float(0.96), sqrt(sky));
}

export function shootSky(sky: Float, clump: Float, leaf: Float): Float {
  const wood = pow(sky, float(1.60)).mul(clump);
  // Local shade and sky visibility measure overlapping occlusion. Retain
  // contrast between lobes without burying every leaf below a shoot axis.
  const blade = mix(sky.mul(mix(float(1), clump, float(0.48))), wood, sky);
  return mix(float(0.055), float(1.02), clamp(mix(wood, blade, leaf), 0, 1));
}

// Light entering the other face from the upper hemisphere. A horizontal
// underside sees the full sky through the leaf, an upright face half of it.
// The diffuse path can reach a shaded leaf even without direct sunlight.
export function transmittedSky(
  sky: Float, normalY: Float, transmission: Float, snow: Float, through: Float,
): Float {
  const hemisphere = clamp(float(0.5).sub(normalY.mul(0.5)), 0, 1);
  const diffuse = sqrt(sky).mul(hemisphere.mul(hemisphere)).mul(float(0.55).add(transmission.mul(1.56)));
  // Retain the direct backlighting on the exposed surface of the crown.
  const sheltered = float(1).sub(sky.mul(0.70));
  return diffuse.mul(sheltered).mul(float(1).sub(snow)).mul(through);
}
