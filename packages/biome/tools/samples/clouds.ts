import * as THREE from "three/webgpu";
import { addSky } from "webgpu-clouds";

const renderer = new THREE.WebGPURenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.AgXToneMapping;
document.body.style.margin = "0";
document.body.append(renderer.domElement);
await renderer.init();

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(
  58, innerWidth / innerHeight, 0.5, 40000,
);
camera.position.set(0, 12, 0);
camera.lookAt(0, 26, -120);

const land = new THREE.Mesh(
  new THREE.CircleGeometry(16000, 64).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: "#6a8048", roughness: 1 }),
);
scene.add(land);

const sky = addSky(renderer, scene, camera, {
  weather: "fair",
  hour: 17.5,
  shafts: true,
});
await sky.ready;

renderer.setAnimationLoop(() => {
  renderer.render(scene, camera);
});
