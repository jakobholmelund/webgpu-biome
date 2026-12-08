// Cambium developmental tree growth, 3D twig instancing, and smooth-collar wood engine.

export {
  CAMBIUM_ARCHETYPES,
  type CambiumDna,
  type CambiumPhyllotaxis,
  TWIG_FORMS,
  type TwigForm,
  clampDna,
  compileCambiumDnaFromTraits,
  crossoverCambiumDna,
  decodeCambiumDna,
  encodeCambiumDna,
  mutateCambiumDna,
  speciesToCambiumDna,
} from "./dna.ts";

export { CAMBIUM_SUN_CARDINALS, type CambiumLightVolume, type EnvironmentObstacle, SkyGrid, type SkySample } from "./sky.ts";

export {
  type CambiumShadowMap,
  type CambiumTree,
  type CambiumTwigs,
  type GroveMemberSpec,
  type SimulateGroveOptions,
  type SimulateTreeOptions,
  cambiumToGrownTree,
  growCambium,
  simulateCambiumGrove,
  simulateCambiumTree,
} from "./simulate.ts";

export { type TwigBuildOptions, type TwigPrototype, buildTwigPrototype, buildTwigPrototypes, buildTwigPrototypesLod } from "./twigs.ts";
export { type CambiumWoodMesh, type WoodMeshOptions, buildCambiumWoodMesh } from "./mesh.ts";
export { type CambiumRenderHandle, type CambiumRenderOptions, createCambiumGroup } from "./render.ts";
export {
  type CambiumQsmMetrics,
  type FitCambiumDnaOptions,
  type FitCambiumDnaResult,
  fitCambiumDnaToTargets,
  measureSkeletonQsm,
  referenceProfileToQsmTargets,
} from "./calibrate.ts";
