import * as THREE from "three/webgpu";
import { clamp, dot, float, Fn, If, int, length, max, mix, normalize, positionWorld, smoothstep, sqrt, texture, uniform, uniformArray, vec2, vec3 } from "three/tsl";
import { GROUND_LAYER_SIZE, type WorldLight } from "../src/index";
import surfaceUrl from "./golf-turf/surface.bin?url";

// Same row order and tile widths as the four golf cuts in scenes.ts.
const cuts = ["green", "collar", "fairway", "first-cut"];
const scars = ["thatch", "worn", "divot"];
const size = 512;
const urls = import.meta.glob<string>("./golf-turf/*.webp", { eager: true, query: "?url", import: "default" });

async function decode(name: string) {
  const image = new Image();
  image.src = urls[`./golf-turf/${name}.webp`];
  await image.decode();
  return image;
}

function pixels(image: HTMLImageElement, size: number) {
  const ctx = new OffscreenCanvas(size, size).getContext("2d")!;
  ctx.drawImage(image, 0, 0, size, size);
  return ctx.getImageData(0, 0, size, size).data;
}

// Keep diffuse colour independent of the height estimate. Brighter tips
// stand above their neighbours. Use wrapped offsets so relief tiles too.
function pile(image: HTMLImageElement) {
  const n = GROUND_LAYER_SIZE;
  const rgba = pixels(image, n);
  const mask = n - 1;
  const green = (x: number, y: number) => rgba[4 * ((x & mask) + n * (y & mask)) + 1];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = 4 * (x + y * n);
      const mean = (green(x - 8, y) + green(x + 8, y) + green(x, y - 8) + green(x, y + 8)) * 0.25;
      rgba[i + 3] = 126 + (rgba[i + 1] - mean) * 0.95 + (rgba[i + 1] - rgba[i] - 38) * 0.4;
    }
  }
  return rgba;
}

function surface(size: number, linear = false, pixels?: Uint8Array<ArrayBuffer>) {
  const depth = cuts.length + scars.length;
  const tex = new THREE.DataArrayTexture(pixels ?? new Uint8Array(size * size * 4 * depth), size, size, depth);
  if (!linear) tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export function golfMaterials(sun: THREE.Node<"vec3">) {
  const base = texture(surface(1));
  const maps = texture(surface(1, true));
  const enabled = uniform(0);
  const full = uniform(0);
  const wet = uniform(0);
  const repair = uniform(0);
  const eye = uniform(new THREE.Vector3());
  // Sample once per plant at its root. Normalising against the tile's
  // linear mean keeps the species colour as blades give way to ground.
  const scales = cuts.map(() => new THREE.Vector4());
  function tile(row: number, width: number) {
    if (scales[row]) scales[row].w = width > 0 ? 1 / width : 0;
  }
  const scale = uniformArray(scales, "vec4");
  // The normal map is OpenGL (+Y up the image). V runs toward +Z
  // on the first tile. Rotate both axes with the second copy.
  const response = (data: THREE.Node<"vec4">, axis: THREE.Node<"vec2">, toEye: THREE.Node<"vec3">) => {
    const xy = data.xy.mul(2).sub(1);
    const tilt = axis.mul(xy.x).add(vec2(axis.y, axis.x.negate()).mul(xy.y));
    const up = sqrt(max(float(0.01), float(1).sub(dot(xy, xy))));
    const n = vec3(tilt.x, up, tilt.y);
    const diffuse = clamp(dot(n, sun).sub(sun.y).mul(0.78), float(-0.24), float(0.24));
    // A bounded GGX lobe. Rougher tips spread the reflection, dew
    // tightens it. Keep the surrounding canopy's shadow over the result.
    const half = normalize(normalize(toEye).add(sun));
    const nh = clamp(dot(n, half), float(0), float(1));
    const rough = max(float(0.42), data.b.sub(wet.mul(0.12)));
    const a = rough.mul(rough);
    const a2 = a.mul(a);
    const den = nh.mul(nh).mul(a2.sub(1)).add(1);
    const spec = a2.div(den.mul(den).add(a2.mul(0.12))).mul(float(0.06).add(wet.mul(0.026)));
    const occlusion = mix(float(1), data.a, float(0.72));
    return diffuse.add(1).mul(occlusion).add(spec);
  };
  const fade = (metres: THREE.Node<"float">) => float(1).sub(smoothstep(float(0.48), float(4), metres));
  const groundLight: NonNullable<WorldLight["groundLight"]> = (k, uv, dx, dy, axis, toEye, slope) => Fn(() => {
    const light = slope.toVar();
    If(full.greaterThan(0).and(k.lessThan(cuts.length)).and(length(toEye).lessThan(4)), () => {
      const factor = scale.element(k) as unknown as THREE.Node<"vec4">;
      const data = texture(maps, uv).grad(dx, dy).depth(k);
      // The height and normal maps describe the same relief. Blend
      // between their lighting estimates to avoid shading it twice.
      const amount = factor.w.greaterThan(0).select(fade(length(toEye)), float(0));
      light.assign(mix(slope, response(data, axis, toEye), amount));
    });
    return light;
  })();
  const tint: NonNullable<WorldLight["tint"]> = (xz, at) => {
    if (!at) return vec3(1);
    return Fn(() => {
      const tint = vec3(1).toVar();
      If(enabled.greaterThan(0).and(at.species.lessThan(cuts.length)), () => {
        const k = int(at.species);
        const factor = scale.element(k) as unknown as THREE.Node<"vec4">;
        // Compute has no implicit texture gradients. Filter fine colour
        // variation away continuously as the plant gets smaller.
        const toEye = eye.sub(vec3(xz.x, at.height, xz.y));
        const metres = length(toEye);
        const baseMip = clamp(metres.mul(1.35).sub(0.45), float(0), float(6));
        // Several narrow faces can contribute to the same pixel. Filter
        // their colour and lighting together as the camera moves away.
        const mip = at.canopyPixel ? max(baseMip, clamp(at.canopyPixel.mul(factor.w).mul(size * 1.6), float(0), float(6))) : baseMip;
        const sample = texture(base, xz.mul(factor.w)).level(mip).depth(k).rgb;
        const relative = sample.mul(factor.xyz);
        // Preserve the hue of the cut tips, but keep bright and dark
        // neighbours close in value as they cross pixels on a low pass.
        const chroma = relative.sub(relative.g).mul(0.29);
        const contrast = mix(float(0.23), float(0.105), smoothstep(float(0), float(3), at.species));
        const value = relative.g.sub(1).mul(contrast).add(1);
        tint.assign(factor.w.greaterThan(0).select(clamp(chroma.add(value), vec3(0.64), vec3(1.46)), vec3(1)));
        If(full.greaterThan(0).and(factor.w.greaterThan(0)).and(metres.lessThan(4)), () => {
          // A first-cut plant spans several texels. Average its wider
          // footprint so one bright tip cannot flash across the clump.
          const footprint = k.equal(3).select(float(1), float(0));
          const data = texture(maps, xz.mul(factor.w)).level(mip.add(footprint)).depth(k);
          // Long blades already get more shading from their own faces.
          const amount = fade(metres).mul(float(1).sub(footprint.mul(0.4)));
          tint.mulAssign(mix(float(1), response(data, vec2(1, 0), toEye), amount));
        });
      });
      return tint;
    })();
  };
  const wearColor: NonNullable<WorldLight["wearColor"]> = (xz, wear, soil, dx, dy) => Fn(() => {
    const colour = soil.toVar();
    If(enabled.greaterThan(0), () => {
      const read = (layer: THREE.Node<"int">) =>
        texture(base, xz.div(0.35)).grad(dx.div(0.35), dy.div(0.35)).depth(layer.add(cuts.length)).rgb;
      const centre = read(int(repair.add(1)));
      const interior = smoothstep(float(0.08), float(0.7).sub(repair.mul(0.36)), wear);
      colour.assign(mix(read(int(0)), centre, interior));
      If(full.greaterThan(0), () => {
        const readMap = (layer: THREE.Node<"int">) =>
          texture(maps, xz.div(0.35)).grad(dx.div(0.35), dy.div(0.35)).depth(layer.add(cuts.length));
        const data = mix(readMap(int(0)), readMap(int(repair.add(1))), interior);
        const toEye = eye.sub(positionWorld);
        colour.mulAssign(mix(float(1), response(data, vec2(1, 0), toEye), fade(length(toEye))));
      });
    });
    return colour;
  })();

  async function load() {
    const images = await Promise.all([...cuts, ...scars].map(decode));
    const tex = surface(size);
    const data = tex.image.data!;
    const linear = Array.from({ length: 256 }, (_, i) => new THREE.Color(i * 0x010101).r);
    images.forEach((image, row) => {
      const layer = pixels(image, size);
      data.set(layer, row * layer.length);
      if (row >= cuts.length) return;
      const sums = [0, 0, 0];
      const count = size * size;
      for (let i = 0; i < layer.length; i += 4) for (let c = 0; c < 3; c++) sums[c] += linear[layer[i + c]];
      scales[row].set(count / sums[0], count / sums[1], count / sums[2], scales[row].w);
    });
    const old = base.value;
    base.value = tex;
    old.dispose();
    return images.slice(0, cuts.length).map(pile);
  }
  async function loadSurface() {
    const file = await fetch(surfaceUrl);
    if (!file.ok || !file.body) throw new Error("Missing Golf Turf surface maps");
    const raw = file.body.pipeThrough(new DecompressionStream("deflate"));
    const pixels = new Uint8Array(await new Response(raw).arrayBuffer());
    if (pixels.length !== size * size * 4 * (cuts.length + scars.length)) throw new Error("Invalid Golf Turf surface maps");
    const tex = surface(size, true, pixels);
    const old = maps.value;
    maps.value = tex;
    old.dispose();
  }
  return { enabled, full, wet, repair, eye, tile, tint, groundLight, wearColor, load, loadSurface, rows: cuts.length };
}
