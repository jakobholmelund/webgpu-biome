import * as THREE from "three/webgpu";
import { addSky } from "../src/index.ts";

const renderer = new THREE.WebGPURenderer({ antialias: true });
await renderer.init();
renderer.toneMapping = THREE.AgXToneMapping;
renderer.setSize(innerWidth, innerHeight);
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.5, 40000);
camera.position.set(0, 12, 0);
camera.lookAt(0, 26, -120);

const land = new THREE.Mesh(
  new THREE.CircleGeometry(16000, 64).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: "#60734a", roughness: 1 }),
);
scene.add(land);

const sky = addSky(renderer, scene, camera, {
  weather: "fair",
  hour: 17.5,
  place: { latitude: 51.5, longitude: 0 },
});
await sky.ready;

addEventListener("resize", () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});

renderer.setAnimationLoop(() => {
  renderer.render(scene, camera);
});
