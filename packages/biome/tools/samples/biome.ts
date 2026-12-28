import * as THREE from "three/webgpu";
import { createBiome } from "webgpu-biome";

const renderer = new THREE.WebGPURenderer({
  antialias: true,
  alpha: false, // or the page shows through thin twigs
  reversedDepthBuffer: true, // or leaves close together flicker
});
renderer.setSize(innerWidth, innerHeight);
document.body.style.margin = "0";
document.body.append(renderer.domElement);
await renderer.init();

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(
  50, innerWidth / innerHeight, 0.1,
  20000, // the sky is a dome 7.4 km away: a nearer end leaves it black
);

// This lays out the whole land in one go, and the page stands still
// meanwhile: show a word about it first.
const biome = createBiome({
  recipe: "woodlandMeadow",
  climate: { hour: 9.5, day: 172, windSpeed: 4.5 },
});
scene.add(biome.object);

// Where the recipe says the view is, at eye height over its ground.
const [x, z, eye, yaw, pitch] = biome.recipe.vista;
camera.position.set(x, biome.substrate.sampleCpu(x, z).height + eye, z);
camera.rotation.set(pitch, yaw, 0, "YXZ");
await biome.ready;

renderer.setAnimationLoop((ms) => {
  biome.update(renderer, camera, ms / 1000);
  renderer.render(scene, camera);
});
