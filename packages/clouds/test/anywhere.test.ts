import assert from "node:assert/strict";
import test from "node:test";
import { DepthTexture, OrthographicCamera, PerspectiveCamera, type TextureNode, Vector3, Vector4 } from "three/webgpu";
import { positionWorld, texture, vec4 } from "three/tsl";
import { createVolumetricSky } from "../src/index.ts";
import { since } from "../src/sky/over.ts";
import { card } from "./card.ts";

const WIDE = 640, HIGH = 360;

/** A sky, a scene's depth and a renderer that only counts. */
function stage(cards = card()) {
  const depth = new DepthTexture(WIDE, HIGH), all = { width: WIDE, height: HIGH, sampleCount: 1, createView: () => ({}) };
  const renderer = { initTexture: cards.renderer.initTexture, backend: { ...cards.renderer.backend, get: (t: object) => (t === depth ? { texture: all } : cards.renderer.backend.get(t)) }, xr: { isPresenting: false }, getDrawingBufferSize: (v: { set(x: number, y: number): void }) => v.set(WIDE, HIGH) } as Record<string, unknown>;
  const sky = createVolumetricSky({ anywhere: true }), camera = new PerspectiveCamera(60, WIDE / HIGH, 0.5, 40000);
  const over = (c = camera) => sky.over(vec4(0, 0, 0, 1) as never, texture(depth) as unknown as TextureNode, { camera: c });
  const sun = [0, 0.8, 0.6] as const;
  const frame = (nodes: { updateBefore(f: never): unknown }[], more: object = {}) => {
    camera.updateMatrixWorld();
    sky.update(renderer as never, camera, { time: 0, windAngleDeg: 0, sun, ...more });
    return nodes.map((n) => n.updateBefore({ renderer } as never));
  };
  return { ...cards, sky, camera, renderer, depth, all, over, frame };
}
/** The three things a view is told: [frame, more, eye]. */
const told = (frames: number[][]) => ({ uni: frames.filter((f) => f.length === 64).at(-1)!, extra: frames.filter((f) => f.length === 80).at(-1)!, eye: frames.filter((f) => f.length === 16).at(-1)! });

test("only the domes go anywhere, and only such a sky is put over a scene", () => {
  assert.throws(() => createVolumetricSky({ form: "towers", anywhere: true }), /domes/);
  const usual = createVolumetricSky(), sky = createVolumetricSky({ anywhere: true });
  assert.throws(() => usual.over(vec4(0) as never, texture(new DepthTexture(1, 1)) as never), /anywhere/);
  assert.throws(() => sky.over(vec4(0) as never, texture(new DepthTexture(1, 1)) as never), /camera/, "it says what it misses");
  usual.dispose();
  sky.dispose();
});

test("each eye has a picture of its own, and everything is given back", () => {
  const { sky, over, frame, resources, camera } = stage(), other = new PerspectiveCamera(40, WIDE / HIGH, 0.5, 40000), none = resources.size;
  const a = over(), b = over(other);
  other.position.set(0, 5000, 0);
  other.updateMatrixWorld();
  assert.deepEqual(frame([a, b]), [undefined, undefined]);
  assert.ok(a.view!.picture && b.view!.picture && a.view!.picture !== b.view!.picture);
  assert.equal(a.view!.extra[55], camera.position.y);
  assert.equal(b.view!.extra[55], 5000);
  const both = resources.size;
  a.dispose();
  assert.ok(resources.size < both && resources.size > none, "one goes, the other stays");
  assert.equal(sky.picture().active, false, "nobody is lent a picture that is no more");
  const left = resources.size;
  assert.deepEqual(frame([a, b]), [false, undefined], "what has ended stays ended");
  assert.equal(resources.size, left);
  assert.equal(sky.picture().active, true);
  sky.dispose();
  assert.equal(resources.size, 0);
  assert.equal(b.updateBefore({ renderer: {} } as never), false, "after its sky's end a node leaves the scene as it is");
});

test("a scene of another size has another picture, and the old one is given back", () => {
  const { sky, over, frame, resources, all } = stage(), a = over();
  frame([a]);
  const many = resources.size, was = a.view!.picture;
  frame([a]);
  assert.equal(a.view!.picture, was);
  Object.assign(all, { width: 800 });
  frame([a]);
  assert.notEqual(a.view!.picture, was);
  assert.equal(resources.size, many);
  sky.dispose();
  assert.equal(resources.size, 0);
});

test("the eye's way since the last frame is its own, and a leap begins anew", () => {
  const { sky, over, frame, frames, camera } = stage(), a = over();
  camera.position.set(0, 3000, 0);
  frame([a]);
  assert.equal(told(frames).uni[15], 1, "nothing to build on yet");
  frame([a]);
  assert.equal(told(frames).uni[15], 0);
  camera.position.set(3, 3004, -5);
  frame([a]);
  const { uni, eye } = told(frames);
  assert.equal(uni[15], 0);
  assert.deepEqual([...eye.slice(12, 16)], [3, 4, -5, 1]);
  camera.position.set(3, 9000, -5);
  frame([a]);
  assert.equal(told(frames).uni[15], 1);
  sky.dispose();
});

test("up to 300 m the sky is that of the ground, and from 1500 m on wholly that of the air", () => {
  const { sky, over, frame, frames, camera } = stage(), a = over(), aloft = (y: number) => { camera.position.y = y; frame([a]); return told(frames).eye[15]; };
  assert.deepEqual([aloft(2), aloft(300), aloft(900), aloft(1500), aloft(9000)], [0, 0, 0.5, 1, 1]);
  sky.dispose();
});

test("the tremble of temporal anti-aliasing is left out of the grid, a lens that is really shifted is not", () => {
  const { sky, over, frame, camera } = stage(), a = over(), still = [...camera.projectionMatrix.elements];
  camera.setViewOffset(WIDE, HIGH, 0.4, -0.3, WIDE, HIGH);
  camera.updateProjectionMatrix();
  assert.ok(camera.projectionMatrix.elements[8] !== 0, "it does tremble");
  frame([a]);
  assert.ok(Math.abs(a.view!.lens[2]) < 1e-9 && Math.abs(a.view!.lens[3]) < 1e-9 && Math.abs(a.view!.lens[0] - still[0]) < 1e-6);
  camera.filmOffset = 5;
  camera.updateProjectionMatrix();
  frame([a]);
  assert.ok(Math.abs(a.view!.lens[2] - (still[0] * 5) / 35) < 1e-9, "nor is that of a film that is set off");
  camera.filmOffset = 0;
  camera.setViewOffset(WIDE, HIGH, 60, 0, WIDE, HIGH);
  camera.updateProjectionMatrix();
  frame([a]);
  assert.equal(a.view!.lens[2], camera.projectionMatrix.elements[8]);
  sky.dispose();
});

test("a camera whose picture fills only a part of the pass has its clouds there", () => {
  const { sky, camera, renderer, depth, frame } = stage(), node = texture(depth) as unknown as TextureNode & { passNode?: object };
  node.passNode = { camera, renderTarget: { viewport: new Vector4(320, 0, 320, 180) } };
  const a = sky.over(vec4(0, 0, 0, 1) as never, node);
  frame([a]);
  const [sx, sy, x, y] = a.view!.lens, e = camera.projectionMatrix.elements;
  // A place in the camera's picture, and where in the whole one the clouds' shaders look for it.
  for (const [ndcX, ndcY] of [[0, 0], [-1, 1], [0.4, -0.7]]) {
    const wayX = ndcX / e[0], wayY = ndcY / e[5], dotX = 320 + ((ndcX + 1) / 2) * 320, dotY = ((1 - ndcY) / 2) * 180;
    assert.ok(Math.abs(((dotX / WIDE) * 2 - 1 + x) / sx - wayX) < 1e-6 && Math.abs((1 - (dotY / HIGH) * 2 + y) / sy - wayY) < 1e-6);
  }
  void renderer;
  sky.dispose();
});

test("an orthographic camera is refused, and the light on the scene goes with a sky that is moved", () => {
  const { sky, frame, depth } = stage();
  assert.throws(() => sky.over(vec4(0) as never, texture(depth) as never, { camera: new OrthographicCamera() as never }), /perspective/i);
  const moved: Vector3[] = [];
  sky.transmission(positionWorld).traverse((n) => { const { value } = n as unknown as { value: unknown }; if (value instanceof Vector3) moved.push(value); });
  frame([], { eye: [1000, 2500, 0] });
  assert.ok(moved.some((v) => v.x === 1000 && v.y === 2500 && v.z === 0));
  sky.dispose();
});

test("depth is turned into metres right, whichever way it was written", () => {
  const { sky, over, frame, frames, camera, renderer } = stage(), a = over(), far = 7300, at = new Vector3(0, 0, -far).applyMatrix4(camera.projectionMatrix).z;
  // (reach() in anywhere.ts.)
  const reach = (depth: number, [x, y, kind]: number[]) => (kind === 2 ? x * 2 ** (depth * y) : y / (depth + x));
  camera.projectionMatrix.copy(new PerspectiveCamera(60, WIDE / HIGH, 0.5, 40000).projectionMatrix);
  frame([a]);
  assert.equal(told(frames).eye[10], 0);
  const gl = camera.projectionMatrix.elements, clip = (-gl[10] * far + gl[14]) / far;
  assert.ok(Math.abs(reach(clip, told(frames).eye.slice(8, 11)) / far - 1) < 1e-3 && at < 1.0001);
  renderer.logarithmicDepthBuffer = true;
  frame([a]);
  assert.ok(Math.abs(reach(Math.log2(far / 0.5) / Math.log2(40000 / 0.5), told(frames).eye.slice(8, 11)) / far - 1) < 1e-3);
  sky.dispose();
});

test("a sky that is moved under its eye takes every view along", () => {
  const { sky, over, frame, camera } = stage(), a = over();
  camera.position.set(10, 20, 30);
  frame([a], { eye: [1010, 2020, 30] });
  assert.deepEqual([a.view!.extra[58], a.view!.extra[55], a.view!.extra[59]], [1010, 2020, 30]);
  sky.dispose();
});

test("in a headset the scene is left as it is", () => {
  const { sky, over, frame, renderer } = stage(), a = over(), warn = console.warn, said: unknown[] = [];
  renderer.xr = { isPresenting: true };
  console.warn = (...w) => void said.push(w);
  try { frame([a]); frame([a]); } finally { console.warn = warn; }
  assert.equal(a.view, null);
  assert.equal(said.length, 1);
  sky.dispose();
});

test("what has gone on since: nothing, a drift, a change of light, other clouds", () => {
  const at = { eye: [0, 0, 0], blown: [0, 0], seed: 1, clouds: [0.5], light: [1], key: "a" };
  assert.ok(since(null, at).leapt);
  assert.deepEqual(since(at, { ...at, eye: [1, 2, 3], blown: [4, 5] }), { gone: [1, 2, 3], wind: [4, 5], leapt: false, changes: false });
  assert.deepEqual([since(at, { ...at, light: [1.01] }).changes, since(at, { ...at, clouds: [0.7] }).leapt, since(at, { ...at, seed: 2 }).leapt, since(at, { ...at, eye: [0, 401, 0] }).leapt], [true, true, true, true]);
});

test("a ray meets the layer where geometry says, from under it, in it and over it", () => {
  // (through() in anywhere.ts, against the round earth.)
  const R = 6371000, through = (h: number, y: number, H: number) => { const a = Math.max(1 - y * y, 1e-6) / (2 * R), c = h - H, d = y * y - 4 * a * c; if (d < 0) return null; const q = -0.5 * (y + (y >= 0 ? 1 : -1) * Math.sqrt(d)); return [q / a, c / q].sort((m, n) => m - n); };
  for (const [h, y, H] of [[2, 0.3, 1800], [2, 0.03, 1800], [6000, -0.2, 4500], [6000, -0.035, 4500], [2600, -0.4, 1800]] as const) {
    const t = through(h, y, H)!, near = t.find((v) => v > 0)!, up = Math.hypot(Math.sqrt(1 - y * y) * near, R + h + y * near) - R;
    assert.ok(Math.abs(up - H) < Math.max(1, near * 0.0005), `${h} ${y}: ${up} is not ${H}`);
  }
  assert.equal(through(6000, -0.01, 4500), null, "over the horizon it passes them by");
});
