// Near-field sun shadow pass, texel-snapped orthographic shadow camera placement,
// and exception-safe visibility guard shared across stage passes.

import * as THREE from "three/webgpu";

export interface ShadowCasterActor {
  mesh: THREE.Object3D;
  auxMeshes?: THREE.Object3D[];
  hiddenShadows?: (THREE.Object3D | null | undefined)[];
  opacity?: number;
}

export interface SunShadowAtmosphereTarget {
  sunShadowRT: THREE.RenderTarget;
  sunShadowCam: THREE.OrthographicCamera;
  updateSunShadowCamera: (focusX: number, focusY: number, focusZ: number) => void;
}

export interface SnapOrthoShadowCameraOptions {
  camera: THREE.OrthographicCamera;
  sunDir: THREE.Vector3;
  focus: THREE.Vector3;
  halfExtent: number;
  resolution: number;
  distance: number;
  reversedDepth?: boolean;
  outViewProj?: THREE.Matrix4;
  outSnappedFocus?: THREE.Vector3;
}

const _snapSun = new THREE.Vector3();
const _snapFocus = new THREE.Vector3();
const _snapLightPos = new THREE.Vector3();
const _snapRight = new THREE.Vector3();
const _snapUp = new THREE.Vector3();
const _snapFwd = new THREE.Vector3();
const _snapCross = new THREE.Vector3();

/**
 * `|up × sunDir|²` below which world +Y is too close to the sun direction to orient the
 * shadow camera: sin(0.57°)² ≈ 1e-4, so only a sun within ~0.57° of the zenith switches
 * the camera's up to -Z. A wider cone (e.g. "sun above 74°") would rotate the shadow
 * texel grid by 90° in one frame while a real sun climbs through that elevation.
 */
const SHADOW_UP_DEGENERATE_SQ = 1e-4;

/**
 * Position an orthographic sun shadow camera around `focus`, snapping its light-space XY
 * to exact texel increments to prevent shadow swimming as the camera moves.
 */
export function snapOrthoShadowCamera(opts: SnapOrthoShadowCameraOptions): void {
  const { camera, sunDir, focus, halfExtent, resolution, distance, reversedDepth, outViewProj, outSnappedFocus } = opts;
  _snapSun.copy(sunDir).normalize();
  _snapFocus.copy(focus);
  _snapLightPos.copy(_snapFocus).addScaledVector(_snapSun, distance);

  camera.position.copy(_snapLightPos);
  camera.up.set(0, 1, 0);
  if (_snapCross.crossVectors(camera.up, _snapSun).lengthSq() < SHADOW_UP_DEGENERATE_SQ) camera.up.set(0, 0, -1);
  camera.lookAt(_snapFocus);
  camera.updateMatrixWorld(true);
  camera.matrixWorld.extractBasis(_snapRight, _snapUp, _snapFwd);

  const worldPerTexel = (halfExtent * 2) / resolution;
  const projX = _snapFocus.dot(_snapRight);
  const projY = _snapFocus.dot(_snapUp);
  const snapX = Math.round(projX / worldPerTexel) * worldPerTexel - projX;
  const snapY = Math.round(projY / worldPerTexel) * worldPerTexel - projY;
  _snapFocus.addScaledVector(_snapRight, snapX).addScaledVector(_snapUp, snapY);
  _snapLightPos.copy(_snapFocus).addScaledVector(_snapSun, distance);

  camera.position.copy(_snapLightPos);
  camera.lookAt(_snapFocus);
  camera.coordinateSystem = THREE.WebGPUCoordinateSystem;
  if (reversedDepth !== undefined) {
    (camera as unknown as { _reversedDepth: boolean })._reversedDepth = reversedDepth;
  }
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  outViewProj?.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  outSnappedFocus?.copy(_snapFocus);
}

/**
 * Reusable visibility scope for auxiliary passes (shadow maps, planar reflections):
 * hides currently visible objects and restores them unconditionally in `finally`.
 */
export class VisibilityGuard {
  private readonly hidden: THREE.Object3D[] = [];

  hide(obj: THREE.Object3D | null | undefined): void {
    if (obj && obj.visible) {
      this.hidden.push(obj);
      obj.visible = false;
    }
  }

  hideAll(objs: Iterable<THREE.Object3D | null | undefined>): void {
    for (const obj of objs) this.hide(obj);
  }

  restore(): void {
    for (let i = 0; i < this.hidden.length; i++) {
      this.hidden[i].visible = true;
    }
    this.hidden.length = 0;
  }
}

type SceneChild = THREE.Object3D & {
  isLine2?: boolean;
  isLineSegments2?: boolean;
  isPoints?: boolean;
  isLine?: boolean;
  isMesh?: boolean;
  material?: THREE.Material;
};

export class SunShadowPass {
  private readonly visGuard = new VisibilityGuard();
  private readonly opaqued: THREE.Material[] = [];
  private readonly wasTransparent: boolean[] = [];
  private readonly wasDepthWrite: boolean[] = [];

  private readonly renderer: THREE.WebGPURenderer;
  private readonly scene: THREE.Scene;
  private readonly atmo: SunShadowAtmosphereTarget;

  constructor(
    renderer: THREE.WebGPURenderer,
    scene: THREE.Scene,
    atmo: SunShadowAtmosphereTarget,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.atmo = atmo;
  }

  render(
    cam: THREE.PerspectiveCamera,
    fwd: THREE.Vector3,
    hLen: number,
    focusPos: THREE.Vector3,
    heightAt: (x: number, z: number) => number,
    actors: readonly ShadowCasterActor[],
    skip: readonly (THREE.Object3D | null | undefined)[],
    focusExact = false,
  ): void {
    if (focusExact) {
      this.atmo.updateSunShadowCamera(focusPos.x, focusPos.y, focusPos.z);
    } else {
      const fx = cam.position.x + (fwd.x / hLen) * 14;
      const fz = cam.position.z + (fwd.z / hLen) * 14;
      this.atmo.updateSunShadowCamera(fx, heightAt(fx, fz), fz);
    }

    this.visGuard.hideAll(skip);
    for (const child of this.scene.children as SceneChild[]) {
      if (child.isLine2 || child.isLineSegments2 || child.isPoints || child.isLine) {
        this.visGuard.hide(child);
      } else if (
        child.isMesh &&
        child.material &&
        (child.material.transparent || child.material.depthWrite === false)
      ) {
        this.visGuard.hide(child);
      }
    }

    for (const actor of actors) {
      if (actor.hiddenShadows) {
        this.visGuard.hideAll(actor.hiddenShadows);
      }
      const opacity = actor.opacity ?? 1;
      if (opacity <= 0.6) {
        this.visGuard.hide(actor.mesh);
        if (actor.auxMeshes) {
          this.visGuard.hideAll(actor.auxMeshes);
        }
      } else {
        this.makeOpaqueOf(actor.mesh);
        if (actor.auxMeshes) {
          for (const aux of actor.auxMeshes) this.makeOpaqueOf(aux);
        }
      }
    }

    const prevTarget = this.renderer.getRenderTarget();
    const prevAutoClear = this.renderer.autoClear;
    this.renderer.autoClear = true;
    this.renderer.setRenderTarget(this.atmo.sunShadowRT);
    try {
      this.renderer.render(this.scene, this.atmo.sunShadowCam);
    } finally {
      this.renderer.setRenderTarget(prevTarget);
      this.renderer.autoClear = prevAutoClear;
      for (let i = 0; i < this.opaqued.length; i++) {
        this.opaqued[i].transparent = this.wasTransparent[i];
        this.opaqued[i].depthWrite = this.wasDepthWrite[i];
      }
      this.opaqued.length = this.wasTransparent.length = this.wasDepthWrite.length = 0;
      this.visGuard.restore();
    }
  }

  private makeOpaqueOf(obj: THREE.Object3D): void {
    const mat = (obj as SceneChild).material;
    if (mat) this.makeOpaque(mat);
  }

  private makeOpaque(m: THREE.Material): void {
    this.opaqued.push(m);
    this.wasTransparent.push(m.transparent);
    this.wasDepthWrite.push(m.depthWrite);
    m.transparent = false;
    m.depthWrite = true;
  }
}
