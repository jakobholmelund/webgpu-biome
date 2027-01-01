// Upgrades standard Three.js Line2, Points, and CustomBlending shadow objects as they enter
// a scene graph so WebGPU renders them without per-frame traversal.

import * as THREE from "three/webgpu";
import { instancedBufferAttribute, materialColor, vec4 } from "three/tsl";
import type { LineMaterial } from "three/addons/lines/LineMaterial.js";

/** Build a WebGPU `Line2NodeMaterial` preserving settings from a GLSL `LineMaterial`. */
export function buildLine2Material(mat: LineMaterial): THREE.Line2NodeMaterial {
  const nodeMat = new THREE.Line2NodeMaterial({
    color: mat.color.getHex(),
    linewidth: mat.linewidth,
    dashed: Boolean(mat.dashed),
    dashSize: mat.dashSize ?? 1,
    gapSize: mat.gapSize ?? 1,
    vertexColors: Boolean(mat.vertexColors),
    transparent: !mat.depthTest,
    alphaToCoverage: true,
    depthTest: mat.depthTest,
    depthWrite: mat.depthWrite,
    fog: false,
  });
  const fallbackRes =
    typeof window !== "undefined"
      ? new THREE.Vector2(window.innerWidth, window.innerHeight)
      : new THREE.Vector2(1024, 768);
  Object.assign(nodeMat, { resolution: mat.resolution ?? fallbackRes });
  return nodeMat;
}

type ChildAdded = { child: THREE.Object3D | null };

export class SceneAdopter {
  private readonly listening = new WeakSet<THREE.Object3D>();
  private readonly onChildAdded = (event: ChildAdded) => {
    if (event.child) this.adoptTree(event.child);
  };
  private readonly adoptOne = (obj: THREE.Object3D) => {
    if (!this.listening.has(obj)) {
      this.listening.add(obj);
      obj.addEventListener("childadded", this.onChildAdded as never);
    }
    upgradeLine(obj);
    upgradeMultiplyShadow(obj);
    ensurePointUvs(obj);
    upgradePoints(obj);
  };

  constructor(root: THREE.Object3D) {
    this.adoptTree(root);
  }

  private adoptTree(root: THREE.Object3D): void {
    root.traverse(this.adoptOne);
  }
}

function upgradeLine(obj: THREE.Object3D): void {
  const lineObj = obj as THREE.Object3D & { isLine2?: boolean; material?: THREE.Material };
  if (!lineObj.isLine2 || !lineObj.material) return;
  const mat = lineObj.material as LineMaterial & { isNodeMaterial?: boolean };
  if (mat.isNodeMaterial) return;
  lineObj.material = buildLine2Material(mat);
  if (!mat.depthTest) lineObj.renderOrder = Math.max(lineObj.renderOrder, 10);
  mat.dispose();
}

function upgradeMultiplyShadow(obj: THREE.Object3D): void {
  const m = (obj as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
  // (A node material was written for this renderer: what blending it asks for it means.)
  if (m && m.blending === THREE.CustomBlending && !m.transparent && !(m as { isNodeMaterial?: boolean }).isNodeMaterial) {
    m.transparent = true;
    m.side = THREE.FrontSide;
    if (m.color) m.color.lerp(new THREE.Color(1, 1, 1), 0.35);
    m.needsUpdate = true;
  }
}

function ensurePointUvs(obj: THREE.Object3D): void {
  if (!(obj as THREE.Points).isPoints) return;
  const g = (obj as THREE.Points).geometry;
  if (!g.getAttribute("uv")) {
    const pos = g.getAttribute("position");
    if (pos) g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  }
}

const twinned = new WeakSet<THREE.Points>();

function upgradePoints(obj: THREE.Object3D): void {
  const points = obj as THREE.Points;
  if (!points.isPoints || twinned.has(points)) return;
  const old = points.material as THREE.PointsMaterial & { isNodeMaterial?: boolean };
  if (!old || Array.isArray(old) || !old.isPointsMaterial || old.isNodeMaterial) return;
  const place = points.geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
  if (!place) return;
  twinned.add(points);

  const places = new THREE.InstancedBufferAttribute(place.array, 3);
  const mat = new THREE.PointsNodeMaterial({
    map: old.map,
    size: old.size,
    sizeAttenuation: old.sizeAttenuation,
    transparent: old.transparent,
    opacity: old.opacity,
    alphaTest: old.alphaTest,
    depthTest: old.depthTest,
    depthWrite: old.depthWrite,
    fog: old.fog,
  });
  mat.color = old.color;
  mat.positionNode = instancedBufferAttribute(places);
  const tone = old.vertexColors ? (points.geometry.getAttribute("color") as THREE.BufferAttribute | undefined) : undefined;
  const tones = tone ? new THREE.InstancedBufferAttribute(tone.array, 3) : null;
  if (tones) mat.colorNode = materialColor.mul(vec4(instancedBufferAttribute(tones, "vec3") as THREE.Node<"vec3">, 1));

  const twin = new THREE.Sprite(mat as unknown as THREE.SpriteMaterial);
  twin.count = place.count;
  twin.frustumCulled = false;
  twin.renderOrder = points.renderOrder;
  let placeSeen = place.version;
  let toneSeen = tone?.version ?? 0;
  twin.onBeforeRender = () => {
    if (place.version !== placeSeen) {
      placeSeen = place.version;
      places.needsUpdate = true;
    }
    if (tone && tones && tone.version !== toneSeen) {
      toneSeen = tone.version;
      tones.needsUpdate = true;
    }
  };
  old.visible = false;
  points.add(twin);
  points.addEventListener("removed", () => mat.dispose());
}
