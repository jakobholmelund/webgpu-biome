import * as THREE from "three/webgpu";
import { ALL_SPECIES, createTreesAsync } from "webgpu-trees";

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
scene.background = new THREE.Color(0x9db8d2);
const camera = new THREE.PerspectiveCamera(
  45, innerWidth / innerHeight, 0.1, 600,
);
camera.position.set(0, 1.7, 30);
camera.lookAt(0, 8, 0);

const trees = await createTreesAsync({
  species: ALL_SPECIES.filter((s) => s.name === "Oak"),
  look: "real",
  growthModel: "cambium",
  trees: [{ x: 0, y: 0, z: 0, species: 0, height: 17 }],
});
trees.environment.day = 172;
trees.environment.wind.set(1, 0, 3); // blows along x, 3 metres a second
scene.add(trees.object);

renderer.setAnimationLoop((ms) => {
  trees.update(renderer, camera, ms / 1000);
  renderer.render(scene, camera);
});
