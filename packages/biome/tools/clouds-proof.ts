// The page's half of clouds-proof.mjs: both kinds of clouds drawn with the time, the sun and the wind set by hand, so
// that the same code gives the same picture to the last bit.

import * as THREE from "three/webgpu";
import { cos, float, mix, sin, texture, uv, vec2, vec3, vec4 } from "three/tsl";
import { type CloudFormationId, type SkyPresetId, SKY_PRESETS, createEndlessVolumetricSky } from "../src/index.ts";
import { createCloudLayer } from "webgpu-stage";

const WIDE = 640, HIGH = 360;
const digest = async (of: ArrayBufferView) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", of.buffer.slice(of.byteOffset, of.byteOffset + of.byteLength) as ArrayBuffer))].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
export interface Proof { name: string; picture: string; shadow: string; view: string }

/** What a picture shows, as a small file to look at. */
function look(px: Uint16Array, wide: number, high: number, gain: number): string {
  const c = document.createElement("canvas"); c.width = wide; c.height = high;
  const g = c.getContext("2d")!, out = g.createImageData(wide, high), row = wide * 4;
  for (let y = 0; y < high; y++) for (let x = 0; x < wide; x++) for (let k = 0; k < 4; k++) out.data[(y * wide + x) * 4 + k] = k === 3 ? 255 : 255 * Math.min(1, Math.max(0, THREE.DataUtils.fromHalfFloat(px[y * row + x * 4 + k]) * gain)) ** (1 / 2.2);
  g.putImageData(out, 0, 0);
  return c.toDataURL("image/png");
}

export async function prove(only = ""): Promise<Proof[]> {
  const canvas = document.createElement("canvas"), renderer = new THREE.WebGPURenderer({ canvas, antialias: false });
  renderer.setPixelRatio(1); renderer.setSize(WIDE, HIGH, false);
  await renderer.init();
  const device = (renderer.backend as unknown as { device: GPUDevice }).device, faults: string[] = [];
  device.addEventListener("uncapturederror", (e) => faults.push((e as GPUUncapturedErrorEvent).error.message));
  const to = new THREE.RenderTarget(WIDE, HIGH, { type: THREE.HalfFloatType, depthBuffer: false }), still = new THREE.PerspectiveCamera(50, WIDE / HIGH, 0.1, 10);
  const shot = async (mesh: THREE.Object3D) => { const scene = new THREE.Scene(); scene.add(mesh); renderer.setRenderTarget(to); renderer.render(scene, still); renderer.setRenderTarget(null); return (await renderer.readRenderTargetPixelsAsync(to, 0, 0, WIDE, HIGH)) as Uint16Array; };
  const card = (node: THREE.Node) => { const m = new THREE.MeshBasicNodeMaterial(); m.vertexNode = vec4(uv().mul(2).sub(1), 0, 1); m.colorNode = node as THREE.Node<"vec4">; m.toneMapped = false; m.depthTest = false; const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m); mesh.frustumCulled = false; return mesh; };
  const proofs: Proof[] = [];

  const full = async (name: string, how: { clouds: "towers" | "domes"; tidy?: number; preset: SkyPresetId; formation: CloudFormationId; coverage?: number; up: number; sun?: [number, number, number]; own?: boolean; sunOnClouds?: number; steps?: number }) => {
    if (only && !name.includes(only)) return;
    const sky = createEndlessVolumetricSky({ qualitySteps: 80, clouds: how.clouds, tidy: how.tidy }), eye = new THREE.PerspectiveCamera(62, WIDE / HIGH, 0.1, 100), at = how.sun && new THREE.Vector3(...how.sun).normalize();
    for (let i = 0; i < 24; i++) {
      eye.rotation.set(THREE.MathUtils.degToRad(how.up), 0.4 + i * 0.002, 0, "YXZ");
      sky.update(renderer, eye, { timeS: 40 + i / 30, camWorldX: 120, camWorldY: 6, camWorldZ: -80, presetId: how.preset, ...(how.own && { preset: { ...SKY_PRESETS[how.preset], sunIntensity: 11 } }), formationId: how.formation, coverage: how.coverage, valleyMist: 0.2, windAngleDeg: 200, seed: 7, ...(at && { sunDir: [at.x, at.y, at.z] as const }), sunOnClouds: how.sunOnClouds, steps: how.steps });
    }
    const seen = await shot(sky.skyMesh), view = look(seen, WIDE, HIGH, 0.9), shade = await shot(card(texture(sky.beerShadowTex, uv())));
    const open = await shot(card(texture(sky.skyViewTex, uv())));
    proofs.push({ name, picture: await digest(seen), shadow: `${await digest(shade)}+${await digest(open)}`, view });
    sky.dispose();
  };
  await full("domes-noon", { clouds: "domes", preset: "daylight-summer", formation: "fair-cumulus", coverage: 0.4, up: 16 });
  await full("domes-thick", { clouds: "domes", preset: "daylight-summer", formation: "fair-cumulus", coverage: 0.85, up: 30, steps: 64 });
  await full("domes-low-sun", { clouds: "domes", preset: "daylight-summer", formation: "fair-cumulus", coverage: 0.35, up: 9, sun: [0.7, 0.09, -0.7], own: true, sunOnClouds: 0.8 });
  for (const [i, formation] of (["fair-cumulus", "towering-thunderhead", "lenticular-waves"] as const).entries()) await full(`towers-${formation}`, { clouds: "towers", tidy: i === 0 ? 0.6 : 0, preset: "daylight-summer", formation, up: 18 });

  const light = async (name: string, options: Partial<Parameters<typeof createCloudLayer>[0]>, cover: number, sun: [number, number, number]) => {
    if (only && !name.includes(only)) return;
    const layer = createCloudLayer({ device, origin: [100, 20, -40], offset: [4180, 15930], ...options }), toward = new THREE.Vector3(...sun).normalize(), wind = new THREE.Vector3(0.8, 0.6, 9);
    layer.setTerrain((x, z) => 10 * Math.sin(x / 300) + 6 * Math.cos(z / 200));
    for (let i = 0; i < 40; i++) layer.update(10 + i / 30, toward, wind, cover);
    const a = uv().x.mul(Math.PI * 2), e = uv().y.mul(Math.PI / 2), way = vec3(cos(a).mul(cos(e)), sin(e), sin(a).mul(cos(e)));
    const all = await shot(card(layer.sample(way))), shade = await shot(card(vec4(vec3(layer.transmission(uv().sub(0.5).mul(3000).add(vec2(100, -40)))), float(1))));
    const f = layer.sample(way), seen = look(await shot(card(vec4(mix(vec3(0.16, 0.3, 0.62), vec3(f.g.mul(0.9).add(0.14)), f.r), 1))), WIDE, HIGH, 1);
    proofs.push({ name, picture: await digest(all), shadow: await digest(shade), view: seen });
    layer.dispose();
  };
  await light("light-plain", {}, 0.4, [0.5, 0.7, 0.3]);
  await light("light-banks", { compact: true, clearing: 15500, extent: 2048, billows: [[0, 2300, 9000, 1200, 700], [900, 2600, 9200, 700, 600], [-6000, 2400, 7000, 1500, 500]] }, 0.3, [-0.6, 0.25, 0.4]);
  await light("light-overcast", { compact: true }, 0.8, [0.2, 0.5, -0.8]);
  if (faults.length) throw new Error(`WebGPU: ${faults.slice(0, 3).join(" | ")}`);
  renderer.dispose();
  return proofs;
}
