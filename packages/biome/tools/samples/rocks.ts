import * as THREE from "three/webgpu";
import {
  SCANNED, createScannedRocks, packScannedRocks,
} from "webgpu-rocks/scanned";

const renderer = new THREE.WebGPURenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
document.body.style.margin = "0";
document.body.append(renderer.domElement);
await renderer.init();

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9db8d2);
const camera = new THREE.PerspectiveCamera(
  45, innerWidth / innerHeight, 0.05, 100,
);
camera.position.set(0.8, 1.5, 4);
camera.lookAt(0.8, 0.3, 0);

const assets = [SCANNED.boulderErratic, SCANNED.cobbles];
const places = [
  { x: 0, z: 0, asset: SCANNED.boulderErratic, moss: 1.2 },
  { x: 1.6, z: 0.9, asset: SCANNED.cobbles },
];
const heightAt = () => 0; // your ground's height at (x, z)
const rocks = createScannedRocks({
  assets,
  instances: packScannedRocks(places, assets, heightAt),
});
scene.add(rocks.object);

renderer.setAnimationLoop(() => {
  rocks.update(renderer, camera);
  renderer.render(scene, camera);
});
