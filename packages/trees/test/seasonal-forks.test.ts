// A symmetric woody fork above host-foot height makes its intended cross section measurable.
import assert from "node:assert/strict";
import { test } from "node:test";
import { LINE_STRIDE, TIER_SHAPES, woodLines, woodPieces } from "../src/geometry.ts";
import { type GrownTree } from "../src/tree.ts";

function specimen(): GrownTree {
  const x = [0, 0, 0, -1.9, 1.9, -2.5, 2.5];
  const y = [0, 3.4, 5.6, 7.9, 7.9, 10.6, 10.6];
  const parent = [-1, 0, 1, 2, 2, 3, 4];
  const along = new Float32Array(x.length);
  for (let i = 1; i < x.length; i++) along[i] = along[parent[i]] + Math.hypot(x[i] - x[parent[i]], y[i] - y[parent[i]]);
  const empty = new Float32Array();
  return {
    size: { height: 11, crownBase: 4, crownRadius: 3, trunkRadius: 0.48 },
    skeleton: { count: x.length, x: Float32Array.from(x), y: Float32Array.from(y), z: new Float32Array(x.length),
      parent: Int32Array.from(parent), radius: Float32Array.from([0.65, 0.43, 0.36, 0.255, 0.255, 0.1, 0.1]),
      along, order: Uint8Array.from([0, 0, 0, 1, 1, 1, 1]), limb: Int32Array.from([0, 0, 0, 3, 4, 3, 4]) },
    clumps: { count: 0, node: new Int32Array(), x: empty, y: empty, z: empty, radius: empty, depth: empty,
      nx: empty, ny: empty, nz: empty, tx: empty, ty: empty, tz: empty },
  };
}

test("seasonal fork steers toward both conducting axes and builds an elliptical bark section of equal area", () => {
  const base = specimen();
  const tree: GrownTree = { ...base, forkSections: "areaWeighted" };
  const tier = TIER_SHAPES[0];
  const baseline = woodLines(base, tier);
  const w = woodLines(tree, tier);
  const tangent = (line: Float64Array) => line.slice(line.length - LINE_STRIDE + 3, line.length - LINE_STRIDE + 6);
  assert.ok(Math.abs(tangent(baseline.line[2]!)[0]) > 0.25);
  assert.ok(Math.abs(tangent(w.line[2]!)[0]) < 1e-6);
  assert.ok(w.forkRings?.get(2)?.some(s => s && s.stretch > 0.20));

  const mesh = woodPieces([tree], tier, false);
  const { position, aRadial, aNormal } = mesh.attributes;
  const verts = new Map<string, { x: number; z: number; nx: number; nz: number }>();
  for (let i = 0; i < position.array.length / 3; i++) {
    if (mesh.vertexNodes?.[i] !== 2 || Math.abs(position.array[i * 3 + 1] - 5.6) > 1e-5) continue;
    const r = aRadial.array[i * 4 + 3];
    const x = r * aRadial.array[i * 4], z = r * aRadial.array[i * 4 + 2];
    verts.set(`${x},${z}`, { x, z, nx: aNormal.array[i * 3], nz: aNormal.array[i * 3 + 2] });
  }
  const ring = [...verts.values()].sort((a, b) => Math.atan2(a.z, a.x) - Math.atan2(b.z, b.x));
  assert.ok(ring.length >= 8);
  const r = tree.skeleton.radius[2];
  const stretch = w.forkRings!.get(2)!.at(-1)!.stretch;
  const long = r * Math.exp(stretch), short = r * Math.exp(-stretch);
  let twiceArea = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    assert.ok(Math.abs((a.x / long) ** 2 + (a.z / short) ** 2 - 1) < 1e-5);
    const gx = a.x / long ** 2, gz = a.z / short ** 2;
    assert.ok((gx * a.nx + gz * a.nz) / (Math.hypot(gx, gz) * Math.hypot(a.nx, a.nz)) > 0.9999);
    twiceArea += a.x * b.z - a.z * b.x;
  }
  const polygonArea = twiceArea / 2;
  assert.ok(polygonArea > 0.94 * Math.PI * r * r && polygonArea <= Math.PI * r * r);
});

test("seasonal sections are local to major near forks and preserve the host foot", () => {
  const base = specimen();
  const tree: GrownTree = { ...base, forkSections: "areaWeighted" };
  assert.equal(woodLines(base, TIER_SHAPES[0]).forkRings, undefined);
  for (const tier of TIER_SHAPES.slice(1)) {
    assert.deepEqual(woodLines(tree, tier), woodLines(base, tier));
    assert.deepEqual(woodPieces([tree], tier, false), woodPieces([base], tier, false));
  }
  const feet = (t: GrownTree) => {
    const mesh = woodPieces([t], TIER_SHAPES[0], false, true);
    const arr = mesh.attributes;
    const result: number[][] = [];
    for (let i = 0; i < arr.position.array.length / 3; i++) {
      if (arr.position.array[3 * i + 1] > 2.65) continue;
      result.push(Object.values(arr).flatMap(a => [...a.array.slice(i * a.size, (i + 1) * a.size)]));
    }
    return result;
  };
  assert.deepEqual(feet(tree), feet(base));
  const low = specimen();
  low.skeleton.y[2] = 3;
  const thin = specimen();
  thin.skeleton.radius[4] = 0.03;
  for (const t of [low, thin]) {
    const off = woodPieces([t], TIER_SHAPES[0], false);
    assert.deepEqual(woodPieces([{ ...t, forkSections: "areaWeighted" }], TIER_SHAPES[0], false), off);
  }
});

test("a short stone pine daughter retains bending room between consecutive bark rings", () => {
  // Seven measured nodes around the visible folded rim in the stone-pine lab specimen.
  const tree = specimen();
  tree.forkSections = "areaWeighted";
  const sk = tree.skeleton;
  sk.x.set([0.369, 0.764, 1.116, 1.060, 1.427, 0.903, 1.739]);
  sk.y.set([6.828, 7.604, 8.615, 9.160, 9.181, 9.684, 9.776]);
  sk.z.set([0.584, 0.735, 1.026, 1.704, 0.750, 2.137, 0.527]);
  sk.radius.set([0.417, 0.417, 0.417, 0.300, 0.289, 0.299, 0.289]);
  for (let i = 1; i < sk.count; i++) {
    const p = sk.parent[i];
    sk.along[i] = sk.along[p] + Math.hypot(sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p]);
  }
  const w = woodLines(tree, TIER_SHAPES[0]);
  assert.ok(w.forkRings?.get(2)?.at(-1)?.stretch);
  for (const i of [2, 3, 4]) {
    const line = w.line[i]!, profiles = w.forkRings?.get(i);
    for (let j = 1; j < line.length / LINE_STRIDE; j++) {
      const o = j * LINE_STRIDE, p = o - LINE_STRIDE;
      const ds = Math.hypot(line[o] - line[p], line[o + 1] - line[p + 1], line[o + 2] - line[p + 2]);
      const cos = line[o + 3] * line[p + 3] + line[o + 4] * line[p + 4] + line[o + 5] * line[p + 5];
      const curvature = Math.acos(Math.max(-1, Math.min(1, cos))) / ds;
      const reach = Math.max(line[o + 6], line[p + 6]) * Math.exp(Math.max(profiles?.[j]?.stretch ?? 0, profiles?.[j - 1]?.stretch ?? 0));
      assert.ok(curvature * reach < 0.95, `ring folds at node ${i}, sample ${j}`);
    }
  }
});

test("joined bark shares oppositely wound edges at all three mouths, including a second packed variant", () => {
  const tree: GrownTree = { ...specimen(), forkSections: "areaWeighted", joinedForks: true };
  const render = (trees: GrownTree[]) => woodPieces(trees, TIER_SHAPES[0], false);
  const single = render([tree]), packed = render([specimen(), tree]);
  assert.ok(single.index.length > render([specimen()]).index.length + 100);
  const {position, aRadial} = single.attributes, edges = new Map<string, {uses:number; balance:number; a:number; b:number}>();
  const y = (i: number) => position.array[i*3+1]+aRadial.array[i*4+1]*aRadial.array[i*4+3];
  const second = packed.ranges[1].baseVertex;
  assert.deepEqual(packed.attributes.position.array.subarray(second*3),position.array);
  for(let i=0;i<position.array.length/3;i++)if(y(i)>4.5){
    assert.equal(packed.attributes.aLimb.array[(second+i)*4+3],1);
    for(let k=0;k<4;k++)assert.equal(packed.attributes.aRadial.array[(second+i)*4+k],aRadial.array[i*4+k]);
  }
  for(let i=0;i<single.index.length;i+=3){
    for(let j=0;j<3;j++){
      const a=single.index[i+j],b=single.index[i+(j+1)%3], key=a<b?`${a}/${b}`:`${b}/${a}`;
      const edge=edges.get(key)??{uses:0,balance:0,a,b};
      edge.uses++;edge.balance+=a<b?1:-1;edges.set(key,edge);
    }
  }
  const forkEdges=[...edges.values()].filter(e=>[e.a,e.b].every(i=>y(i)>4.5 && y(i)<6.55));
  assert.ok(forkEdges.length>100);
  assert.ok(forkEdges.every(e=>e.uses===2),"open saddle or duplicate face");
  assert.ok(forkEdges.every(e=>e.balance===0),"saddle winding must agree with adjacent bark");
});
