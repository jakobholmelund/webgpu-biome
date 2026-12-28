import * as THREE from "three/webgpu";
import { FLORA_SPECIES, createFlora, packFlora } from "webgpu-flora";

const renderer = new THREE.WebGPURenderer({
  antialias: true,
  alpha: false, // or the page shows through the edges of leaves
  reversedDepthBuffer: true, // or leaves close together flicker
});
renderer.setSize(innerWidth, innerHeight);
document.body.style.margin = "0";
document.body.append(renderer.domElement);
await renderer.init();

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9db8d2);
const camera = new THREE.PerspectiveCamera(
  45, innerWidth / innerHeight, 0.05, 100,
);
camera.position.set(0.4, 0.9, 2.6);
camera.lookAt(0.4, 0.5, 0);

const species = [FLORA_SPECIES.foxglove, FLORA_SPECIES.ladyFern];
const places = [
  { x: 0, z: 0, species: 0 },
  { x: 0.8, z: 0.3, species: 1, scale: 1.2 },
];
const flora = createFlora({
  species,
  instances: packFlora(places, species),
  photographed: true, // realistic leaves and flowers, from pictures
});
flora.environment.day = 172;
flora.environment.wind.set(1, 0, 3); // blows along x, 3 metres a second
scene.add(flora.object);

renderer.setAnimationLoop((ms) => {
  flora.update(renderer, camera, ms / 1000);
  renderer.render(scene, camera);
});
