// The light that spreads in the eye about what is very bright. The bright parts are gathered into a small picture, that into
// ones half as wide again and again, and each is spread back over the one before. All of it is one short piece of work for the
// graphics card, on pictures of the same size whatever the screen's, so the glow is as wide beside a tree on any of them.

import * as THREE from "three/webgpu";
import { Fn, dot, float, globalId, smoothstep, texture, textureStore, uniform, uvec2, vec2, vec3, vec4 } from "three/tsl";

type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;

/** Rows of the first picture, a number halved six times without a rest. */
const ROWS = 320;
/** How much of each picture is in the glow, the finest first: together they fall off as five bell curves of 0.3, 1, 3, 8 and 19 percent of the picture's height do. */
const SHARES = [0.164, 0.691, 0.26, 0.521, 0.364, 0.609, 0.306] as const;

export function createGlow(renderer: THREE.WebGPURenderer, picture: THREE.TextureNode, o: { strength: number; threshold: number }) {
  const made = (name: string) => { const t = new THREE.StorageTexture(1, 1); t.type = THREE.HalfFloatType; t.name = `glow-${name}`; t.generateMipmaps = false; return t; };
  const small = SHARES.map((_, i) => made(`small-${i}`)), wide = SHARES.slice(1).map((_, i) => made(`wide-${i}`));
  const sizes = SHARES.map(() => uniform(new THREE.Vector2(1, 1)));

  /** Fill `to`, as large as picture `i`, with a colour by the place in it (0..1 each way). */
  const fill = (to: THREE.StorageTexture, i: number, colour: (at: Vec2) => Vec3) => Fn(() => {
    const cell = globalId.xy, at = vec2(cell).add(0.5).div(sizes[i]).toConst() as unknown as Vec2;
    textureStore(to, uvec2(cell), vec4(colour(at), 1));
  })().computeKernel([8, 8, 1]).setName(to.name);
  const look = (t: THREE.Texture | THREE.TextureNode, at: Vec2): Vec3 => ((t as THREE.TextureNode).isTextureNode ? (t as THREE.TextureNode).sample(at) : texture(t as THREE.Texture, at)).level(float(0)).rgb as unknown as Vec3;
  const sum = (parts: readonly Vec3[]): Vec3 => parts.reduce((a, b) => a.add(b) as unknown as Vec3);

  const work: { node: THREE.ComputeNode; size: number }[] = [];
  // What is brighter than white. (Nine looks at four dots each: none of a fine screen's is missed, or a glint would come and go.)
  work.push({ size: 0, node: fill(small[0], 0, (at) => sum([-1, 0, 1].flatMap((y) => [-1, 0, 1].map((x) => {
    const c = look(picture, at.add(vec2(x, y).div(3).div(sizes[0])) as unknown as Vec2).toConst() as unknown as Vec3;
    return c.mul(smoothstep(o.threshold, o.threshold + 0.01, dot(c, vec3(0.2126, 0.7152, 0.0722)))) as unknown as Vec3;
  }))).div(9) as unknown as Vec3) });
  // Half the size: thirteen looks, the inner four counted most.
  for (let i = 1; i < SHARES.length; i++) work.push({ size: i, node: fill(small[i], i, (at) => {
    const from = small[i - 1], step = vec2(0.5).div(sizes[i]).toConst(), go = (x: number, y: number) => look(from, at.add(step.mul(vec2(x, y))) as unknown as Vec2);
    return sum([
      sum([go(-1, -1), go(1, -1), go(-1, 1), go(1, 1)]).mul(0.125) as unknown as Vec3, sum([go(0, -2), go(-2, 0), go(2, 0), go(0, 2)]).mul(0.0625) as unknown as Vec3,
      sum([go(-2, -2), go(2, -2), go(-2, 2), go(2, 2)]).mul(0.03125) as unknown as Vec3, go(0, 0).mul(0.125) as unknown as Vec3,
    ]);
  }) });
  /** A picture spread by one of its own dots each way. */
  const spread = (t: THREE.Texture, i: number, at: Vec2): Vec3 => sum([-1, 0, 1].flatMap((y) => [-1, 0, 1].map((x) => look(t, at.add(vec2(x, y).div(sizes[i])) as unknown as Vec2).mul((x ? 1 : 2) * (y ? 1 : 2) / 16) as unknown as Vec3)));
  // And back.
  for (let i = SHARES.length - 2; i >= 0; i--) work.push({ size: i, node: fill(wide[i], i, (at) => {
    const last = i === SHARES.length - 2;
    return look(small[i], at).mul(SHARES[i]).add(spread(last ? small[i + 1] : wide[i + 1], i + 1, at).mul(last ? SHARES[i + 1] : 1)) as unknown as Vec3;
  }) });

  const done = texture(wide[0]);
  let cols = 0;
  const wanted = new THREE.Vector2();
  return {
    /** The glow at a place on the screen, to add to the picture. */
    at: (at: Vec2): Vec3 => sum(([[-1, -1], [1, -1], [-1, 1], [1, 1]] as const).map(([x, y]) => done.sample(at.add(vec2(x, y).mul(0.5).div(sizes[0]))).level(float(0)).rgb as unknown as Vec3)).mul(o.strength / 4) as unknown as Vec3,
    /** Once the picture is drawn. */
    update() {
      renderer.getDrawingBufferSize(wanted);
      const across = Math.max(1, Math.round(((wanted.x / Math.max(1, wanted.y)) * ROWS) / 64)) * 64;
      if (across !== cols) {
        cols = across;
        sizes.forEach((s, i) => s.value.set(cols >> i, ROWS >> i));
        for (const list of [small, wide]) list.forEach((t, i) => t.setSize(cols >> i, ROWS >> i, 1));
        for (const { node, size } of work) node.dispatchSize = [Math.ceil((cols >> size) / 8), Math.ceil((ROWS >> size) / 8), 1];
      }
      renderer.compute(work.map((w) => w.node));
    },
    dispose() { for (const t of [...small, ...wide]) t.dispose(); for (const { node } of work) node.dispose(); },
  };
}
export type Glow = ReturnType<typeof createGlow>;
